/*
 * Copyright (C) 1999 Lars Knoll (knoll@kde.org)
 * Copyright (C) 2005-2024 Apple Inc. All rights reserved.
 * Copyright (C) 2009 Google Inc. All rights reserved.
 *
 * This library is free software; you can redistribute it and/or
 * modify it under the terms of the GNU Library General Public
 * License as published by the Free Software Foundation; either
 * version 2 of the License, or (at your option) any later version.
 *
 * This library is distributed in the hope that it will be useful,
 * but WITHOUT ANY WARRANTY; without even the implied warranty of
 * MERCHANTABILITY or FITNESS FOR A PARTICULAR PURPOSE.  See the GNU
 * Library General Public License for more details.
 *
 * You should have received a copy of the GNU Library General Public License
 * along with this library; see the file COPYING.LIB.  If not, write to
 * the Free Software Foundation, Inc., 51 Franklin Street, Fifth Floor,
 * Boston, MA 02110-1301, USA.
 *
 */

#pragma once

#include <wtf/Compiler.h>

#include <limits.h>
#include <unicode/uchar.h>
#include <unicode/ustring.h>
#include <wtf/ASCIICType.h>
#include <wtf/Atomics.h>
#include <wtf/CheckedArithmetic.h>
#include <wtf/CompactPtr.h>
#include <wtf/DebugHeap.h>
#include <wtf/FlipBytes.h>
#include <wtf/HashTraits.h>
#include <wtf/MathExtras.h>
#include <wtf/NoVirtualDestructorBase.h>
#include <wtf/Packed.h>
#include <wtf/StdLibExtras.h>
#include <wtf/SwiftBridging.h>
#include <wtf/Vector.h>
#include <wtf/text/ASCIIFastPath.h>
#include <wtf/text/ASCIILiteral.h>
#include <wtf/text/ConversionMode.h>
#include <wtf/text/StringBuffer.h>
#include <wtf/text/StringCommon.h>
#include <wtf/text/StringHasherInlines.h>
#include <wtf/text/UTF8ConversionError.h>
#include <wtf/unicode/UTF8Conversion.h>
#include <wtf/ForkExtras.h>

#if USE(CF)
typedef const struct __CFString * CFStringRef;
#endif

#if OS(WINDOWS)
#include <wchar.h>
#include <wtf/text/win/WCharStringExtras.h>
#endif

#ifdef __OBJC__
@class NSString;
#endif

#if HAVE(36BIT_ADDRESS)
#define STRING_IMPL_ALIGNMENT alignas(16)
#else
#define STRING_IMPL_ALIGNMENT
#endif

namespace JSC {
namespace LLInt { class Data; }
class LLIntOffsetsExtractor;
}

namespace WTF {

class SymbolImpl;
class SymbolRegistry;

struct ASCIICaseInsensitiveStringViewHashTranslator;
struct HashTranslatorASCIILiteral;
struct Latin1BufferTranslator;
struct StringViewHashTranslator;
struct SubstringTranslator;
struct UTF16BufferTranslator;

template<typename> class RetainPtr;

template<typename> struct BufferFromStaticDataTranslator;
template<typename> struct HashAndCharactersTranslator;

// Define STRING_STATS to 1 turn on runtime statistics of string sizes and memory usage.
#define STRING_STATS 0

template<bool isSpecialCharacter(char16_t), typename CharacterType, std::size_t Extent = std::dynamic_extent> NODELETE bool containsOnly(std::span<const CharacterType, Extent>);

enum class TrailingZerosPolicy : bool { Keep, Truncate };

#if STRING_STATS

struct StringStats {
    WTF_DEPRECATED_MAKE_STRUCT_FAST_ALLOCATED(StringStats);
    void add8BitString(unsigned length, bool isSubString = false)
    {
        m_totalNumberStrings.exchangeAdd<MemoryOrder::Relaxed>(1);
        m_number8BitStrings.exchangeAdd<MemoryOrder::Relaxed>(1);
        if (!isSubString)
            m_total8BitData.exchangeAdd<MemoryOrder::Relaxed>(length);
    }

    void add16BitString(unsigned length, bool isSubString = false)
    {
        m_totalNumberStrings.exchangeAdd<MemoryOrder::Relaxed>(1);
        m_number16BitStrings.exchangeAdd<MemoryOrder::Relaxed>(1);
        if (!isSubString)
            m_total16BitData.exchangeAdd<MemoryOrder::Relaxed>(length);
    }

    void removeString(StringImpl&);
    void printStats();

    static constexpr unsigned s_printStringStatsFrequency = 5000;
    static Atomic<unsigned> s_stringRemovesTillPrintStats;

    Atomic<unsigned> m_refCalls;
    Atomic<unsigned> m_derefCalls;

    Atomic<unsigned> m_totalNumberStrings;
    Atomic<unsigned> m_number8BitStrings;
    Atomic<unsigned> m_number16BitStrings;
    Atomic<unsigned long long> m_total8BitData;
    Atomic<unsigned long long> m_total16BitData;
};

#define STRING_STATS_ADD_8BIT_STRING(length) StringImpl::stringStats().add8BitString(length)
#define STRING_STATS_ADD_8BIT_STRING2(length, isSubString) StringImpl::stringStats().add8BitString(length, isSubString)
#define STRING_STATS_ADD_16BIT_STRING(length) StringImpl::stringStats().add16BitString(length)
#define STRING_STATS_ADD_16BIT_STRING2(length, isSubString) StringImpl::stringStats().add16BitString(length, isSubString)
#define STRING_STATS_REMOVE_STRING(string) StringImpl::stringStats().removeString(string)
#define STRING_STATS_REF_STRING(string) StringImpl::stringStats().m_refCalls.exchangeAdd<MemoryOrder::Relaxed>(1);
#define STRING_STATS_DEREF_STRING(string) StringImpl::stringStats().m_derefCalls.exchangeAdd<MemoryOrder::Relaxed>(1);

#else

#define STRING_STATS_ADD_8BIT_STRING(length) ((void)0)
#define STRING_STATS_ADD_8BIT_STRING2(length, isSubString) ((void)0)
#define STRING_STATS_ADD_16BIT_STRING(length) ((void)0)
#define STRING_STATS_ADD_16BIT_STRING2(length, isSubString) ((void)0)
#define STRING_STATS_ADD_UPCONVERTED_STRING(length) ((void)0)
#define STRING_STATS_REMOVE_STRING(string) ((void)0)
#define STRING_STATS_REF_STRING(string) ((void)0)
#define STRING_STATS_DEREF_STRING(string) ((void)0)

#endif

class STRING_IMPL_ALIGNMENT StringImplShape {
    WTF_MAKE_NONCOPYABLE(StringImplShape);
public:
    static constexpr unsigned MaxLength = std::numeric_limits<int32_t>::max();

protected:
    enum BufferOwnership { BufferInternal, BufferOwned, BufferSubstring, BufferExternal };

    // The bottom 6 bits in the hash are flags, but reserve 8 bits since StringHash only has 24 bits anyway.
    static constexpr const unsigned s_flagCount = 8;
    static constexpr const unsigned s_flagMask = (1u << s_flagCount) - 1;
    static_assert(s_flagCount <= StringHasher::flagCount, "StringHasher reserves enough bits for StringImpl flags");
    static constexpr const unsigned s_flagStringKindCount = 4;
#if USE(BUN_JSC_ADDITIONS)
    // The header that an Image makes at run time for a string of its program that is no identifier. Like an atom, it is one StringImpl for its text.
    static constexpr const unsigned s_hashFlagIsInImage = 1u << 7;
#endif

    static constexpr const unsigned s_hashZeroValue = 0;
    static constexpr const unsigned s_hashFlagStringKindIsAtom = 1u << (s_flagStringKindCount);
    static constexpr const unsigned s_hashFlagStringKindIsSymbol = 1u << (s_flagStringKindCount + 1);
    static constexpr const unsigned s_hashMaskStringKind = s_hashFlagStringKindIsAtom | s_hashFlagStringKindIsSymbol;
    static constexpr const unsigned s_hashFlagDidReportCost = 1u << 3;
    static constexpr const unsigned s_hashFlag8BitBuffer = 1u << 2;
    static constexpr const unsigned s_hashMaskBufferOwnership = (1u << 0) | (1u << 1);

    // The bottom bit in the ref count indicates a static (immortal) string.
    static constexpr uint32_t s_refCountFlagIsStaticString = 0x1;
    static constexpr uint32_t s_refCountIncrement = 0x2; // This allows us to ref / deref without disturbing the static string flag.

    enum StringKind {
        StringNormal = 0u, // non-symbol, non-atomic
        StringAtom = s_hashFlagStringKindIsAtom, // non-symbol, atomic
        StringSymbol = s_hashFlagStringKindIsSymbol, // symbol, non-atomic
    };

    struct State {
        constexpr State() = default;
        constexpr State(uint32_t refCount, uint32_t hashAndFlags)
#if CPU(BIG_ENDIAN)
            : refCount(refCount)
            , hashAndFlags(hashAndFlags)
#else
            : hashAndFlags(hashAndFlags)
            , refCount(refCount)
#endif
        {
        }

        constexpr uint64_t bits() const { return std::bit_cast<uint64_t>(*this); }
        static constexpr State fromBits(uint64_t bits) { return std::bit_cast<State>(bits); }

        constexpr bool isStatic() const { return refCount & s_refCountFlagIsStaticString; }
        constexpr uint32_t refCountValue() const { return refCount / s_refCountIncrement; }
        constexpr bool hasOneRef() const { return refCount == s_refCountIncrement; }
        constexpr bool hasAtLeastOneRef() const { return refCount; }

        constexpr bool is8Bit() const { return hashAndFlags & s_hashFlag8BitBuffer; }
        constexpr bool isSymbol() const { return hashAndFlags & s_hashFlagStringKindIsSymbol; }
        constexpr bool isAtom() const { return hashAndFlags & s_hashFlagStringKindIsAtom; }
        constexpr bool didReportCost() const { return hashAndFlags & s_hashFlagDidReportCost; }
        constexpr BufferOwnership bufferOwnership() const { return static_cast<BufferOwnership>(hashAndFlags & s_hashMaskBufferOwnership); }
        constexpr unsigned rawHash() const { return hashAndFlags >> s_flagCount; }
        constexpr bool hasHash() const { return !!rawHash(); }

        friend bool operator==(const State&, const State&) = default;

#if CPU(BIG_ENDIAN)
        uint32_t refCount { 0 };
        uint32_t hashAndFlags { 0 };
#else
        uint32_t hashAndFlags { 0 };
        uint32_t refCount { 0 };
#endif
    };
    static_assert(sizeof(State) == sizeof(uint64_t));
    static_assert(std::is_standard_layout_v<State>);

    StringImplShape(uint32_t refCount, std::span<const Latin1Character>, unsigned hashAndFlags);
    StringImplShape(uint32_t refCount, std::span<const char16_t>, unsigned hashAndFlags);

    enum ConstructWithConstExprTag { ConstructWithConstExpr };
    constexpr StringImplShape(uint32_t refCount, ASCIILiteral, unsigned hashAndFlags, ConstructWithConstExprTag);
    template<unsigned characterCount> constexpr StringImplShape(uint32_t refCount, unsigned length, const char16_t (&characters)[characterCount], unsigned hashAndFlags, ConstructWithConstExprTag);

    mutable Atomic<uint64_t> m_state;
    union {
        const Latin1Character* m_data8;
        const char16_t* m_data16;
        // It seems that reinterpret_cast prevents constexpr's compile time initialization in VC++.
        // These are needed to avoid reinterpret_cast.
        const char* m_data8Char;
        const char16_t* m_data16Char;
    };
    unsigned m_length;
};

// FIXME: Use of StringImpl and const is rather confused.
// The actual string inside a StringImpl is immutable, so you can't modify a string using a StringImpl&.
// We could mark every member function const and always use "const StringImpl&" and "const StringImpl*".
// Or we could say that "const" doesn't make sense at all and use "StringImpl&" and "StringImpl*" everywhere.
// Right now we use a mix of both, which makes code more confusing and has no benefit.

#if BUSE(HARDENED_MALLOC)
// StringImplMalloc allocates characters by themselves: the buffer of a string that owns one. They lie among the bytes of ArrayBuffers.
// StringImplHeaderMalloc allocates a StringImpl with its characters behind it, and nothing else, from a heap that keeps its pages: where one started, only
// another one of its size class starts. (Up to the size that mi_heap_new_typed is for.)
// StringImplOnlyMalloc allocates a StringImpl without characters. Some have pointers behind the header (substrings, external strings, symbols): those do not
// come to lie where the characters of another string were, or the other way around.
using StringImplMalloc = DomainMalloc<MallocDomain::PrimitiveBytes>;
using StringImplHeaderMalloc = DomainMalloc<MallocDomain::Strings>;
using StringImplOnlyMalloc = DomainMalloc<MallocDomain::StringHeaders>;
#else
DECLARE_COMPACT_ALLOCATOR_WITH_HEAP_IDENTIFIER(StringImpl);
using StringImplHeaderMalloc = StringImplMalloc;
using StringImplOnlyMalloc = StringImplMalloc;
#endif

// An allocator other than StringImplMalloc whose buffers StringImplMalloc::free frees, so that
// StringImpl adopts them without copying.
template<typename Malloc>
concept FreeableByStringImplMalloc = requires
{
    requires Malloc::buffersAreFreeableByStringImplMalloc;
};

class StringImpl : private StringImplShape, public NoVirtualDestructorBase {
    WTF_MAKE_NONCOPYABLE(StringImpl);
#if BUSE(HARDENED_MALLOC)
public:
    WTF_ALLOW_COMPACT_POINTERS_IMPL;
    void* operator new(size_t, void* p) { return p; }
    void* operator new(size_t size) { return StringImplOnlyMalloc::malloc(size); }
    void operator delete(void* p) { StringImplHeaderMalloc::free(p); }
    void* operator new(size_t, NotNullTag, void* location) { return location; }
    static void freeAfterDestruction(void* p) { StringImplHeaderMalloc::free(p); }
    using WTFIsFastMallocAllocated = int;
private:
#else
    WTF_DEPRECATED_MAKE_FAST_COMPACT_ALLOCATED_WITH_HEAP_IDENTIFIER(StringImpl, StringImpl);
#endif

    friend class AtomStringImpl;
    friend class JSC::LLInt::Data;
    friend class JSC::LLIntOffsetsExtractor;
    friend class PrivateSymbolImpl;
    friend class RegisteredSymbolImpl;
    friend class StringBuilder;
    friend class SymbolImpl;
    friend class ExternalStringImpl;

    friend struct WTF::ASCIICaseInsensitiveStringViewHashTranslator;
    friend struct WTF::HashTranslatorASCIILiteral;
    friend struct WTF::Latin1BufferTranslator;
    friend struct WTF::StringViewHashTranslator;
    friend struct WTF::SubstringTranslator;
    friend struct WTF::UTF16BufferTranslator;

    template<typename> friend struct WTF::BufferFromStaticDataTranslator;
    template<typename> friend struct WTF::HashAndCharactersTranslator;

    friend WTF_EXPORT_PRIVATE bool equal(const StringImpl&, const StringImpl&);

public:
    using StringImplShape::BufferOwnership;
    using enum StringImplShape::BufferOwnership;

    // Prefer using isValidLength over MaxLength when the character type is known.
    template<typename> static constexpr bool isValidLength(size_t);

    using StringImplShape::MaxLength;
    using StringImplShape::s_flagCount;

    using StringImplShape::StringKind;
    using enum StringImplShape::StringKind;

    using StringImplShape::State;

private:
    static constexpr uint64_t s_refCountIncrementBits = State(s_refCountIncrement, 0).bits();

#if USE(BUN_JSC_ADDITIONS)
    // The part of deref() that is not inlined: for the reference that may be the last one, and for a count that another
    // thread has just written.
    WTF_EXPORT_PRIVATE static void derefSlowCase(StringImpl*);
    void didContendForRefCount();
    static std::atomic<size_t> s_numberOfThreadsThatCreatedVM;
#endif

    // Create a normal 8-bit string with internal storage (BufferInternal).
    enum Force8Bit { Force8BitConstructor };
    StringImpl(unsigned length, Force8Bit);

    // Create a normal 16-bit string with internal storage (BufferInternal).
    explicit StringImpl(unsigned length);

    // Create a StringImpl adopting ownership of the provided buffer (BufferOwned).
    template<typename Malloc> explicit StringImpl(MallocSpan<Latin1Character, Malloc>);
    template<typename Malloc> explicit StringImpl(MallocSpan<char16_t, Malloc>);
    enum ConstructWithoutCopyingTag { ConstructWithoutCopying };
    StringImpl(std::span<const char16_t>, ConstructWithoutCopyingTag, BufferOwnership = BufferInternal);
    StringImpl(std::span<const Latin1Character>, ConstructWithoutCopyingTag, BufferOwnership = BufferInternal);

    // Used to create new strings that are a substring of an existing StringImpl (BufferSubstring).
    StringImpl(std::span<const Latin1Character>, Ref<StringImpl>&&);
    StringImpl(std::span<const char16_t>, Ref<StringImpl>&&);

public:
    WTF_EXPORT_PRIVATE static void destroy(StringImpl*);

    WTF_EXPORT_PRIVATE static Ref<StringImpl> create(std::span<const char16_t>);
    WTF_EXPORT_PRIVATE static Ref<StringImpl> create(std::span<const Latin1Character>);
    ALWAYS_INLINE static Ref<StringImpl> create(std::span<const char> characters) { return create(byteCast<Latin1Character>(characters)); }
    WTF_EXPORT_PRIVATE static Ref<StringImpl> create8BitIfPossible(std::span<const char16_t>);
    WTF_EXPORT_PRIVATE static Ref<StringImpl> create8BitUnconditionally(std::span<const char16_t>);

    // Construct a string with UTF-8 data, null if it contains invalid UTF-8 sequences.
    WTF_EXPORT_PRIVATE static RefPtr<StringImpl> create(std::span<const char8_t>);
    static RefPtr<StringImpl> createReplacingInvalidSequences(std::span<const char8_t>);

#if USE(CF)
    // Null CFStringRef results in a null RefPtr.
    WTF_EXPORT_PRIVATE static RefPtr<StringImpl> create(CFStringRef);
#endif
#ifdef __OBJC__
    // Null NSString results in a null RefPtr.
    static RefPtr<StringImpl> create(NSString *string) { return create((__bridge CFStringRef)string); }
#endif
#if OS(WINDOWS)
    // A null pointer results in null.
    static RefPtr<StringImpl> create(const wchar_t* characters, size_t length)
    {
        static_assert(sizeof(wchar_t) == sizeof(char16_t));
        if (!characters)
            return nullptr;
        return create(unsafeMakeSpan(ucharFrom(characters), length));
    }
    static RefPtr<StringImpl> create(const wchar_t* characters) { return create(characters, characters ? wcslen(characters) : 0); }
#endif

    // Same as create(), except that null data (or a null literal) results in null.
    static RefPtr<StringImpl> createOrNull(std::span<const Latin1Character>);
    static RefPtr<StringImpl> createOrNull(std::span<const char16_t>);
    static RefPtr<StringImpl> createOrNull(std::span<const char> characters) { return createOrNull(byteCast<Latin1Character>(characters)); }
    static RefPtr<StringImpl> createOrNull(ASCIILiteral);

    // A null pointer results in null.
    static RefPtr<StringImpl> fromLatin1(const char*);
    static RefPtr<StringImpl> fromLatin1(std::span<const char>);

    // Returns null if the input data contains invalid UTF-8 sequences.
    static RefPtr<StringImpl> fromUTF8(std::span<const char8_t> characters) { return create(characters); }
    static RefPtr<StringImpl> fromUTF8(std::span<const Latin1Character> characters) { return create(byteCast<char8_t>(characters)); }
    static RefPtr<StringImpl> fromUTF8(std::span<const uint8_t> characters) { return create(byteCast<char8_t>(characters)); }
    static RefPtr<StringImpl> fromUTF8(std::span<const char> characters) { return create(byteCast<char8_t>(characters)); }
    static RefPtr<StringImpl> fromUTF8(const char* string) { return create(byteCast<char8_t>(unsafeSpan(string))); }

    WTF_EXPORT_PRIVATE static RefPtr<StringImpl> fromUTF8ReplacingInvalidSequences(std::span<const char8_t>);
    static RefPtr<StringImpl> fromUTF8ReplacingInvalidSequences(std::span<const Latin1Character> characters) { return fromUTF8ReplacingInvalidSequences(byteCast<char8_t>(characters)); }
    static RefPtr<StringImpl> fromUTF8ReplacingInvalidSequences(std::span<const uint8_t> characters) { return fromUTF8ReplacingInvalidSequences(byteCast<char8_t>(characters)); }

    WTF_EXPORT_PRIVATE static RefPtr<StringImpl> fromUTF8WithLatin1Fallback(std::span<const char8_t>);
    static RefPtr<StringImpl> fromUTF8WithLatin1Fallback(std::span<const Latin1Character> characters) { return fromUTF8WithLatin1Fallback(byteCast<char8_t>(characters)); }
    static RefPtr<StringImpl> fromUTF8WithLatin1Fallback(std::span<const uint8_t> characters) { return fromUTF8WithLatin1Fallback(byteCast<char8_t>(characters)); }
    static RefPtr<StringImpl> fromUTF8WithLatin1Fallback(std::span<const char> characters) { return fromUTF8WithLatin1Fallback(byteCast<char8_t>(characters)); }

    // Null if the code point is invalid.
    WTF_EXPORT_PRIVATE static RefPtr<StringImpl> fromCodePoint(char32_t codePoint);

    WTF_EXPORT_PRIVATE static RefPtr<StringImpl> make8Bit(std::span<const char16_t>);

    WTF_EXPORT_PRIVATE static RefPtr<StringImpl> numberToStringFixedPrecision(float, unsigned precision = 6, TrailingZerosPolicy = TrailingZerosPolicy::Truncate);
    WTF_EXPORT_PRIVATE static RefPtr<StringImpl> numberToStringFixedPrecision(double, unsigned precision = 6, TrailingZerosPolicy = TrailingZerosPolicy::Truncate);
    WTF_EXPORT_PRIVATE static RefPtr<StringImpl> numberToStringFixedWidth(double, unsigned decimalPlaces);

    static Ref<StringImpl> createSubstringSharingImpl(StringImpl&, unsigned offset, unsigned length);
    static Ref<StringImpl> createSubstringSharingImpl(StringImpl& rep, unsigned offset, unsigned length, unsigned hash)
    {
        Ref string = createSubstringSharingImpl(rep, offset, length);
        ASSERT(hash == (string->is8Bit() ? StringHasher::computeHashAndMaskTop8Bits(string->span8()) : StringHasher::computeHashAndMaskTop8Bits(string->span16())));
        if (!string->isStatic() && !string->hasHash())
            string->setHash(hash);
        return string;
    }

    ALWAYS_INLINE static Ref<StringImpl> create(ASCIILiteral literal) { return createWithoutCopying(literal.span8()); }

    static Ref<StringImpl> createWithoutCopying(std::span<const char16_t> characters) { return characters.empty() ?  Ref { *empty() } : createWithoutCopyingNonEmpty(characters); }
    static Ref<StringImpl> createWithoutCopying(std::span<const Latin1Character> characters) { return characters.empty() ? Ref { *empty() } : createWithoutCopyingNonEmpty(characters); }
    ALWAYS_INLINE static Ref<StringImpl> createWithoutCopying(std::span<const char> characters) { return createWithoutCopying(byteCast<Latin1Character>(characters)); }
    static Ref<StringImpl> create(std::span<const Latin1Character> characters, unsigned hash)
    {
        ASSERT(hash == StringHasher::computeHashAndMaskTop8Bits(characters));
        Ref string = create(characters);
        if (!string->isStatic() && !string->hasHash())
            string->setHash(hash);
        return string;
    }
    static RefPtr<StringImpl> tryCreate(std::span<const Latin1Character> characters, unsigned hash)
    {
        ASSERT(!characters.empty());
        ASSERT(hash == StringHasher::computeHashAndMaskTop8Bits(characters));
        std::span<Latin1Character> copy;
        RefPtr string = tryCreateUninitialized(characters.size(), copy);
        if (!string) [[unlikely]]
            return nullptr;
        copyCharacters(copy, characters);
        string->setHash(hash);
        return string;
    }

    WTF_EXPORT_PRIVATE static Ref<StringImpl> createUninitialized(size_t length, std::span<Latin1Character>&);
    WTF_EXPORT_PRIVATE static Ref<StringImpl> createUninitialized(size_t length, std::span<char16_t>&);

    template<IsStringStorageCharacter CharacterType> static RefPtr<StringImpl> tryCreateUninitialized(size_t length, std::span<CharacterType>&);

    static Ref<StringImpl> createByReplacingInCharacters(std::span<const Latin1Character>, char16_t target, char16_t replacement, size_t indexOfFirstTargetCharacter);
    static Ref<StringImpl> createByReplacingInCharacters(std::span<const char16_t>, char16_t target, char16_t replacement, size_t indexOfFirstTargetCharacter);

    static Ref<StringImpl> createStaticStringImpl(std::span<const char> characters)
    {
        ASSERT(charactersAreAllASCII(byteCast<Latin1Character>(characters)));
        return createStaticStringImpl(byteCast<Latin1Character>(characters));
    }
    WTF_EXPORT_PRIVATE static Ref<StringImpl> createStaticStringImpl(std::span<const Latin1Character>);
    WTF_EXPORT_PRIVATE static Ref<StringImpl> createStaticStringImpl(std::span<const char16_t>);

    // Reallocate the StringImpl. The originalString must be only owned by the Ref,
    // and the buffer ownership must be BufferInternal. Just like the input pointer of realloc(),
    // the originalString can't be used after this function.
    static Ref<StringImpl> reallocate(Ref<StringImpl>&& originalString, unsigned length, Latin1Character*& data);
    static Ref<StringImpl> reallocate(Ref<StringImpl>&& originalString, unsigned length, char16_t*& data);
    static std::expected<Ref<StringImpl>, UTF8ConversionError> tryReallocate(Ref<StringImpl>&& originalString, unsigned length, Latin1Character*& data);
    static std::expected<Ref<StringImpl>, UTF8ConversionError> tryReallocate(Ref<StringImpl>&& originalString, unsigned length, char16_t*& data);

    static constexpr unsigned stateOffset() { return OBJECT_OFFSETOF(StringImpl, m_state); }
#if USE(BUN_JSC_ADDITIONS)
    // The two 32-bit halves of the state word, for generated code that loads only one of them.
    static constexpr unsigned hashAndFlagsOffset() { return stateOffset() + OBJECT_OFFSETOF(State, hashAndFlags); }
    static constexpr unsigned refCountOffset() { return stateOffset() + OBJECT_OFFSETOF(State, refCount); }
#endif
    static constexpr unsigned flagIs8Bit() { return s_hashFlag8BitBuffer; }
    static constexpr unsigned flagIsAtom() { return s_hashFlagStringKindIsAtom; }
    static constexpr unsigned flagIsSymbol() { return s_hashFlagStringKindIsSymbol; }
    static constexpr unsigned maskStringKind() { return s_hashMaskStringKind; }
    static constexpr unsigned dataOffset() { return OBJECT_OFFSETOF(StringImpl, m_data8); }

    template<MemoryOrder order = MemoryOrder::SeqCst>
    ALWAYS_INLINE State state() const { return State::fromBits(m_state.load<order>()); }

    template<IsStringStorageCharacter CharacterType, size_t inlineCapacity, typename OverflowHandler, size_t minCapacity, typename Malloc>
    static Ref<StringImpl> adopt(Vector<CharacterType, inlineCapacity, OverflowHandler, minCapacity, Malloc>&&);

    WTF_EXPORT_PRIVATE static Ref<StringImpl> adopt(StringBuffer<char16_t>&&);
    WTF_EXPORT_PRIVATE static Ref<StringImpl> adopt(StringBuffer<Latin1Character>&&);

    unsigned length() const { return m_length; }
    static constexpr ptrdiff_t lengthMemoryOffset() { return OBJECT_OFFSETOF(StringImpl, m_length); }
    bool isEmpty() const { return !m_length; }

    bool is8Bit() const { return state<MemoryOrder::Relaxed>().is8Bit(); }
    ALWAYS_INLINE std::span<const Latin1Character> span8() const LIFETIME_BOUND { ASSERT_WITH_SECURITY_IMPLICATION(is8Bit()); return unsafeMakeSpan(m_data8, length()); }
    ALWAYS_INLINE std::span<const char16_t> span16() const LIFETIME_BOUND { ASSERT_WITH_SECURITY_IMPLICATION(!is8Bit() || isEmpty()); return unsafeMakeSpan(m_data16, length()); }

    template<IsStringStorageCharacter CharacterType> std::span<const CharacterType> span() const LIFETIME_BOUND;

    size_t cost() const;
    size_t costDuringGC();

    NODELETE WTF_EXPORT_PRIVATE size_t sizeInBytes() const;

    bool isSymbol() const { return state<MemoryOrder::Relaxed>().isSymbol(); }
    bool isAtom() const { return state<MemoryOrder::Relaxed>().isAtom(); }
#if USE(BUN_JSC_ADDITIONS)
    bool isAtomOrInImage() const { return state<MemoryOrder::Relaxed>().hashAndFlags & (s_hashFlagStringKindIsAtom | s_hashFlagIsInImage); }
#else
    bool isAtomOrInImage() const { return isAtom(); }
#endif
    void setIsAtom(bool);
    
    bool isExternal() const { return bufferOwnership() == BufferExternal; }

    bool isSubString() const { return bufferOwnership() == BufferSubstring; }

#if USE(BUN_JSC_ADDITIONS)
    // What a static header has in the two halves of m_state, for the headers that the AOT run time makes.
    static constexpr uint32_t refCountOfStaticString() { return s_refCountFlagIsStaticString; }
    static constexpr unsigned hashAndFlagsOfStaticString(unsigned hash, bool is8Bit)
    {
        return (is8Bit ? s_hashFlag8BitBuffer : s_hashZeroValue) | s_hashFlagDidReportCost | s_hashFlagIsInImage | StringNormal | BufferInternal | (hash << s_flagCount);
    }
    // For a string over characters that live as long as the process, while only its maker has it. From here on it is a
    // static string: it is never counted and never destroyed.
    void setIsImmortal() { m_state.exchangeOr(State { s_refCountFlagIsStaticString, 0 }.bits()); }
    // Once two threads have called this, an atom or a registered symbol whose count they contend for may become immortal.
    WTF_EXPORT_PRIVATE static void didCreateVMOnThisThread();
    static bool haveSeveralThreadsCreatedVM() { return s_numberOfThreadsThatCreatedVM.load(std::memory_order_relaxed) > 1; }
#endif

private:
    // The high bits of 'hash' are always empty, but we prefer to store our flags
    // in the low bits because it makes them slightly more efficient to access.
    // So, we shift left and right when setting and getting our hash code.
    void setHash(unsigned) const;
    void initializeHashAndIsAtom(unsigned);
    void makeStatic();

    unsigned rawHash() const { return state<MemoryOrder::Relaxed>().rawHash(); }

    // Sets mutable bits and returns the previous hashAndFlags.
    unsigned setMutableFlags(unsigned) const;

public:
    bool hasHash() const { return !!rawHash(); }

    unsigned existingHash() const { ASSERT(hasHash()); return rawHash(); }
    unsigned hash() const
    {
        if (unsigned existingHash = rawHash())
            return existingHash;
        return hashSlowCase();
    }

    WTF_EXPORT_PRIVATE unsigned concurrentHash() const;

    unsigned symbolAwareHash() const;
    unsigned existingSymbolAwareHash() const;

    bool isStatic() const { return state<MemoryOrder::Relaxed>().isStatic(); }

    // Relaxed, so only suitable for heuristics. To decide whether the caller owns the string exclusively, use hasOneRef()
    // (see there about atoms).
    uint32_t refCount() const { return state<MemoryOrder::Relaxed>().refCountValue(); }

    // Acquire, pairing with the release decrement in deref(): if other threads accessed the string and then dropped
    // their references, those accesses happen before whatever the caller does next with the string it now owns
    // exclusively, such as mutating it in place (StringBuilder) or reallocating it.
    // An atom is never owned exclusively, even with a single reference: any thread can get a new reference to it by
    // atomizing the same characters through the atom string table. Check isAtom() too before mutating or reallocating.
    bool hasOneRef() const { return state<MemoryOrder::Acquire>().hasOneRef(); }
    bool hasAtLeastOneRef() const { return state<MemoryOrder::Relaxed>().hasAtLeastOneRef(); } // For assertions.

    void ref();
    void deref();

    // For the atom string table, which holds raw pointers to atoms and so can find one whose last reference was just
    // dropped on another thread. Takes a reference unless that happened, in which case the string is being destroyed.
    NODELETE bool tryRef();

    class StaticStringImpl : private StringImplShape {
        WTF_MAKE_NONCOPYABLE(StaticStringImpl);
    public:
        // Used to construct static strings, which have an special refCount that can never hit zero.
        // This means that the static string will never be destroyed, which is important because
        // static strings will be shared across threads & ref-counted in a non-threadsafe manner.
        //
        // In order to make StaticStringImpl thread safe, we also need to ensure that the rest of
        // the fields are never mutated by threads. We have this guarantee because:
        //
        // 1. m_length is only mutated by StringBuilder when hasOneRef(), which is never true for a StaticStringImpl.
        //
        // 2. m_data8 and m_data16 are only set on construction and never mutated thereafter.
        //    We also know that a StringImpl never changes from 8 bit to 16 bit because there
        //    is no way to set/clear the s_hashFlag8BitBuffer flag other than at construction.
        //
        // 3. The hash and flags bits of m_state will not be mutated by different threads because:
        //
        //    a. StaticStringImpl's constructor sets the s_hashFlagDidReportCost flag to ensure
        //       that StringImpl::cost() returns early.
        //       This means StaticStringImpl costs are not counted. But since there should only
        //       be a finite set of StaticStringImpls, their cost can be aggregated into a single
        //       system cost if needed.
        //    b. setIsAtom() is never called on a StaticStringImpl.
        //       setIsAtom() asserts !isStatic().
        //    c. setHash() is never called on a StaticStringImpl.
        //       StaticStringImpl's constructor sets the hash on construction.
        //       StringImpl::hash() only sets a new hash iff !hasHash().
        //       Additionally, StringImpl::setHash() asserts !isStatic().

        explicit constexpr StaticStringImpl(ASCIILiteral, StringKind = StringNormal);
        template<unsigned characterCount> explicit constexpr StaticStringImpl(const char16_t (&characters)[characterCount], StringKind = StringNormal);
        operator StringImpl&();
        operator const StringImpl&() const;
        ASCIILiteral literal() const { return ASCIILiteral::fromLiteralUnsafe(m_data8Char); }
    };

    WTF_EXPORT_PRIVATE static StaticStringImpl s_emptyAtomString;
    ALWAYS_INLINE static StringImpl* empty() { SUPPRESS_MEMORY_UNSAFE_CAST return reinterpret_cast<StringImpl*>(&s_emptyAtomString); }


    template<typename SourceCharacterType> static void iterCharacters(jsstring_iterator* iter, unsigned start, const SourceCharacterType* source, unsigned numCharacters);
    template<typename CharacterType>
    ALWAYS_INLINE static void copyCharacters(std::span<CharacterType> destination, std::span<const CharacterType> source)
    {
        return copyElements(destination, source);
    }

    ALWAYS_INLINE static void copyCharacters(std::span<char16_t> destination, std::span<const Latin1Character> source)
    {
        static_assert(sizeof(char16_t) == sizeof(uint16_t));
        static_assert(sizeof(Latin1Character) == sizeof(uint8_t));
        return copyElements(spanReinterpretCast<uint16_t>(destination), spanReinterpretCast<const uint8_t>(source));
    }

    ALWAYS_INLINE static void copyCharacters(std::span<Latin1Character> destination, std::span<const char16_t> source)
    {
        static_assert(sizeof(char16_t) == sizeof(uint16_t));
        static_assert(sizeof(Latin1Character) == sizeof(uint8_t));
#if ASSERT_ENABLED
        for (auto character : source)
            ASSERT(isLatin1(character));
#endif
        return copyElements(spanReinterpretCast<uint8_t>(destination), spanReinterpretCast<const uint16_t>(source));
    }

    WTF_EXPORT_PRIVATE Ref<StringImpl> substring(unsigned position, unsigned length = MaxLength);

    char16_t at(unsigned) const;
    char16_t operator[](unsigned i) const { return at(i); }
    NODELETE WTF_EXPORT_PRIVATE char32_t codePointAt(unsigned);

    // FIXME: Like the strict functions above, these give false for "ok" when there is trailing garbage.
    // Like the non-strict functions above, these return the value when there is trailing garbage.
    // It would be better if these were more consistent with the above functions instead.
    double toDouble(bool* ok = nullptr);
    float toFloat(bool* ok = nullptr);

    WTF_EXPORT_PRIVATE Ref<StringImpl> convertToASCIILowercase();
    WTF_EXPORT_PRIVATE Ref<StringImpl> convertToASCIIUppercase();
    // These return null if the result is too long for a string, or if there is no memory for it.
    WTF_EXPORT_PRIVATE RefPtr<StringImpl> convertToLowercaseWithoutLocale();
    WTF_EXPORT_PRIVATE RefPtr<StringImpl> convertToLowercaseWithoutLocaleStartingAtFailingIndex8Bit(unsigned);
    WTF_EXPORT_PRIVATE RefPtr<StringImpl> convertToLowercaseWithoutLocaleStartingAtFailingIndex16Bit(unsigned);
    WTF_EXPORT_PRIVATE RefPtr<StringImpl> convertToUppercaseWithoutLocale();
    WTF_EXPORT_PRIVATE RefPtr<StringImpl> convertToUppercaseWithoutLocaleStartingAtFailingIndex8Bit(unsigned);
    WTF_EXPORT_PRIVATE RefPtr<StringImpl> convertToUppercaseWithoutLocaleStartingAtFailingIndex16Bit(unsigned);
    WTF_EXPORT_PRIVATE Ref<StringImpl> convertToLowercaseWithLocale(const AtomString& localeIdentifier);
    WTF_EXPORT_PRIVATE Ref<StringImpl> convertToUppercaseWithLocale(const AtomString& localeIdentifier);

    Ref<StringImpl> foldCase();

    WTF_EXPORT_PRIVATE Ref<StringImpl> simplifyWhiteSpace(CodeUnitMatchFunction);

    WTF_EXPORT_PRIVATE Ref<StringImpl> trim(CodeUnitMatchFunction);
    template<typename Predicate> Ref<StringImpl> removeCharacters(NOESCAPE const Predicate&);

    bool containsOnlyASCII() const;
    bool containsOnlyLatin1() const;
    template<bool isSpecialCharacter(char16_t)> NODELETE bool containsOnly() const;

    NODELETE size_t find(Latin1Character, size_t start = 0);
    NODELETE size_t find(char, size_t start = 0);
    NODELETE size_t find(char16_t, size_t start = 0);
    template<typename CodeUnitMatchFunction>
        requires (std::is_invocable_r_v<bool, CodeUnitMatchFunction, char16_t>)
    NODELETE size_t find(CodeUnitMatchFunction, size_t start = 0);
    ALWAYS_INLINE size_t find(ASCIILiteral literal, size_t start = 0) { return find(literal.span8(), start); }
    NODELETE WTF_EXPORT_PRIVATE size_t find(StringView);
    NODELETE WTF_EXPORT_PRIVATE size_t find(StringView, size_t start);
    NODELETE WTF_EXPORT_PRIVATE size_t findIgnoringASCIICase(StringView) const;
    NODELETE WTF_EXPORT_PRIVATE size_t findIgnoringASCIICase(StringView, size_t start) const;

    NODELETE WTF_EXPORT_PRIVATE size_t reverseFind(char16_t, size_t start = MaxLength);
    NODELETE WTF_EXPORT_PRIVATE size_t reverseFind(StringView, size_t start = MaxLength);
    ALWAYS_INLINE size_t reverseFind(ASCIILiteral literal, size_t start = MaxLength) { return reverseFind(literal.span8(), start); }

    NODELETE WTF_EXPORT_PRIVATE bool startsWith(StringView) const;
    NODELETE WTF_EXPORT_PRIVATE bool startsWithIgnoringASCIICase(StringView) const;
    NODELETE WTF_EXPORT_PRIVATE bool startsWith(char16_t) const;
    NODELETE WTF_EXPORT_PRIVATE bool startsWith(std::span<const char>) const;
    NODELETE WTF_EXPORT_PRIVATE bool hasInfixStartingAt(StringView, size_t start) const;

    NODELETE WTF_EXPORT_PRIVATE bool endsWith(StringView);
    NODELETE WTF_EXPORT_PRIVATE bool endsWithIgnoringASCIICase(StringView) const;
    NODELETE WTF_EXPORT_PRIVATE bool endsWith(char16_t) const;
    NODELETE WTF_EXPORT_PRIVATE bool endsWith(std::span<const char>) const;
    NODELETE WTF_EXPORT_PRIVATE bool hasInfixEndingAt(StringView, size_t end) const;

    WTF_EXPORT_PRIVATE Ref<StringImpl> replace(char16_t, char16_t);
    WTF_EXPORT_PRIVATE Ref<StringImpl> replace(char16_t, StringView);
    ALWAYS_INLINE Ref<StringImpl> replace(char16_t pattern, std::span<const char> replacement) { return replace(pattern, byteCast<Latin1Character>(replacement)); }
    WTF_EXPORT_PRIVATE Ref<StringImpl> replace(char16_t, std::span<const Latin1Character>);
    Ref<StringImpl> replace(char16_t, std::span<const char16_t>);
    WTF_EXPORT_PRIVATE Ref<StringImpl> replace(StringView, StringView);
    WTF_EXPORT_PRIVATE Ref<StringImpl> replace(size_t start, size_t length, StringView);

    WTF_EXPORT_PRIVATE std::optional<UCharDirection> defaultWritingDirection();

#if USE(CF)
    RetainPtr<CFStringRef> createCFString();
#endif

#ifdef __OBJC__
    WTF_EXPORT_PRIVATE operator NSString *();
    WTF_EXPORT_PRIVATE RetainPtr<NSString> createNSString();
#endif

#if STRING_STATS
    ALWAYS_INLINE static StringStats& stringStats() { return m_stringStats; }
#endif

    BufferOwnership bufferOwnership() const { return state<MemoryOrder::Relaxed>().bufferOwnership(); }

    template<typename T> static constexpr size_t headerSize() { return tailOffset<T>(); }
    
protected:
    ~StringImpl();

    // Used to create new symbol string that holds an existing [[Description]] string as a substring buffer (BufferSubstring).
    enum CreateSymbolTag { CreateSymbol };
    StringImpl(CreateSymbolTag, std::span<const Latin1Character>);
    StringImpl(CreateSymbolTag, std::span<const char16_t>);

    // Null symbol.
    explicit StringImpl(CreateSymbolTag);

private:
    template<typename> static size_t allocationSize(Checked<size_t> tailElementCount);
    template<typename> static constexpr size_t tailOffset();

    NODELETE WTF_EXPORT_PRIVATE size_t find(std::span<const Latin1Character>, size_t start);
    NODELETE WTF_EXPORT_PRIVATE size_t reverseFind(std::span<const Latin1Character>, size_t start);

    template<typename T> const T* tailPointer() const;
    template<typename T> T* tailPointer();
    StringImpl* const& substringBuffer() const;
    StringImpl*& substringBuffer();

    enum class CaseConvertType { Upper, Lower };
    template<CaseConvertType, typename CharacterType> static Ref<StringImpl> convertASCIICase(StringImpl&, std::span<const CharacterType>);

    NODELETE WTF_EXPORT_PRIVATE static Ref<StringImpl> createWithoutCopyingNonEmpty(std::span<const Latin1Character>);
    NODELETE WTF_EXPORT_PRIVATE static Ref<StringImpl> createWithoutCopyingNonEmpty(std::span<const char16_t>);

    template<typename CharacterType, class CodeUnitPredicate> Ref<StringImpl> trimMatchedCharacters(CodeUnitPredicate);
    template<typename CharacterType, typename Predicate> ALWAYS_INLINE Ref<StringImpl> removeCharactersImpl(std::span<const CharacterType> characters, NOESCAPE const Predicate&);
    template<typename CharacterType, class CodeUnitPredicate> Ref<StringImpl> simplifyMatchedCharactersToSpace(CodeUnitPredicate);
    template<typename CharacterType, typename Malloc> static ALWAYS_INLINE MallocSpan<CharacterType, StringImplMalloc> toStringImplMallocSpan(MallocSpan<CharacterType, Malloc>);
    template<typename CharacterType> static Ref<StringImpl> constructInternal(StringImpl&, unsigned);
    template<typename CharacterType> static Ref<StringImpl> createUninitializedInternal(size_t, std::span<CharacterType>&);
    template<typename CharacterType> static Ref<StringImpl> createUninitializedInternalNonEmpty(size_t, std::span<CharacterType>&);
    template<typename CharacterType> static std::expected<Ref<StringImpl>, UTF8ConversionError> reallocateInternal(Ref<StringImpl>&&, unsigned, CharacterType*&);
    template<typename CharacterType> static Ref<StringImpl> createInternal(std::span<const CharacterType>);
    WTF_EXPORT_PRIVATE NEVER_INLINE unsigned hashSlowCase() const;
    RefPtr<StringImpl> convertToUppercaseWithoutLocaleUpconvert();
    RefPtr<StringImpl> convertToUppercaseWithoutLocale16Bit(std::span<const char16_t> source, unsigned failingIndex);

#if STRING_STATS
    WTF_EXPORT_PRIVATE static StringStats m_stringStats;
#endif

public:
    void assertHashIsCorrect() const;
} SWIFT_SHARED_REFERENCE(.ref, .deref) SWIFT_RETURNED_AS_UNRETAINED_BY_DEFAULT;

using StaticStringImpl = StringImpl::StaticStringImpl;

static_assert(sizeof(StringImpl) == sizeof(StaticStringImpl));
// Required for constant-initialized StaticStringImpls without exit-time destructors (e.g. operator""_si).
static_assert(std::is_trivially_destructible_v<StaticStringImpl>);
static_assert(std::atomic<uint64_t>::is_always_lock_free);
static_assert(!(StringImpl::stateOffset() % alignof(uint64_t)));
static_assert(!(StringImpl::flagIs8Bit() & 0x80000000u) && !(StringImpl::flagIsAtom() & 0x80000000u));
static_assert(StringImpl::State(0x12345678u, 0x9ABCDEF0u).bits() == ((static_cast<uint64_t>(0x12345678u) << 32) | 0x9ABCDEF0u));
#if USE(BUN_JSC_ADDITIONS)
// The two halves fill the state word.
static_assert((StringImpl::hashAndFlagsOffset() == StringImpl::stateOffset() && StringImpl::refCountOffset() == StringImpl::stateOffset() + sizeof(uint32_t))
    || (StringImpl::refCountOffset() == StringImpl::stateOffset() && StringImpl::hashAndFlagsOffset() == StringImpl::stateOffset() + sizeof(uint32_t)));
#endif

template<> struct MarkableTraits<RefPtr<StringImpl>> {
    static bool isEmptyValue(const RefPtr<StringImpl>& string) { return !string; }
    static RefPtr<StringImpl> emptyValue() { return nullptr; }
};

template<typename CharacterType>
struct HashTranslatorCharBuffer {
    std::span<const CharacterType> characters;
    unsigned hash;

    HashTranslatorCharBuffer(std::span<const CharacterType> characters)
        : characters(characters)
        , hash(StringHasher::computeHashAndMaskTop8Bits(characters))
    {
    }

    HashTranslatorCharBuffer(std::span<const CharacterType> characters, unsigned hash)
        : characters(characters)
        , hash(hash)
    {
    }
};

#if ASSERT_ENABLED

// StringImpls created from StaticStringImpl will ASSERT in the generic ValueCheck<T>::checkConsistency
// as they are not allocated by fastMalloc. We don't currently have any way to detect that case
// so we ignore the consistency check for all StringImpl*.
template<> struct ValueCheck<StringImpl*> {
    static void checkConsistency(const StringImpl*) { }
};

#endif // ASSERT_ENABLED

NODELETE WTF_EXPORT_PRIVATE bool equal(const StringImpl*, const StringImpl*);
NODELETE WTF_EXPORT_PRIVATE bool equal(const StringImpl*, std::span<const Latin1Character>);
NODELETE SUPPRESS_NODELETE inline bool equal(const StringImpl* a, const char* b) { return equal(a, byteCast<Latin1Character>(unsafeSpan(b))); }
NODELETE WTF_EXPORT_PRIVATE bool equal(const StringImpl*, std::span<const char16_t>);
NODELETE ALWAYS_INLINE bool equal(const StringImpl* a, ASCIILiteral b) { return equal(a, b.span8()); }
NODELETE inline bool equal(const StringImpl* a, std::span<const char> b) { return equal(a, byteCast<Latin1Character>(b)); }
NODELETE SUPPRESS_NODELETE inline bool equal(const char* a, StringImpl* b) { return equal(b, byteCast<Latin1Character>(unsafeSpan(a))); }
NODELETE WTF_EXPORT_PRIVATE bool equal(const StringImpl& a, const StringImpl& b);

NODELETE WTF_EXPORT_PRIVATE bool equalIgnoringNullity(StringImpl*, StringImpl*);
NODELETE WTF_EXPORT_PRIVATE bool equalIgnoringNullity(std::span<const char16_t>, StringImpl*);

NODELETE bool equalIgnoringASCIICase(const StringImpl&, const StringImpl&);
NODELETE WTF_EXPORT_PRIVATE bool equalIgnoringASCIICase(const StringImpl*, const StringImpl*);
NODELETE bool equalIgnoringASCIICase(const StringImpl&, ASCIILiteral);
NODELETE bool equalIgnoringASCIICase(const StringImpl*, ASCIILiteral);

NODELETE WTF_EXPORT_PRIVATE bool equalIgnoringASCIICaseNonNull(const StringImpl*, const StringImpl*);

NODELETE bool equalLettersIgnoringASCIICase(const StringImpl&, ASCIILiteral);
NODELETE bool equalLettersIgnoringASCIICase(const StringImpl*, ASCIILiteral);

template<typename CodeUnit, typename CodeUnitMatchFunction>
    requires (std::is_invocable_r_v<bool, CodeUnitMatchFunction, CodeUnit>)
NODELETE size_t find(std::span<const CodeUnit>, NOESCAPE const CodeUnitMatchFunction&, size_t start = 0);

template<typename CharacterType> NODELETE size_t reverseFindLineTerminator(std::span<const CharacterType>, size_t start = StringImpl::MaxLength);
template<typename CharacterType> NODELETE size_t reverseFind(std::span<const CharacterType>, CharacterType matchCharacter, size_t start = StringImpl::MaxLength);
NODELETE size_t reverseFind(std::span<const char16_t>, Latin1Character matchCharacter, size_t start = StringImpl::MaxLength);
NODELETE size_t reverseFind(std::span<const Latin1Character>, char16_t matchCharacter, size_t start = StringImpl::MaxLength);

template<size_t inlineCapacity> NODELETE bool equalIgnoringNullity(const Vector<char16_t, inlineCapacity>&, StringImpl*);

template<typename CharacterType1, typename CharacterType2>
NODELETE SUPPRESS_NODELETE std::strong_ordering codePointCompare(std::span<const CharacterType1> characters1, std::span<const CharacterType2> characters2);

NODELETE bool isUnicodeWhitespace(char16_t);

// Deprecated as this excludes U+0085 and U+00A0 which are part of Unicode's White_Space definition:
// https://www.unicode.org/Public/UCD/latest/ucd/PropList.txt
NODELETE bool deprecatedIsSpaceOrNewline(char16_t);

// Inverse of deprecatedIsSpaceOrNewline for predicates
NODELETE bool deprecatedIsNotSpaceOrNewline(char16_t);

// StringHash is the default hash for StringImpl* and RefPtr<StringImpl>
template<typename> struct DefaultHash;
template<> struct DefaultHash<StringImpl*>;
template<> struct DefaultHash<RefPtr<StringImpl>>;
template<> struct DefaultHash<PackedPtr<StringImpl>>;
template<> struct DefaultHash<CompactPtr<StringImpl>>;
template<> struct DefaultHash<Ref<StringImpl>>;

#define MAKE_STATIC_STRING_IMPL(characters) ([] { \
        static StaticStringImpl impl(characters); \
        return &impl; \
    }())

template<> ALWAYS_INLINE Ref<StringImpl> StringImpl::constructInternal<Latin1Character>(StringImpl& string, unsigned length)
{
    return adoptRef(*new (NotNull, &string) StringImpl { length, Force8BitConstructor });
}

template<> ALWAYS_INLINE Ref<StringImpl> StringImpl::constructInternal<char16_t>(StringImpl& string, unsigned length)
{
    return adoptRef(*new (NotNull, &string) StringImpl { length });
}

template<> ALWAYS_INLINE std::span<const Latin1Character> StringImpl::span<Latin1Character>() const LIFETIME_BOUND
{
    return span8();
}

template<> ALWAYS_INLINE std::span<const char16_t> StringImpl::span<char16_t>() const LIFETIME_BOUND
{
    return span16();
}

template<typename CodeUnit, typename CodeUnitMatchFunction>
    requires (std::is_invocable_r_v<bool, CodeUnitMatchFunction, CodeUnit>)
inline size_t find(std::span<const CodeUnit> characters, NOESCAPE const CodeUnitMatchFunction& matchFunction, size_t start)
{
    while (start < characters.size()) {
        // FIXME: support NODELETE predicates (rdar://178355573).
        SUPPRESS_NODELETE if (matchFunction(characters[start]))
            return start;
        ++start;
    }
    return notFound;
}

template<typename CharacterType> inline size_t reverseFindLineTerminator(std::span<const CharacterType> characters, size_t start)
{
    if (characters.empty())
        return notFound;
    if (start >= characters.size())
        start = characters.size() - 1;
    auto character = characters[start];
    while (character != '\n' && character != '\r') {
        if (!start--)
            return notFound;
        character = characters[start];
    }
    return start;
}

template<typename CharacterType> inline size_t reverseFind(std::span<const CharacterType> characters, CharacterType matchCharacter, size_t start)
{
    if (characters.empty())
        return notFound;
    if (start >= characters.size())
        start = characters.size() - 1;
    size_t searchLength = start + 1;
    const CharacterType* result;
    if constexpr (sizeof(CharacterType) == 1)
        result = std::bit_cast<const CharacterType*>(reverseFind8(std::bit_cast<const uint8_t*>(characters.data()), static_cast<uint8_t>(matchCharacter), searchLength));
    else if constexpr (sizeof(CharacterType) == 2)
        result = std::bit_cast<const CharacterType*>(reverseFind16(std::bit_cast<const uint16_t*>(characters.data()), static_cast<uint16_t>(matchCharacter), searchLength));
    else
        result = std::bit_cast<const CharacterType*>(reverseFind32(std::bit_cast<const uint32_t*>(characters.data()), static_cast<uint32_t>(matchCharacter), searchLength));
    if (!result)
        return notFound;
    return result - characters.data();
}

ALWAYS_INLINE size_t reverseFind(std::span<const char16_t> characters, Latin1Character matchCharacter, size_t start)
{
    return reverseFind(characters, static_cast<char16_t>(matchCharacter), start);
}

inline size_t reverseFind(std::span<const Latin1Character> characters, char16_t matchCharacter, size_t start)
{
    if (!isLatin1(matchCharacter))
        return notFound;
    return reverseFind(characters, static_cast<Latin1Character>(matchCharacter), start);
}

inline size_t StringImpl::find(Latin1Character character, size_t start)
{
    if (is8Bit())
        return WTF::find(span8(), character, start);
    return WTF::find(span16(), character, start);
}

ALWAYS_INLINE size_t StringImpl::find(char character, size_t start)
{
    return find(byteCast<Latin1Character>(character), start);
}

inline size_t StringImpl::find(char16_t character, size_t start)
{
    if (is8Bit())
        return WTF::find(span8(), character, start);
    return WTF::find(span16(), character, start);
}

template<typename CodeUnitMatchFunction>
    requires (std::is_invocable_r_v<bool, CodeUnitMatchFunction, char16_t>)
size_t StringImpl::find(CodeUnitMatchFunction matchFunction, size_t start)
{
    if (is8Bit())
        return WTF::find(span8(), matchFunction, start);
    return WTF::find(span16(), matchFunction, start);
}

template<size_t inlineCapacity> inline bool equalIgnoringNullity(const Vector<char16_t, inlineCapacity>& a, StringImpl* b)
{
    return equalIgnoringNullity(a.data(), a.size(), b);
}

WTF_ALLOW_UNSAFE_BUFFER_USAGE_BEGIN
template<typename CharacterType1, typename CharacterType2>
inline std::strong_ordering codePointCompare(std::span<const CharacterType1> characters1, std::span<const CharacterType2> characters2)
{
    size_t commonLength = std::min(characters1.size(), characters2.size());

    auto* characters1Ptr = characters1.data();
    auto* characters2Ptr = characters2.data();
    size_t position = 0;

#if CPU(REGISTER64)
    if constexpr (sizeof(CharacterType1) == sizeof(CharacterType2) && (sizeof(CharacterType1) == 1 || sizeof(CharacterType1) == 2)) {
        using ChunkType = std::conditional_t<sizeof(CharacterType1) == 1, uint32_t, uint64_t>;
        constexpr size_t stride = sizeof(ChunkType) / sizeof(CharacterType1);
        for (; position + (stride - 1) < commonLength;) {
            // Even though CPU does not need aligned access, we cannot
            // simply dereference ChunkType* or the compiler may perform
            // optimizations based on the assumption that all ChunkType
            // objects are naturally aligned.
            auto lhs = unalignedLoad<ChunkType>(characters1Ptr);
            auto rhs = unalignedLoad<ChunkType>(characters2Ptr);
            if (lhs != rhs) {
                if constexpr (sizeof(CharacterType1) == 1)
                    return (flipBytes(lhs) > flipBytes(rhs)) ? std::strong_ordering::greater : std::strong_ordering::less;

#if CPU(ARM64)
                if constexpr (sizeof(CharacterType1) == 2) {
                    SUPPRESS_NODELETE auto rev16 = [] NODELETE SUPPRESS_NODELETE (uint64_t value) ALWAYS_INLINE_LAMBDA {
                        uint64_t result;
                        __asm__("rev16 %x0, %x1" : "=r"(result) : "r"(value));
                        return result;
                    };
                    return (rev16(flipBytes(lhs)) > rev16(flipBytes(rhs))) ? std::strong_ordering::greater : std::strong_ordering::less;
                }
#endif

                break;
            }

            characters1Ptr += stride;
            characters2Ptr += stride;
            position += stride;
        }
    }
#endif

    while (position < commonLength && *characters1Ptr == *characters2Ptr) {
        ++characters1Ptr;
        ++characters2Ptr;
        ++position;
    }

    if (position < commonLength)
        return (characters1Ptr[0] > characters2Ptr[0]) ? std::strong_ordering::greater : std::strong_ordering::less;

    if (characters1.size() == characters2.size())
        return std::strong_ordering::equal;
    return (characters1.size() > characters2.size()) ? std::strong_ordering::greater : std::strong_ordering::less;
}
WTF_ALLOW_UNSAFE_BUFFER_USAGE_END

// FIXME: For Latin1Character, isUnicodeCompatibleASCIIWhitespace(character) || character == 0x0085 || character == noBreakSpace would be enough
SUPPRESS_NODELETE inline bool isUnicodeWhitespace(char16_t character)
{
    return isASCII(character) ? isUnicodeCompatibleASCIIWhitespace(character) : u_isUWhiteSpace(character);
}

SUPPRESS_NODELETE inline bool deprecatedIsSpaceOrNewline(char16_t character)
{
    // Use isUnicodeCompatibleASCIIWhitespace() for all Latin-1 characters, which is incorrect as it
    // excludes U+0085 and U+00A0.
    return isLatin1(character) ? isUnicodeCompatibleASCIIWhitespace(character) : u_charDirection(character) == U_WHITE_SPACE_NEUTRAL;
}

SUPPRESS_NODELETE inline bool deprecatedIsNotSpaceOrNewline(char16_t character)
{
    return !deprecatedIsSpaceOrNewline(character);
}

inline StringImplShape::StringImplShape(uint32_t refCount, std::span<const Latin1Character> data, unsigned hashAndFlags)
    : m_state(State(refCount, hashAndFlags).bits())
    , m_data8(data.data())
    , m_length(data.size())
{
    RELEASE_ASSERT(data.size() <= MaxLength);
}

inline StringImplShape::StringImplShape(uint32_t refCount, std::span<const char16_t> data, unsigned hashAndFlags)
    : m_state(State(refCount, hashAndFlags).bits())
    , m_data16(data.data())
    , m_length(data.size())
{
    RELEASE_ASSERT(data.size() <= MaxLength);
}

constexpr StringImplShape::StringImplShape(uint32_t refCount, ASCIILiteral literal, unsigned hashAndFlags, ConstructWithConstExprTag)
    : m_state(State(refCount, hashAndFlags).bits())
    , m_data8Char(literal.characters())
    , m_length(literal.length())
{
    RELEASE_ASSERT(m_length <= MaxLength);
}

template<unsigned characterCount> constexpr StringImplShape::StringImplShape(uint32_t refCount, unsigned length, const char16_t (&characters)[characterCount], unsigned hashAndFlags, ConstructWithConstExprTag)
    : m_state(State(refCount, hashAndFlags).bits())
    , m_data16Char(characters)
    , m_length(length)
{
    RELEASE_ASSERT(length <= MaxLength);
}

inline bool StringImpl::containsOnlyASCII() const
{
    if (is8Bit())
        return charactersAreAllASCII(span8());
    return charactersAreAllASCII(span16());
}

inline bool StringImpl::containsOnlyLatin1() const
{
    if (is8Bit())
        return true;
    return charactersAreAllLatin1(span16());
}

template<bool isSpecialCharacter(char16_t), typename CharacterType, std::size_t Extent> inline bool containsOnly(std::span<const CharacterType, Extent> characters)
{
    for (auto character : characters) {
        if (!isSpecialCharacter(character))
            return false;
    }
    return true;
}

template<bool isSpecialCharacter(char16_t)> inline bool StringImpl::containsOnly() const
{
    if (is8Bit())
        return WTF::containsOnly<isSpecialCharacter>(span8());
    return WTF::containsOnly<isSpecialCharacter>(span16());
}

inline StringImpl::StringImpl(unsigned length, Force8Bit)
    : StringImplShape(s_refCountIncrement, unsafeMakeSpan(tailPointer<Latin1Character>(), length), s_hashFlag8BitBuffer | StringNormal | BufferInternal)
{
    ASSERT(m_data8);
    ASSERT(m_length);

    STRING_STATS_ADD_8BIT_STRING(m_length);
}

inline StringImpl::StringImpl(unsigned length)
    : StringImplShape(s_refCountIncrement, unsafeMakeSpan(tailPointer<char16_t>(), length), s_hashZeroValue | StringNormal | BufferInternal)
{
    ASSERT(m_data16);
    ASSERT(m_length);

    STRING_STATS_ADD_16BIT_STRING(m_length);
}

template<typename CharacterType, typename Malloc>
MallocSpan<CharacterType, StringImplMalloc> StringImpl::toStringImplMallocSpan(MallocSpan<CharacterType, Malloc> characters)
{
    if constexpr (std::is_same_v<Malloc, StringImplMalloc>)
        return characters;
    else if constexpr (FreeableByStringImplMalloc<Malloc>)
        return adoptMallocSpan<CharacterType, StringImplMalloc>(characters.leakSpan());
    else {
        auto buffer = MallocSpan<CharacterType, StringImplMalloc>::malloc(characters.sizeInBytes());
        copyCharacters(buffer.mutableSpan(), characters.span());
        return buffer;
    }
}

template<typename Malloc>
inline StringImpl::StringImpl(MallocSpan<Latin1Character, Malloc> characters)
    : StringImplShape(s_refCountIncrement, toStringImplMallocSpan(WTF::move(characters)).leakSpan(), s_hashFlag8BitBuffer | StringNormal | BufferOwned)
{
    ASSERT(m_data8);
    ASSERT(m_length);

    STRING_STATS_ADD_8BIT_STRING(m_length);
}

inline StringImpl::StringImpl(std::span<const char16_t> characters, ConstructWithoutCopyingTag, BufferOwnership ownership)
    : StringImplShape(s_refCountIncrement, characters, s_hashZeroValue | StringNormal | ownership)
{
    ASSERT(m_data16);
    ASSERT(m_length);

    STRING_STATS_ADD_16BIT_STRING(m_length);
}

inline StringImpl::StringImpl(std::span<const Latin1Character> characters, ConstructWithoutCopyingTag, BufferOwnership ownership)
    : StringImplShape(s_refCountIncrement, characters, s_hashFlag8BitBuffer | StringNormal | ownership)
{
    ASSERT(m_data8);
    ASSERT(m_length);

    STRING_STATS_ADD_8BIT_STRING(m_length);
}

template<typename Malloc>
inline StringImpl::StringImpl(MallocSpan<char16_t, Malloc> characters)
    : StringImplShape(s_refCountIncrement, toStringImplMallocSpan(WTF::move(characters)).leakSpan(), s_hashZeroValue | StringNormal | BufferOwned)
{
    ASSERT(m_data16);
    ASSERT(m_length);

    STRING_STATS_ADD_16BIT_STRING(m_length);
}

inline StringImpl::StringImpl(std::span<const Latin1Character> characters, Ref<StringImpl>&& base)
    : StringImplShape(s_refCountIncrement, characters, s_hashFlag8BitBuffer | StringNormal | BufferSubstring)
{
    ASSERT(is8Bit());
    ASSERT(m_data8);
    ASSERT(m_length);
    ASSERT(base->bufferOwnership() != BufferSubstring);

    substringBuffer() = &base.leakRef();

    STRING_STATS_ADD_8BIT_STRING2(m_length, true);
}

inline StringImpl::StringImpl(std::span<const char16_t> characters, Ref<StringImpl>&& base)
    : StringImplShape(s_refCountIncrement, characters, s_hashZeroValue | StringNormal | BufferSubstring)
{
    ASSERT(!is8Bit());
    ASSERT(m_data16);
    ASSERT(m_length);
    ASSERT(base->bufferOwnership() != BufferSubstring);

    substringBuffer() = &base.leakRef();

    STRING_STATS_ADD_16BIT_STRING2(m_length, true);
}

ALWAYS_INLINE Ref<StringImpl> StringImpl::createSubstringSharingImpl(StringImpl& rep, unsigned offset, unsigned length)
{
    ASSERT(length <= rep.length());

    if (!length)
        return *empty();

    // Copying the thing would save more memory sometimes, largely due to the size of pointer.
    size_t substringSize = allocationSize<StringImpl*>(1);
    if (rep.is8Bit()) {
        if (substringSize >= allocationSize<Latin1Character>(length))
            return create(rep.span8().subspan(offset, length));
    } else {
        auto span = rep.span16().subspan(offset, length);
        if (substringSize >= allocationSize<Latin1Character>(length) && charactersAreAllLatin1(span))
            return create8BitUnconditionally(span);

        if (substringSize >= allocationSize<char16_t>(length))
            return create(span);
    }

    SUPPRESS_UNCOUNTED_LOCAL auto* ownerRep = ((rep.bufferOwnership() == BufferSubstring) ? rep.substringBuffer() : &rep);

    // We allocate a buffer that contains both the StringImpl struct as well as the pointer to the owner string.
    SUPPRESS_UNCOUNTED_LOCAL auto* stringImpl = static_cast<StringImpl*>(StringImplOnlyMalloc::malloc(substringSize));
    if (rep.is8Bit())
        return adoptRef(*new (NotNull, stringImpl) StringImpl(rep.span8().subspan(offset, length), *ownerRep));
    return adoptRef(*new (NotNull, stringImpl) StringImpl(rep.span16().subspan(offset, length), *ownerRep));
}

template<IsStringStorageCharacter CharacterType> ALWAYS_INLINE RefPtr<StringImpl> StringImpl::tryCreateUninitialized(size_t length, std::span<CharacterType>& output)
{
    if (!length) {
        output = { };
        return empty();
    }

    if (!isValidLength<CharacterType>(length)) {
        output = { };
        return nullptr;
    }
    SUPPRESS_UNCOUNTED_LOCAL StringImpl* result = (StringImpl*)StringImplHeaderMalloc::tryMalloc(allocationSize<CharacterType>(length));
    if (!result) [[unlikely]] {
        output = { };
        return nullptr;
    }
    output = unsafeMakeSpan(result->tailPointer<CharacterType>(), length);

    return constructInternal<CharacterType>(*result, length);
}

template<IsStringStorageCharacter CharacterType, size_t inlineCapacity, typename OverflowHandler, size_t minCapacity, typename Malloc>
inline Ref<StringImpl> StringImpl::adopt(Vector<CharacterType, inlineCapacity, OverflowHandler, minCapacity, Malloc>&& vector)
{
    if constexpr (std::is_same_v<Malloc, StringImplMalloc> || FreeableByStringImplMalloc<Malloc>) {
        if (!vector.size())
            return *empty();
        return adoptRef(*new StringImpl(vector.releaseBuffer()));
    } else
        return create(vector.span());
}

inline size_t StringImpl::cost() const
{
    auto currentState = state<MemoryOrder::Relaxed>();
    // For substrings, return the cost of the base string.
    if (currentState.bufferOwnership() == BufferSubstring)
        return substringBuffer()->cost();

    // Note: we must not alter the hash and flags in instances of StaticStringImpl.
    // We ensure this by pre-setting the s_hashFlagDidReportCost bit in all instances of
    // StaticStringImpl. As a result, StaticStringImpl instances will always return a cost of
    // 0 here and avoid modifying m_state.
    if (currentState.didReportCost())
        return 0;

    if (setMutableFlags(s_hashFlagDidReportCost) & s_hashFlagDidReportCost)
        return 0;
    size_t result = m_length;
    if (!currentState.is8Bit())
        result <<= 1;
    return result;
}

inline size_t StringImpl::costDuringGC()
{
    auto currentState = state<MemoryOrder::Relaxed>();
    if (currentState.isStatic())
        return 0;

    if (currentState.bufferOwnership() == BufferSubstring)
        return divideRoundedUp<size_t>(substringBuffer()->costDuringGC(), currentState.refCountValue());

    size_t result = m_length;
    if (!currentState.is8Bit())
        result <<= 1;
    return divideRoundedUp<size_t>(result, currentState.refCountValue());
}

ALWAYS_INLINE unsigned StringImpl::setMutableFlags(unsigned bits) const
{
    return State::fromBits(m_state.exchangeOr<MemoryOrder::Relaxed>(State(0, bits).bits())).hashAndFlags;
}

inline void StringImpl::setIsAtom(bool isAtom)
{
    ASSERT(!isStatic());
    ASSERT(!isSymbol());
    if (isAtom)
        setMutableFlags(s_hashFlagStringKindIsAtom);
    else
        m_state.exchangeAnd<MemoryOrder::Relaxed>(~State(0, s_hashFlagStringKindIsAtom).bits());
}

inline void StringImpl::setHash(unsigned hash) const
{
    // The high bits of 'hash' are always empty, but we prefer to store our flags
    // in the low bits because it makes them slightly more efficient to access.
    // So, we shift left and right when setting and getting our hash code.

#if USE(BUN_JSC_ADDITIONS)
    // Other threads may have hashed the string, made it an atom and made that immortal since the caller found no hash.
    ASSERT(!isStatic() || hasHash());
#else
    ASSERT(!isStatic());
#endif
    // Multiple clients assume that StringHasher is the canonical string hash function.
    ASSERT(hash == (is8Bit() ? StringHasher::computeHashAndMaskTop8Bits(span8()) : StringHasher::computeHashAndMaskTop8Bits(span16())));
    ASSERT(!(hash & (s_flagMask << (8 * sizeof(hash) - s_flagCount)))); // Verify that enough high bits are empty.

    unsigned shiftedHash = hash << s_flagCount;
    ASSERT(!(shiftedHash & s_flagMask)); // Verify that enough low bits are empty after shift.
    ASSERT(shiftedHash); // Verify that 0 is a valid sentinel hash value.

    // Another thread may have concurrently stored the same hash.
    [[maybe_unused]] unsigned oldHash = setMutableFlags(shiftedHash) >> s_flagCount;
    ASSERT(!oldHash || oldHash == hash);
}

inline void StringImpl::initializeHashAndIsAtom(unsigned hash)
{
    auto currentState = state<MemoryOrder::Relaxed>();
    ASSERT(!currentState.isStatic());
    ASSERT(!currentState.isSymbol());
    ASSERT(currentState.hasOneRef());
    ASSERT(!currentState.hasHash());
    ASSERT(!currentState.isAtom());
    ASSERT(hash == (currentState.is8Bit() ? StringHasher::computeHashAndMaskTop8Bits(span8()) : StringHasher::computeHashAndMaskTop8Bits(span16())));
    ASSERT(!(hash & (s_flagMask << (8 * sizeof(hash) - s_flagCount))));

    unsigned shiftedHash = hash << s_flagCount;
    ASSERT(!(shiftedHash & s_flagMask));
    ASSERT(shiftedHash);

    currentState.hashAndFlags |= shiftedHash | s_hashFlagStringKindIsAtom;
    m_state.store<MemoryOrder::Relaxed>(currentState.bits());
}

inline void StringImpl::makeStatic()
{
    auto currentState = state<MemoryOrder::Relaxed>();
    ASSERT(!currentState.isStatic());
    ASSERT(currentState.hasOneRef());
    ASSERT(!currentState.hasHash());

    unsigned computedHash = currentState.is8Bit() ? StringHasher::computeHashAndMaskTop8Bits(span8()) : StringHasher::computeHashAndMaskTop8Bits(span16());
    unsigned shiftedHash = computedHash << s_flagCount;
    ASSERT(!(shiftedHash & s_flagMask));
    ASSERT(shiftedHash);

    currentState.hashAndFlags |= shiftedHash | s_hashFlagDidReportCost;
    currentState.refCount |= s_refCountFlagIsStaticString;
    m_state.store<MemoryOrder::Relaxed>(currentState.bits());
}

inline void StringImpl::ref()
{
    STRING_STATS_REF_STRING(*this);

#if USE(BUN_JSC_ADDITIONS)
    // The count of a static string is never written. Every thread uses the same static atoms, and each write to
    // one would take its cache line away from all the other threads.
    if (isStatic())
        return;
#endif

#if TSAN_ENABLED
    if (isStatic())
        return;
#endif

    m_state.exchangeAdd<MemoryOrder::Relaxed>(s_refCountIncrementBits);
}

NODELETE inline bool StringImpl::tryRef()
{
#if USE(BUN_JSC_ADDITIONS)
    // As in ref(). A static atom is an entry of the atom table for good, so every lookup of its text comes here.
    if (isStatic())
        return true;
    // Only the count of an atom or a symbol is sure to reach zero before the string is destroyed (derefSlowCase()).
    ASSERT(isAtom() || isSymbol());
#endif

#if TSAN_ENABLED
    if (isStatic())
        return true;
#endif

    // FIXME: support NODELETE predicates (rdar://178355573).
    SUPPRESS_NODELETE if (!m_state.transaction<MemoryOrder::Relaxed>([](uint64_t& bits) {
        auto state = State::fromBits(bits);
        if (!state.hasAtLeastOneRef())
            return false;
        state.refCount += s_refCountIncrement;
        bits = state.bits();
        return true;
    }))
        return false;

    STRING_STATS_REF_STRING(*this);
    return true;
}

inline void StringImpl::deref()
{
    STRING_STATS_DEREF_STRING(*this);

#if USE(BUN_JSC_ADDITIONS)
    // A static string is not counted. A string with one reference skips the atomic write: derefSlowCase() destroys it
    // as it is, unless it is of a kind that a table can still find. The write is a compare-exchange and not a subtract
    // because its failure tells that another thread is at the same count, while this one still holds its reference.
    auto currentState = state<MemoryOrder::Relaxed>();
    if (currentState.isStatic())
        return;
    uint64_t bits = currentState.bits();
    if (currentState.hasOneRef() || m_state.compareExchangeStrong<MemoryOrder::Release>(bits, bits - s_refCountIncrementBits) != bits)
        derefSlowCase(this);
#else
#if TSAN_ENABLED
    if (isStatic())
        return;
#endif

    // Use Release rather than AcquireRelease to keep inlined deref() cheap; ~StringImpl() performs the matching Acquire.
    auto oldState = State::fromBits(m_state.exchangeSub<MemoryOrder::Release>(s_refCountIncrementBits));
    if (!oldState.hasOneRef())
        return;

    StringImpl::destroy(this);
#endif
}

template<typename SourceCharacterType>
inline void StringImpl::iterCharacters(jsstring_iterator* iter, unsigned start, const SourceCharacterType* source, unsigned numCharacters)
{
    static_assert(std::is_same_v<SourceCharacterType, Latin1Character> || std::is_same_v<SourceCharacterType, char16_t>);

    if constexpr (std::is_same_v<SourceCharacterType, Latin1Character>) {
       iter->write8(iter, (const void*) source, numCharacters, start);
    } else {
       iter->write16(iter, (const void*) source, numCharacters, start);
    }
}

inline char16_t StringImpl::at(unsigned i) const
{
    return is8Bit() ? char16_t { span8()[i] } : span16()[i];
}

inline StringImpl::StringImpl(CreateSymbolTag, std::span<const Latin1Character> characters)
    : StringImplShape(s_refCountIncrement, characters, s_hashFlag8BitBuffer | StringSymbol | BufferSubstring)
{
    ASSERT(is8Bit());
    ASSERT(m_data8);
    STRING_STATS_ADD_8BIT_STRING2(m_length, true);
}

inline StringImpl::StringImpl(CreateSymbolTag, std::span<const char16_t> characters)
    : StringImplShape(s_refCountIncrement, characters, s_hashZeroValue | StringSymbol | BufferSubstring)
{
    ASSERT(!is8Bit());
    ASSERT(m_data16);
    STRING_STATS_ADD_16BIT_STRING2(m_length, true);
}

inline StringImpl::StringImpl(CreateSymbolTag)
    : StringImplShape(s_refCountIncrement, empty()->span8(), s_hashFlag8BitBuffer | StringSymbol | BufferSubstring)
{
    ASSERT(is8Bit());
    ASSERT(m_data8);
    STRING_STATS_ADD_8BIT_STRING2(m_length, true);
}

template<typename T> inline size_t StringImpl::allocationSize(Checked<size_t> tailElementCount)
{
    return tailOffset<T>() + tailElementCount * sizeof(T);
}

template<typename CharacterType>
inline constexpr bool StringImpl::isValidLength(size_t length)
{
    // In order to not overflow the unsigned length, the check for (std::numeric_limits<unsigned>::max() - sizeof(StringImpl)) is needed when sizeof(CharacterType) == 2.
    constexpr size_t max = std::min(static_cast<size_t>(MaxLength), (std::numeric_limits<unsigned>::max() - sizeof(StringImpl)) / sizeof(CharacterType));
    return length <= max;
}

template<typename T> constexpr size_t StringImpl::tailOffset()
{
    return roundUpToMultipleOf<alignof(T)>(offsetof(StringImpl, m_length) + sizeof(StringImpl::m_length));
}

WTF_ALLOW_UNSAFE_BUFFER_USAGE_BEGIN
template<typename T> inline const T* StringImpl::tailPointer() const
{
    return reinterpret_cast_ptr<const T*>(reinterpret_cast<const uint8_t*>(this) + tailOffset<T>());
}

template<typename T> inline T* StringImpl::tailPointer()
{
    return reinterpret_cast_ptr<T*>(reinterpret_cast<uint8_t*>(this) + tailOffset<T>());
}
WTF_ALLOW_UNSAFE_BUFFER_USAGE_END

template<typename CharacterType> inline Ref<StringImpl> StringImpl::createUninitializedInternalNonEmpty(size_t length, std::span<CharacterType>& data)
{
    ASSERT(length);

    // Allocate a single buffer large enough to contain the StringImpl
    // struct as well as the data which it contains. This removes one
    // heap allocation from this call.
    if (!isValidLength<CharacterType>(length))
        CRASH();

    SUPPRESS_UNCOUNTED_LOCAL StringImpl* string = static_cast<StringImpl*>(StringImplHeaderMalloc::malloc(allocationSize<CharacterType>(length)));
    data = unsafeMakeSpan(string->tailPointer<CharacterType>(), length);
    return constructInternal<CharacterType>(*string, length);
}

inline StringImpl* const& StringImpl::substringBuffer() const
{
    ASSERT_WITH_SECURITY_IMPLICATION(bufferOwnership() == BufferSubstring);

    return *tailPointer<StringImpl*>();
}

inline StringImpl*& StringImpl::substringBuffer()
{
    ASSERT_WITH_SECURITY_IMPLICATION(bufferOwnership() == BufferSubstring);

    return *tailPointer<StringImpl*>();
}

inline void StringImpl::assertHashIsCorrect() const
{
    ASSERT(existingHash() == StringHasher::computeHashAndMaskTop8Bits(span8()));
}

constexpr StringImpl::StaticStringImpl::StaticStringImpl(ASCIILiteral literal, StringKind stringKind)
    : StringImplShape(s_refCountFlagIsStaticString, literal,
        s_hashFlag8BitBuffer | s_hashFlagDidReportCost | stringKind | BufferInternal | (StringHasher::computeLiteralHashAndMaskTop8Bits(literal) << s_flagCount), ConstructWithConstExpr)
{
}

template<unsigned characterCount> constexpr StringImpl::StaticStringImpl::StaticStringImpl(const char16_t (&characters)[characterCount], StringKind stringKind)
    : StringImplShape(s_refCountFlagIsStaticString, characterCount - 1, characters,
        s_hashFlagDidReportCost | stringKind | BufferInternal | (StringHasher::computeLiteralHashAndMaskTop8Bits(characters) << s_flagCount), ConstructWithConstExpr)
{
}

inline StringImpl::StaticStringImpl::operator StringImpl&()
{
    SUPPRESS_MEMORY_UNSAFE_CAST return *reinterpret_cast<StringImpl*>(this);
}

inline StringImpl::StaticStringImpl::operator const StringImpl&() const
{
    SUPPRESS_MEMORY_UNSAFE_CAST return *reinterpret_cast<const StringImpl*>(this);
}

inline bool equalIgnoringASCIICase(const StringImpl& a, const StringImpl& b)
{
    return equalIgnoringASCIICaseCommon(a, b);
}

inline bool equalIgnoringASCIICase(const StringImpl& a, ASCIILiteral b)
{
    return equalIgnoringASCIICaseCommon(a, b.characters());
}

inline bool equalIgnoringASCIICase(const StringImpl* a, ASCIILiteral b)
{
    return a && equalIgnoringASCIICase(*a, b);
}

NODELETE inline bool startsWithLettersIgnoringASCIICase(const StringImpl& string, ASCIILiteral literal)
{
    return startsWithLettersIgnoringASCIICaseCommon(string, literal);
}

NODELETE inline bool startsWithLettersIgnoringASCIICase(const StringImpl* string, ASCIILiteral literal)
{
    return string && startsWithLettersIgnoringASCIICase(*string, literal);
}

inline bool equalLettersIgnoringASCIICase(const StringImpl& string, ASCIILiteral literal)
{
    return equalLettersIgnoringASCIICaseCommon(string, literal);
}

inline bool equalLettersIgnoringASCIICase(const StringImpl* string, ASCIILiteral literal)
{
    return string && equalLettersIgnoringASCIICase(*string, literal);
}

template<typename CharacterType, typename Predicate> ALWAYS_INLINE Ref<StringImpl> StringImpl::removeCharactersImpl(std::span<const CharacterType> characters, NOESCAPE const Predicate& findMatch)
{
    auto from = characters;

    // Assume the common case will not remove any characters
    while (!from.empty() && !findMatch(from[0]))
        skip(from, 1);
    if (from.empty())
        return *this;

    StringBuffer<CharacterType> data(m_length);
    auto to = data.span();
    unsigned outc = from.data() - characters.data();

    copyCharacters(to, characters.first(outc));

    do {
        while (!from.empty() && findMatch(from[0]))
            skip(from, 1);
        while (!from.empty() && !findMatch(from[0]))
            to[outc++] = consume(from);
    } while (!from.empty());

    data.shrink(outc);

    return adopt(WTF::move(data));
}

template<typename Predicate>
inline Ref<StringImpl> StringImpl::removeCharacters(NOESCAPE const Predicate& findMatch)
{
    static_assert(!std::is_function_v<Predicate>, "Passing a lambda instead of a function pointer helps the compiler with inlining");
    if (is8Bit())
        return removeCharactersImpl(span8(), findMatch);
    return removeCharactersImpl(span16(), findMatch);
}

inline Ref<StringImpl> StringImpl::createByReplacingInCharacters(std::span<const Latin1Character> characters, char16_t target, char16_t replacement, size_t indexOfFirstTargetCharacter)
{
    ASSERT(indexOfFirstTargetCharacter < characters.size());
    if (isLatin1(replacement)) {
        std::span<Latin1Character> data;
        Latin1Character oldChar = target;
        Latin1Character newChar = replacement;
        auto newImpl = createUninitializedInternalNonEmpty(characters.size(), data);
        memcpySpan(data, characters.first(indexOfFirstTargetCharacter));
        for (size_t i = indexOfFirstTargetCharacter; i != characters.size(); ++i) {
            Latin1Character character = characters[i];
            data[i] = character == oldChar ? newChar : character;
        }
        return newImpl;
    }

    std::span<char16_t> data;
    auto newImpl = createUninitializedInternalNonEmpty(characters.size(), data);
    size_t i = 0;
    for (auto character : characters)
        data[i++] = character == target ? replacement : char16_t { character };
    return newImpl;
}

inline Ref<StringImpl> StringImpl::createByReplacingInCharacters(std::span<const char16_t> characters, char16_t target, char16_t replacement, size_t indexOfFirstTargetCharacter)
{
    ASSERT(indexOfFirstTargetCharacter < characters.size());
    std::span<char16_t> data;
    auto newImpl = createUninitializedInternalNonEmpty(characters.size(), data);
    copyCharacters(data, characters.first(indexOfFirstTargetCharacter));
    for (size_t i = indexOfFirstTargetCharacter; i != characters.size(); ++i) {
        char16_t character = characters[i];
        data[i] = character == target ? replacement : character;
    }
    return newImpl;
}

inline RefPtr<StringImpl> StringImpl::createOrNull(std::span<const Latin1Character> characters)
{
    if (!characters.data())
        return nullptr;
    return create(characters);
}

inline RefPtr<StringImpl> StringImpl::createOrNull(std::span<const char16_t> characters)
{
    if (!characters.data())
        return nullptr;
    return create(characters);
}

inline RefPtr<StringImpl> StringImpl::createOrNull(ASCIILiteral literal)
{
    if (literal.isNull())
        return nullptr;
    return create(literal);
}

inline RefPtr<StringImpl> StringImpl::fromLatin1(const char* characters)
{
    if (!characters)
        return nullptr;
    return create(byteCast<Latin1Character>(unsafeSpan(characters)));
}

inline RefPtr<StringImpl> StringImpl::fromLatin1(std::span<const char> characters)
{
    if (!characters.data())
        return nullptr;
    return create(byteCast<Latin1Character>(characters));
}

inline RefPtr<StringImpl> HashTraits<RefPtr<StringImpl>>::peek(const RefPtr<StringImpl>& value) { return value; }
inline RefPtr<StringImpl> HashTraits<RefPtr<StringImpl>>::peek(StringImpl* value) { return value; }

inline ASCIILiteral::operator RefPtr<StringImpl>() const
{
    if (isNull())
        return nullptr;
    return StringImpl::create(*this);
}

// X*, const X*, RefPtr<X, ...> or Ref<X, ...>, where X derives from StringImpl. Uses std::is_convertible on pointers
// so that it is false, not an error, for incomplete types.
template<typename> struct StringImplPointerLikeTraits {
    static constexpr bool value = false;
};

template<typename X> requires std::is_convertible_v<X*, const StringImpl*>
struct StringImplPointerLikeTraits<X*> {
    static constexpr bool value = true;
    using PointeeType = std::remove_const_t<X>;
    static StringImpl* toImpl(X* pointer) { return const_cast<StringImpl*>(static_cast<const StringImpl*>(pointer)); }
};

template<typename X, typename PtrTraits, typename RefDerefTraits> requires std::is_convertible_v<X*, const StringImpl*>
struct StringImplPointerLikeTraits<RefPtr<X, PtrTraits, RefDerefTraits>> {
    static constexpr bool value = true;
    using PointeeType = std::remove_const_t<X>;
    static StringImpl* toImpl(const RefPtr<X, PtrTraits, RefDerefTraits>& pointer) { return const_cast<StringImpl*>(static_cast<const StringImpl*>(pointer.get())); }
};

template<typename X, typename PtrTraits, typename RefDerefTraits> requires std::is_convertible_v<X*, const StringImpl*>
struct StringImplPointerLikeTraits<Ref<X, PtrTraits, RefDerefTraits>> {
    static constexpr bool value = true;
    using PointeeType = std::remove_const_t<X>;
    static StringImpl* toImpl(const Ref<X, PtrTraits, RefDerefTraits>& pointer) { return const_cast<StringImpl*>(static_cast<const StringImpl*>(pointer.ptr())); }
};

template<typename T> concept StringImplPointerLike = StringImplPointerLikeTraits<std::remove_cvref_t<T>>::value;

template<StringImplPointerLike T> using StringImplPointeeType = typename StringImplPointerLikeTraits<std::remove_cvref_t<T>>::PointeeType;

template<typename T> concept AtomStringImplPointerLike = StringImplPointerLike<T> && std::same_as<StringImplPointeeType<T>, AtomStringImpl>;

template<typename T> concept PlainStringImplPointerLike = StringImplPointerLike<T> && std::same_as<StringImplPointeeType<T>, StringImpl>;

template<StringImplPointerLike T> ALWAYS_INLINE StringImpl* CLANG_POINTER_CONVERSION toStringImplPointer(const T& pointer LIFETIME_BOUND)
{
    return StringImplPointerLikeTraits<std::remove_cvref_t<T>>::toImpl(pointer);
}

// find(), contains() and similar Vector functions compare string smart pointers by contents, except that atoms compare
// with atoms by identity.
template<typename X> struct StringImplPointerVectorTraits : VectorTraitsBase<false, void> {
    static constexpr bool canInitializeWithMemset = true;
    static constexpr bool canMoveWithMemcpy = true;
    static constexpr bool canCompareWithMemcmp = std::same_as<X, AtomStringImpl>;

    template<StringImplPointerLike Item, StringImplPointerLike Value> requires PlainStringImplPointerLike<Item> || PlainStringImplPointerLike<Value>
    static bool elementEquals(const Item& item, const Value& value)
    {
        return equal(toStringImplPointer(item), toStringImplPointer(value));
    }

    template<StringImplPointerLike Item, std::same_as<ASCIILiteral> Literal>
    static bool elementEquals(const Item& item, Literal value)
    {
        return equal(toStringImplPointer(item), value);
    }
};

template<> struct VectorTraits<RefPtr<StringImpl>> : StringImplPointerVectorTraits<StringImpl> { };
template<> struct VectorTraits<Ref<StringImpl>> : StringImplPointerVectorTraits<StringImpl> { };
template<> struct VectorTraits<RefPtr<AtomStringImpl>> : StringImplPointerVectorTraits<AtomStringImpl> { };
template<> struct VectorTraits<Ref<AtomStringImpl>> : StringImplPointerVectorTraits<AtomStringImpl> { };

// A null string is not equal to ""_s.
template<typename T, typename U, typename V, std::same_as<ASCIILiteral> Literal> requires StringImplClass<T>
inline bool operator==(const RefPtr<T, U, V>& a, Literal b)
{
    return equal(static_cast<const StringImpl*>(a.get()), b);
}

template<typename T, typename PtrTraits, typename RefDerefTraits, std::same_as<ASCIILiteral> Literal> requires StringImplClass<T>
inline bool operator==(const Ref<T, PtrTraits, RefDerefTraits>& a, Literal b)
{
    return equal(static_cast<const StringImpl*>(a.ptr()), b);
}

// Comparing string pointers where one side is a plain StringImpl compares identity, which is almost always a mistake. Use
// equal() for contents and isSameImpl() for identity. Comparisons between atoms, and with nullptr, stay legal.
template<typename A, typename B> concept StringImplPointerComparisonIsForbidden = StringImplPointerLike<A> && StringImplPointerLike<B>
    && (PlainStringImplPointerLike<A> || PlainStringImplPointerLike<B>);

template<typename T, typename U, typename V, typename X, typename Y, typename Z>
    requires StringImplPointerComparisonIsForbidden<RefPtr<T, U, V>, RefPtr<X, Y, Z>>
bool operator==(const RefPtr<T, U, V>&, const RefPtr<X, Y, Z>&) = delete;

template<typename T, typename U, typename V, typename X>
    requires StringImplPointerComparisonIsForbidden<RefPtr<T, U, V>, X*>
bool operator==(const RefPtr<T, U, V>&, X*) = delete;

template<typename X, typename APtrTraits, typename ARefDerefTraits, typename Y, typename BPtrTraits, typename BRefDerefTraits>
    requires StringImplPointerComparisonIsForbidden<Ref<X, APtrTraits, ARefDerefTraits>, Ref<Y, BPtrTraits, BRefDerefTraits>>
bool operator==(const Ref<X, APtrTraits, ARefDerefTraits>&, const Ref<Y, BPtrTraits, BRefDerefTraits>&) = delete;

template<typename X, typename PtrTraits, typename RefDerefTraits, typename Y>
    requires StringImplPointerComparisonIsForbidden<Ref<X, PtrTraits, RefDerefTraits>, Y*>
bool operator==(const Ref<X, PtrTraits, RefDerefTraits>&, Y*) = delete;

template<typename T, typename U, typename V, typename X, typename PtrTraits, typename RefDerefTraits>
    requires StringImplPointerComparisonIsForbidden<RefPtr<T, U, V>, Ref<X, PtrTraits, RefDerefTraits>>
bool operator==(const RefPtr<T, U, V>&, const Ref<X, PtrTraits, RefDerefTraits>&) = delete;

template<typename T, typename U, typename V, typename X, typename Y, typename Z>
    requires StringImplPointerComparisonIsForbidden<RefPtr<T, U, V>, RefPtr<X, Y, Z>>
bool operator<(const RefPtr<T, U, V>&, const RefPtr<X, Y, Z>&) = delete;

template<typename T, typename U, typename V, typename X>
    requires StringImplPointerComparisonIsForbidden<RefPtr<T, U, V>, X*>
bool operator<(const RefPtr<T, U, V>&, X*) = delete;

template<typename T, typename U, typename V, typename X>
    requires StringImplPointerComparisonIsForbidden<RefPtr<T, U, V>, X*>
bool operator<(X*, const RefPtr<T, U, V>&) = delete;

template<typename T, typename U, typename V, typename X, typename Y, typename Z>
    requires StringImplPointerComparisonIsForbidden<RefPtr<T, U, V>, RefPtr<X, Y, Z>>
std::strong_ordering operator<=>(const RefPtr<T, U, V>&, const RefPtr<X, Y, Z>&) = delete;

template<typename T, typename U, typename V, typename X>
    requires StringImplPointerComparisonIsForbidden<RefPtr<T, U, V>, X*>
std::strong_ordering operator<=>(const RefPtr<T, U, V>&, X*) = delete;

namespace Detail {

// A string literal as a structural type, so it can be a template argument of operator""_si.
template<size_t characterCountIncludingNullTerminator>
struct StaticStringImplLiteral {
    consteval StaticStringImplLiteral(const char (&literal)[characterCountIncludingNullTerminator])
    {
        static_assert(characterCountIncludingNullTerminator >= 1);
        std::span<const char, characterCountIncludingNullTerminator> source { literal };
        for (size_t i = 0; i + 1 < characterCountIncludingNullTerminator; ++i) {
            if (!source[i] || static_cast<unsigned char>(source[i]) >= 0x80)
                stringImplLiteralMustBeASCIIWithoutNullCharacters();
            characters[i] = source[i];
        }
        if (source[characterCountIncludingNullTerminator - 1])
            stringImplLiteralMustBeASCIIWithoutNullCharacters();
    }

    // Intentionally not constexpr: calling it makes the literal operator ill-formed.
    static void stringImplLiteralMustBeASCIIWithoutNullCharacters();

    std::array<char, characterCountIncludingNullTerminator> characters { };
};

} // namespace Detail

inline namespace StringLiterals {

// Immortal and shared by all uses of the literal; does not allocate.
template<Detail::StaticStringImplLiteral literal>
ALWAYS_INLINE RefPtr<StringImpl> operator""_si()
{
    static constinit StaticStringImpl impl { ASCIILiteral::fromLiteralUnsafe(literal.characters.data()) };
    return static_cast<StringImpl&>(impl);
}

} // inline StringLiterals

} // namespace WTF

using WTF::StaticStringImpl;
using WTF::StringImpl;
using WTF::equal;
using WTF::isUnicodeWhitespace;
using WTF::deprecatedIsSpaceOrNewline;
using WTF::deprecatedIsNotSpaceOrNewline;
using WTF::TrailingZerosPolicy;
