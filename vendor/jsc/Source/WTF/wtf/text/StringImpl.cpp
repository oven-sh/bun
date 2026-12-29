/*
 * Copyright (C) 1999 Lars Knoll (knoll@kde.org)
 *           (C) 1999 Antti Koivisto (koivisto@kde.org)
 *           (C) 2001 Dirk Mueller ( mueller@kde.org )
 * Copyright (C) 2003-2020 Apple Inc. All rights reserved.
 * Copyright (C) 2006 Andrew Wellington (proton@wiretapped.net)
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

#include "config.h"

#include <wtf/NeverDestroyed.h>
#include "wtf/DebugHeap.h"
#include <wtf/text/StringImpl.h>

#include <wtf/HashFunctions.h>
#include <wtf/Lock.h>
#include <wtf/NeverDestroyed.h>
#include <wtf/SIMDHelpers.h>
#include <wtf/SIMDUTF.h>
#include <wtf/StdLibExtras.h>
#include <wtf/ZippedRange.h>
#include <wtf/dtoa.h>
#include <wtf/text/AtomString.h>
#include <wtf/text/CString.h>
#include <wtf/text/ExternalStringImpl.h>
#include <wtf/text/ParsingUtilities.h>
#include <wtf/text/StringBuffer.h>
#include <wtf/text/StringView.h>
#include <wtf/text/SymbolImpl.h>
#include <wtf/text/SymbolRegistry.h>
#include <wtf/unicode/CharacterNames.h>
#include <wtf/unicode/UTF8Conversion.h>


#if STRING_STATS
#include <unistd.h>
#include <wtf/DataLog.h>
#endif

namespace WTF {

using namespace Unicode;

#if HAVE(36BIT_ADDRESS)
#define STRING_IMPL_SIZE(n) roundUpToMultipleOfImpl(16, n)
#else
#define STRING_IMPL_SIZE(n) n
#endif

static_assert(sizeof(StringImpl) == STRING_IMPL_SIZE(2 * sizeof(int) + 2 * sizeof(void*)), "StringImpl should stay small");

#if STRING_STATS
StringStats StringImpl::m_stringStats;

Atomic<unsigned> StringStats::s_stringRemovesTillPrintStats(s_printStringStatsFrequency);

void StringStats::removeString(StringImpl& string)
{
    unsigned length = string.length();
    bool isSubString = string.isSubString();

    m_totalNumberStrings.exchangeSub<MemoryOrder::Relaxed>(1);

    if (string.is8Bit()) {
        m_number8BitStrings.exchangeSub<MemoryOrder::Relaxed>(1);
        if (!isSubString)
            m_total8BitData.exchangeSub<MemoryOrder::Relaxed>(length);
    } else {
        m_number16BitStrings.exchangeSub<MemoryOrder::Relaxed>(1);
        if (!isSubString)
            m_total16BitData.exchangeSub<MemoryOrder::Relaxed>(length);
    }

    if (s_stringRemovesTillPrintStats.exchangeSub<MemoryOrder::Relaxed>(1) == 1) {
        s_stringRemovesTillPrintStats.storeRelaxed(s_printStringStatsFrequency);
        printStats();
    }
}

void StringStats::printStats()
{
    SAFE_DATALOGF("String stats for process id %d:\n", getCurrentProcessID());

    unsigned long long total8BitData = m_total8BitData.loadRelaxed();
    unsigned long long total16BitData = m_total16BitData.loadRelaxed();
    unsigned totalNumberStrings = m_totalNumberStrings.loadRelaxed();
    unsigned number8BitStrings = m_number8BitStrings.loadRelaxed();
    unsigned number16BitStrings = m_number16BitStrings.loadRelaxed();

    unsigned long long totalNumberCharacters = total8BitData + total16BitData;
    double percent8Bit = totalNumberStrings ? ((double)number8BitStrings * 100) / (double)totalNumberStrings : 0.0;
    double average8bitLength = number8BitStrings ? (double)total8BitData / (double)number8BitStrings : 0.0;
    SAFE_DATALOGF("%8u (%5.2f%%) 8 bit        %12llu chars  %12llu bytes  avg length %6.1f\n", number8BitStrings, percent8Bit, total8BitData, total8BitData, average8bitLength);

    double percent16Bit = totalNumberStrings ? ((double)number16BitStrings * 100) / (double)totalNumberStrings : 0.0;
    double average16bitLength = number16BitStrings ? (double)total16BitData / (double)number16BitStrings : 0.0;
    SAFE_DATALOGF("%8u (%5.2f%%) 16 bit       %12llu chars  %12llu bytes  avg length %6.1f\n", number16BitStrings, percent16Bit, total16BitData, total16BitData * 2, average16bitLength);

    double averageLength = totalNumberStrings ? (double)totalNumberCharacters / (double)totalNumberStrings : 0.0;
    unsigned long long totalDataBytes = total8BitData + total16BitData * 2;
    SAFE_DATALOGF("%8u Total                 %12llu chars  %12llu bytes  avg length %6.1f\n", totalNumberStrings, totalNumberCharacters, totalDataBytes, averageLength);
    unsigned long long totalSavedBytes = total8BitData;
    double percentSavings = totalSavedBytes ? ((double)totalSavedBytes * 100) / (double)(totalDataBytes + totalSavedBytes) : 0.0;
    SAFE_DATALOGF("         Total savings %12llu bytes (%5.2f%%)\n", totalSavedBytes, percentSavings);

    SAFE_DATALOGF("%8u StringImpl::ref calls\n", m_refCalls.loadRelaxed());
    SAFE_DATALOGF("%8u StringImpl::deref calls\n", m_derefCalls.loadRelaxed());
}
#endif

#if !BUSE(HARDENED_MALLOC)
DEFINE_COMPACT_ALLOCATOR_WITH_HEAP_IDENTIFIER(StringImpl);
#endif

StringImpl::StaticStringImpl StringImpl::s_emptyAtomString("", StringImpl::StringAtom);

StringImpl::~StringImpl()
{
    // Pairs with the release decrement in deref(). Technically this isn't needed
    // (provided BufferExternal's free doesn't know anything about the string) but
    // it appeases TSAN and it's free so do it anyway.
    auto currentState = state<MemoryOrder::Acquire>();
    ASSERT_WITH_SECURITY_IMPLICATION(!currentState.isStatic());

    StringView::invalidate(*this);

    STRING_STATS_REMOVE_STRING(*this);

    if (currentState.isAtom()) {
        ASSERT(!currentState.isSymbol());
        if (length())
            AtomStringImpl::remove(uncheckedDowncast<AtomStringImpl>(this));
    } else if (currentState.isSymbol()) {
        auto& symbol = uncheckedDowncast<SymbolImpl>(*this);
        if (symbol.isRegistered())
            SymbolRegistry::remove(uncheckedDowncast<RegisteredSymbolImpl>(*this));
    }

    switch (currentState.bufferOwnership()) {
    case BufferInternal:
        break;
    case BufferOwned:
        // We use m_data8, but since it is a union with m_data16 this works either way.
        ASSERT(m_data8);
        StringImplMalloc::free(const_cast<Latin1Character*>(m_data8));
        break;
    case BufferExternal: {
        auto* external = uncheckedDowncast<ExternalStringImpl>(this);
        external->freeExternalBuffer(const_cast<Latin1Character*>(m_data8), sizeInBytes());
        external->m_free.~ExternalStringImplFreeFunction();
        break;
    }
    case BufferSubstring:
        ASSERT(substringBuffer());
        substringBuffer()->deref();
        break;
    }
}

NEVER_INLINE void StringImpl::destroy(StringImpl* stringImpl)
{
    stringImpl->~StringImpl();
    StringImplHeaderMalloc::free(stringImpl);
}

#if USE(BUN_JSC_ADDITIONS)
// Atoms and registered symbols are the process's. Threads that run the same program use the same ones as property names,
// and each copy of a name writes its count: eight threads in Object.entries() spend their time moving that cache line.
// So a name whose count threads keep meeting at becomes immortal. It is not counted from then on, and it is never freed.
//
// That is for short names, and up to a number of bytes for the process. Any other stays counted, which is slower and as
// correct.
static constexpr unsigned maxLengthOfImmortalName = 64;
static constinit std::atomic<int> bytesLeftForImmortalNames { 4 * 1024 * 1024 };

// A thread looks at one in so many of its meetings: a prime, so that a loop over a few names comes to each of them.
static constexpr uint8_t contentionSamplingPeriod = 13;
// Zero on a thread without a VM. The collector and the compilers drop names too, but not over and over.
static constinit thread_local uint8_t contentionsUntilSample { 0 };
constinit std::atomic<size_t> StringImpl::s_numberOfThreadsThatCreatedVM { 0 };

void StringImpl::didCreateVMOnThisThread()
{
    if (contentionsUntilSample)
        return;
    contentionsUntilSample = contentionSamplingPeriod;
    s_numberOfThreadsThatCreatedVM.fetch_add(1, std::memory_order_relaxed);
}

NEVER_INLINE void StringImpl::didContendForRefCount()
{
    if (!contentionsUntilSample || --contentionsUntilSample)
        return;
    contentionsUntilSample = contentionSamplingPeriod;
    if (!haveSeveralThreadsCreatedVM() || bytesLeftForImmortalNames.load(std::memory_order_relaxed) <= 0)
        return;

    // Any other symbol is of one VM.
    if (isSymbol() && !uncheckedDowncast<SymbolImpl>(*this).isRegistered())
        return;
    // A buffer that a string owns can be much larger than its length.
    SUPPRESS_UNCOUNTED_LOCAL const StringImpl* holder = bufferOwnership() == BufferSubstring ? substringBuffer() : this;
    if (holder->bufferOwnership() != BufferInternal || holder->length() > maxLengthOfImmortalName)
        return;

    // Threads also meet by chance, at a key of the data that they were all given. The first sample is only noted.
    static constinit std::array<std::atomic<unsigned>, 4096> sampledNames { };
    unsigned sample = PtrHash<StringImpl*>::hash(this);
    if (sampledNames[sample % sampledNames.size()].exchange(sample, std::memory_order_relaxed) != sample)
        return;

    // The flag is in the word of the count, and with it the count is neither one nor zero. So a ref(), tryRef() or deref()
    // that has not seen it yet may still write the count, but cannot take the string for dead.
    if (State::fromBits(m_state.exchangeOr<MemoryOrder::Relaxed>(State { s_refCountFlagIsStaticString, 0 }.bits())).isStatic())
        return;
    size_t size = (holder != this ? sizeof(RegisteredSymbolImpl) : 0) + sizeof(StringImpl) + (holder->length() << !holder->is8Bit());
    bytesLeftForImmortalNames.fetch_sub(static_cast<int>(size), std::memory_order_relaxed);

#if ASAN_ENABLED
    // LeakSanitizer cannot read the packed pointers of the tables.
    static Lock lock;
    static NeverDestroyed<Vector<StringImpl*>> names;
    Locker locker { lock };
    names->append(this);
#endif
}

// deref() comes here with the caller's reference still counted. Either it loaded a count of one, or another thread wrote
// the state behind its load. The one load below decides, because the count and the kind of the string are in the same word.
//
// A thread gets a reference from a thread that holds one, or from a table. The atom table and the symbol registry
// hold their strings without a reference, and tryRef() takes one for whoever looks up the text, unless the count is
// zero. So the count of an atom or a symbol goes down atomically: only that tells a thread in tryRef() whether it
// got the string or the string is dying.
//
// A string that is neither an atom nor a symbol is in no table, and only a thread that holds a reference can put it
// into one: the kind is set under the lock of the table. With one reference, nobody but the caller can reach such a
// string any more, so it is destroyed with its count still at one, and its last deref() has no atomic subtract.
NEVER_INLINE void StringImpl::derefSlowCase(StringImpl* stringImpl)
{
    auto currentState = stringImpl->state<MemoryOrder::Relaxed>();
    ASSERT(currentState.refCountValue());
    bool isAtomOrSymbol = currentState.hashAndFlags & s_hashMaskStringKind;
    if (!currentState.hasOneRef() || isAtomOrSymbol) {
        if (!currentState.hasOneRef() && isAtomOrSymbol) [[unlikely]]
            stringImpl->didContendForRefCount();
        auto oldState = State::fromBits(stringImpl->m_state.exchangeSub<MemoryOrder::Release>(s_refCountIncrementBits));
        if (!oldState.hasOneRef())
            return;
    }

    destroy(stringImpl);
}
#endif

Ref<StringImpl> StringImpl::createWithoutCopyingNonEmpty(std::span<const char16_t> characters)
{
    ASSERT(!characters.empty());
    return adoptRef(*new StringImpl(characters, ConstructWithoutCopying));
}

Ref<StringImpl> StringImpl::createWithoutCopyingNonEmpty(std::span<const Latin1Character> characters)
{
    ASSERT(!characters.empty());
    return adoptRef(*new StringImpl(characters, ConstructWithoutCopying));
}

template<typename CharacterType> inline Ref<StringImpl> StringImpl::createUninitializedInternal(size_t length, std::span<CharacterType>& data)
{
    if (!length) {
        data = { };
        return *empty();
    }

    return createUninitializedInternalNonEmpty(length, data);
}

Ref<StringImpl> StringImpl::createUninitialized(size_t length, std::span<Latin1Character>& data)
{
    return createUninitializedInternal(length, data);
}

Ref<StringImpl> StringImpl::createUninitialized(size_t length, std::span<char16_t>& data)
{
    return createUninitializedInternal(length, data);
}

template<typename CharacterType> inline std::expected<Ref<StringImpl>, UTF8ConversionError> StringImpl::reallocateInternal(Ref<StringImpl>&& originalStringMoveIn, unsigned length, CharacterType*& data)
{
    Ref originalString = WTF::move(originalStringMoveIn);
    auto originalState = originalString->state<MemoryOrder::Acquire>();
    RELEASE_ASSERT(originalState.hasOneRef());
    // Even with a single reference, an atom is not exclusively owned: any thread can get a new reference to it through
    // the atom string table, so it must not be reallocated in place.
    RELEASE_ASSERT(!originalState.isAtom());
    RELEASE_ASSERT(originalState.bufferOwnership() == BufferInternal);

    if (!length) {
        data = nullptr;
        return Ref<StringImpl>(*empty());
    }

    // Same as createUninitialized() except here we use fastRealloc.
    if (!isValidLength<CharacterType>(length))
        return makeUnexpected(UTF8ConversionError::OutOfMemory);

    originalString->~StringImpl();
    SUPPRESS_UNCOUNTED_LOCAL auto* rawPointer = &originalString.leakRef();
    SUPPRESS_UNCOUNTED_LOCAL auto* string = static_cast<StringImpl*>(StringImplHeaderMalloc::tryRealloc(rawPointer, allocationSize<CharacterType>(length)));
    if (!string) {
        StringImplHeaderMalloc::free(rawPointer);
        return makeUnexpected(UTF8ConversionError::OutOfMemory);
    }

    data = string->tailPointer<CharacterType>();
    return constructInternal<CharacterType>(*string, length);
}

Ref<StringImpl> StringImpl::reallocate(Ref<StringImpl>&& originalString, unsigned length, Latin1Character*& data)
{
    auto expectedStringImpl = tryReallocate(WTF::move(originalString), length, data);
    RELEASE_ASSERT(expectedStringImpl);
    return WTF::move(expectedStringImpl.value());
}

Ref<StringImpl> StringImpl::reallocate(Ref<StringImpl>&& originalString, unsigned length, char16_t*& data)
{
    auto expectedStringImpl = tryReallocate(WTF::move(originalString), length, data);
    RELEASE_ASSERT(expectedStringImpl);
    return WTF::move(expectedStringImpl.value());
}

std::expected<Ref<StringImpl>, UTF8ConversionError> StringImpl::tryReallocate(Ref<StringImpl>&& originalString, unsigned length, Latin1Character*& data)
{
    ASSERT_WITH_SECURITY_IMPLICATION(originalString->is8Bit());
    return reallocateInternal(WTF::move(originalString), length, data);
}

std::expected<Ref<StringImpl>, UTF8ConversionError> StringImpl::tryReallocate(Ref<StringImpl>&& originalString, unsigned length, char16_t*& data)
{
    ASSERT_WITH_SECURITY_IMPLICATION(!originalString->is8Bit());
    return reallocateInternal(WTF::move(originalString), length, data);
}

template<typename CharacterType> inline Ref<StringImpl> StringImpl::createInternal(std::span<const CharacterType> characters)
{
    if (characters.empty())
        return *empty();
    std::span<CharacterType> data;
    auto string = createUninitializedInternalNonEmpty(characters.size(), data);
    copyCharacters(data, characters);
    return string;
}

Ref<StringImpl> StringImpl::create(std::span<const char16_t> characters)
{
    return createInternal(characters);
}

Ref<StringImpl> StringImpl::create(std::span<const Latin1Character> characters)
{
    return createInternal(characters);
}

// convert_utf8_to_utf16_with_errors() stops at the first invalid sequence. Then convert everything again, one code
// point at a time, so that the length always comes from the conversion that wrote the buffer (see the TOCTOU issue
// described below). simdutf's convert_utf8_to_utf16_with_replacement() has that issue, and is slower when there are
// invalid sequences.
static size_t convertToUTF16ReplacingInvalidSequences(std::span<const char8_t> codeUnits, std::span<char16_t> buffer)
{
    auto result = simdutf::convert_utf8_to_utf16_with_errors(codeUnits, buffer);
    if (result.error == simdutf::error_code::SUCCESS)
        return result.count;
    return Unicode::convertReplacingInvalidSequences(codeUnits, buffer).buffer.size();
}

template<ConversionMode mode> static RefPtr<StringImpl> createFromUTF8(std::span<const char8_t> codeUnits)
{
    RELEASE_ASSERT(StringImpl::isValidLength<char8_t>(codeUnits.size()));

    if (!codeUnits.data())
        return nullptr;
    if (codeUnits.empty())
        return StringImpl::empty();

    if (charactersAreAllASCII(codeUnits))
        return StringImpl::create(byteCast<Latin1Character>(codeUnits));

    auto inputLength = codeUnits.size();

    // We are observing some clients changing the string content while converting!
    // This makes it impossible to use utf16_length_from_utf8 & convert_valid_utf8_to_utf16le
    // because of TOCTOU issue. For now, we use pre-allocated Vector (with maximally possible length)
    // and use convert_utf8_to_utf16 instead.
    Vector<char16_t, 1024> buffer(inputLength);
    size_t written;
    if constexpr (mode == ConversionMode::Strict) {
        written = simdutf::convert_utf8_to_utf16(codeUnits, buffer.mutableSpan());
        if (!written)
            return nullptr;
    } else
        written = convertToUTF16ReplacingInvalidSequences(codeUnits, buffer.mutableSpan());
    RELEASE_ASSERT_WITH_SECURITY_IMPLICATION(written <= inputLength);
    return StringImpl::create(buffer.span().first(written));
}

RefPtr<StringImpl> StringImpl::create(std::span<const char8_t> codeUnits)
{
    return createFromUTF8<ConversionMode::Strict>(codeUnits);
}

RefPtr<StringImpl> StringImpl::createReplacingInvalidSequences(std::span<const char8_t> codeUnits)
{
    return createFromUTF8<ConversionMode::Lenient>(codeUnits);
}

RefPtr<StringImpl> StringImpl::fromUTF8ReplacingInvalidSequences(std::span<const char8_t> string)
{
    return createReplacingInvalidSequences(string);
}

RefPtr<StringImpl> StringImpl::fromUTF8WithLatin1Fallback(std::span<const char8_t> string)
{
    if (RefPtr utf8 = create(string))
        return utf8;
    // Do this assertion before chopping the size_t down to unsigned.
    RELEASE_ASSERT(string.size() <= MaxLength);
    auto latin1 = byteCast<Latin1Character>(string);
    if (!latin1.data())
        return nullptr;
    return create(latin1);
}

RefPtr<StringImpl> StringImpl::fromCodePoint(char32_t codePoint)
{
    std::array<char16_t, 2> buffer;
    uint8_t length = 0;
    UBool error = false;
    U16_APPEND(buffer, length, 2, codePoint, error);
    if (error)
        return nullptr;
    return create(std::span { buffer }.first(length));
}

RefPtr<StringImpl> StringImpl::make8Bit(std::span<const char16_t> source)
{
    std::span<Latin1Character> destination;
    auto result = createUninitialized(source.size(), destination);
    copyCharacters(destination, source);
    return result;
}

RefPtr<StringImpl> StringImpl::numberToStringFixedPrecision(float number, unsigned precision, TrailingZerosPolicy trailingZerosTruncatingPolicy)
{
    NumberToStringBuffer buffer;
    return create(numberToFixedPrecisionString(number, precision, buffer, trailingZerosTruncatingPolicy == TrailingZerosPolicy::Truncate));
}

RefPtr<StringImpl> StringImpl::numberToStringFixedPrecision(double number, unsigned precision, TrailingZerosPolicy trailingZerosTruncatingPolicy)
{
    NumberToStringBuffer buffer;
    return create(numberToFixedPrecisionString(number, precision, buffer, trailingZerosTruncatingPolicy == TrailingZerosPolicy::Truncate));
}

RefPtr<StringImpl> StringImpl::numberToStringFixedWidth(double number, unsigned decimalPlaces)
{
    NumberToStringBuffer buffer;
    return create(numberToFixedWidthString(number, decimalPlaces, buffer));
}

Ref<StringImpl> StringImpl::createStaticStringImpl(std::span<const Latin1Character> characters)
{
    if (characters.empty())
        return *empty();
    Ref<StringImpl> result = createInternal(characters);
    result->makeStatic();
    return result;
}

Ref<StringImpl> StringImpl::createStaticStringImpl(std::span<const char16_t> characters)
{
    if (characters.empty())
        return *empty();
    Ref<StringImpl> result = create8BitIfPossible(characters);
    result->makeStatic();
    return result;
}

Ref<StringImpl> StringImpl::create8BitIfPossible(std::span<const char16_t> characters)
{
    if (characters.empty())
        return *empty();

    if (charactersAreAllLatin1(characters)) {
        std::span<Latin1Character> data;
        Ref string = createUninitializedInternalNonEmpty(characters.size(), data);
        copyElements(data, characters);
        return string;
    }

    return create(characters);
}

Ref<StringImpl> StringImpl::create8BitUnconditionally(std::span<const char16_t> characters)
{
    if (characters.empty())
        return *empty();

    std::span<Latin1Character> data;
    auto string = createUninitializedInternalNonEmpty(characters.size(), data);
    copyElements(data, characters);
    return string;
}

Ref<StringImpl> StringImpl::substring(unsigned start, unsigned length)
{
    if (start >= m_length)
        return *empty();
    unsigned maxLength = m_length - start;
    if (length >= maxLength) {
        if (!start)
            return *this;
        length = maxLength;
    }
    if (is8Bit())
        return create(span8().subspan(start, length));

    return create(span16().subspan(start, length));
}

NODELETE char32_t StringImpl::codePointAt(unsigned i)
{
    if (is8Bit())
        return span8()[i];
    auto span = span16();
    if (U16_IS_SINGLE(span[i]))
        return span[i];
    if (i + 1 < m_length && U16_IS_LEAD(span[i]) && U16_IS_TRAIL(span[i + 1]))
        return U16_GET_SUPPLEMENTARY(span[i], span[i + 1]);
    return span[i];
}

RefPtr<StringImpl> StringImpl::convertToLowercaseWithoutLocale()
{
    // Note: At one time this was a hot function in the Dromaeo benchmark, specifically the
    // no-op code path that may return ourself if we find no upper case letters and no invalid
    // ASCII letters.

    // First scan the string for uppercase and non-ASCII characters:
    if (is8Bit()) {
        auto span = span8();
        for (unsigned i = 0; i < span.size(); ++i) {
            Latin1Character character = span[i];
            if (!isASCII(character) || isASCIIUpper(character)) [[unlikely]]
                return convertToLowercaseWithoutLocaleStartingAtFailingIndex8Bit(i);
        }

        return this;
    }

    return convertToLowercaseWithoutLocaleStartingAtFailingIndex16Bit(0);
}

// A subset of the characters with Changes_When_Lowercased=No in the Unicode Character Database
// (DerivedCoreProperties.txt). It does not have to be complete: other characters are handled by ICU.
static constexpr std::array<std::pair<char16_t, char16_t>, 5> caselessRanges { {
    { 0x2000, 0x206F }, // General Punctuation
    { 0x3000, 0xA4CF }, // CJK Symbols and Punctuation to Yi Radicals
    { 0xAC00, 0xD7A3 }, // Hangul Syllables
    { 0xE000, 0xFAFF }, // Private Use Area and CJK Compatibility Ideographs
    { 0xFF01, 0xFF20 }, // Fullwidth ASCII punctuation and digits
} };

static bool containsOnlyASCIIOrCaseless(std::span<const char16_t> span)
{
    auto vectorMatch = [](auto input) ALWAYS_INLINE_LAMBDA {
        auto matched = SIMD::lessThanOrEqual(input, SIMD::splat<uint16_t>(0x7F));
        for (auto [first, last] : caselessRanges)
            matched = SIMD::bitOr(matched, SIMD::lessThanOrEqual(SIMD::sub(input, SIMD::splat<uint16_t>(first)), SIMD::splat<uint16_t>(last - first)));
        return SIMD::findFirstNonZeroIndex(SIMD::bitNot(matched));
    };
    auto scalarMatch = [](char16_t character) ALWAYS_INLINE_LAMBDA {
        return !isASCII(character) && std::ranges::none_of(caselessRanges, [&](auto range) {
            return isInRange(character, range.first, range.second);
        });
    };
    return SIMD::find(span, vectorMatch, scalarMatch) == std::to_address(span.end());
}

RefPtr<StringImpl> StringImpl::convertToLowercaseWithoutLocaleStartingAtFailingIndex16Bit(unsigned failingIndex)
{
    ASSERT(!is8Bit());
    auto span = span16();
#if ASSERT_ENABLED
    for (unsigned i = 0; i < failingIndex; ++i) {
        ASSERT(isASCII(span[i]));
        ASSERT(!isASCIIUpper(span[i]));
    }
#endif

    // Characters before the failing index are already known to be ASCII with no uppercase among
    // them, so only the rest can decide which of the paths below applies.
    bool noUpper = true;
    unsigned ored = 0;

    for (unsigned i = failingIndex; i < span.size(); ++i) {
        char16_t character = span[i];
        if (isASCIIUpper(character)) [[unlikely]]
            noUpper = false;
        ored |= character;
    }
    bool needsICU = (ored & ~0x7F) && (ored < caselessRanges.front().first || !containsOnlyASCIIOrCaseless(span.subspan(failingIndex)));
    if (noUpper && !needsICU)
        return this;

    if (!needsICU) {
        std::span<char16_t> data16;
        auto newImpl = tryCreateUninitialized(m_length, data16);
        if (!newImpl)
            return nullptr;
        copyCharacters(data16, span.first(failingIndex));
        for (unsigned i = failingIndex; i < span.size(); ++i)
            data16[i] = toASCIILower(span[i]);
        return newImpl;
    }

    int32_t length = m_length;

    // Do a slower implementation for cases that include non-ASCII characters.
    std::span<char16_t> data16;
    auto newImpl = tryCreateUninitialized(m_length, data16);
    if (!newImpl)
        return nullptr;

    UErrorCode status = U_ZERO_ERROR;
    int32_t realLength = u_strToLower(data16.data(), length, m_data16, m_length, "", &status);
    if (U_SUCCESS(status) && realLength == length)
        return newImpl;
    if (U_FAILURE(status) && status != U_BUFFER_OVERFLOW_ERROR)
        return nullptr;

    newImpl = tryCreateUninitialized(realLength, data16);
    if (!newImpl)
        return nullptr;
    status = U_ZERO_ERROR;
    u_strToLower(data16.data(), realLength, m_data16, m_length, "", &status);
    if (U_FAILURE(status))
        return nullptr;
    return newImpl;
}

RefPtr<StringImpl> StringImpl::convertToLowercaseWithoutLocaleStartingAtFailingIndex8Bit(unsigned failingIndex)
{
    ASSERT(is8Bit());
    std::span<Latin1Character> data8;
    auto newImpl = tryCreateUninitialized(m_length, data8);
    if (!newImpl)
        return nullptr;

    auto span = span8();
    copyCharacters(data8, span.first(failingIndex));
#if ASSERT_ENABLED
    for (unsigned i = 0; i < failingIndex; ++i) {
        ASSERT(isASCII(span[i]));
        ASSERT(!isASCIIUpper(span[i]));
    }
#endif

    for (unsigned i = failingIndex; i < span.size(); ++i) {
        Latin1Character character = span[i];
        if (isASCII(character))
            data8[i] = toASCIILower(character);
        else {
            ASSERT(isLatin1(u_tolower(character)));
            data8[i] = static_cast<Latin1Character>(u_tolower(character));
        }
    }

    return newImpl;
}

RefPtr<StringImpl> StringImpl::convertToUppercaseWithoutLocale()
{
    // This function could be optimized for no-op cases the way
    // convertToLowercaseWithoutLocale() is, but in empirical testing,
    // few actual calls to upper() are no-ops, so it wouldn't be worth
    // the extra time for pre-scanning.

    if (m_length > MaxLength)
        CRASH();

    // First scan the string for uppercase and non-ASCII characters:
    if (is8Bit()) {
        auto span = span8();
        for (unsigned i = 0; i < span.size(); ++i) {
            Latin1Character character = span[i];
            if (!isASCII(character) || isASCIILower(character)) [[unlikely]]
                return convertToUppercaseWithoutLocaleStartingAtFailingIndex8Bit(i);
        }
        return this;
    }
    return convertToUppercaseWithoutLocaleUpconvert();
}

RefPtr<StringImpl> StringImpl::convertToUppercaseWithoutLocaleStartingAtFailingIndex8Bit(unsigned failingIndex)
{
    ASSERT(is8Bit());
    std::span<Latin1Character> destination;
    auto newImpl = tryCreateUninitialized(m_length, destination);
    if (!newImpl)
        return nullptr;

    auto span = span8();
    copyCharacters(destination, span.first(failingIndex));
#if ASSERT_ENABLED
    for (unsigned i = 0; i < failingIndex; ++i) {
        ASSERT(isASCII(span[i]));
        ASSERT(!isASCIILower(span[i]));
    }
#endif

    // Do a faster loop for the case where all the characters are ASCII.
    unsigned ored = 0;
    for (unsigned i = failingIndex; i < span.size(); ++i) {
        Latin1Character character = span[i];
        ored |= character;
        destination[i] = toASCIIUpper(character);
    }
    if (!(ored & ~0x7F))
        return newImpl;

    // Do a slower implementation for cases that include non-ASCII Latin-1 characters.
    int numberSharpSCharacters = 0;

    // There are two special cases.
    //  1. Some Latin-1 characters when converted to upper case are 16 bit characters.
    //  2. Lower case sharp-S converts to "SS" (two characters)
    for (unsigned i = 0; i < span.size(); ++i) {
        Latin1Character character = span[i];
        if (character == smallLetterSharpS) [[unlikely]]
            ++numberSharpSCharacters;
        ASSERT(u_toupper(character) <= 0xFFFF);
        char16_t upper = u_toupper(character);
        if (!isLatin1(upper)) [[unlikely]] {
            // Since this upper-cased character does not fit in an 8-bit string, we need to take the 16-bit path.
            return convertToUppercaseWithoutLocaleUpconvert();
        }
        destination[i] = static_cast<Latin1Character>(upper);
    }

    if (!numberSharpSCharacters)
        return newImpl;

    // We have numberSSCharacters sharp-s characters, but none of the other special characters.
    newImpl = tryCreateUninitialized(static_cast<size_t>(m_length) + numberSharpSCharacters, destination);
    if (!newImpl)
        return nullptr;

    size_t destinationIndex = 0;
    for (unsigned i = 0; i < span.size(); ++i) {
        Latin1Character character = span[i];
        if (character == smallLetterSharpS) {
            destination[destinationIndex++] = 'S';
            destination[destinationIndex++] = 'S';
        } else {
            ASSERT(isLatin1(u_toupper(character)));
            destination[destinationIndex++] = static_cast<Latin1Character>(u_toupper(character));
        }
    }

    return newImpl;
}

RefPtr<StringImpl> StringImpl::convertToUppercaseWithoutLocaleUpconvert()
{
    if (!is8Bit())
        return convertToUppercaseWithoutLocale16Bit(span16(), 0);

    std::span<char16_t> upconvertedCharacters;
    auto upconverted = tryCreateUninitialized(m_length, upconvertedCharacters);
    if (!upconverted)
        return nullptr;
    copyCharacters(upconvertedCharacters, span8());
    return convertToUppercaseWithoutLocale16Bit(upconvertedCharacters, 0);
}

RefPtr<StringImpl> StringImpl::convertToUppercaseWithoutLocaleStartingAtFailingIndex16Bit(unsigned failingIndex)
{
    ASSERT(!is8Bit());
    auto span = span16();
#if ASSERT_ENABLED
    for (unsigned i = 0; i < failingIndex; ++i) {
        ASSERT(isASCII(span[i]));
        ASSERT(!isASCIILower(span[i]));
    }
#endif
    return convertToUppercaseWithoutLocale16Bit(span, failingIndex);
}

RefPtr<StringImpl> StringImpl::convertToUppercaseWithoutLocale16Bit(std::span<const char16_t> source16, unsigned failingIndex)
{
    ASSERT(source16.size() == m_length);

    std::span<char16_t> data16;
    auto newImpl = tryCreateUninitialized(source16.size(), data16);
    if (!newImpl)
        return nullptr;

    // Characters before the failing index are already known to be ASCII that upper-casing leaves
    // alone, so they can be copied across without being tested or converted.
    copyCharacters(data16, source16.first(failingIndex));

    // Do a faster loop for the case where all the characters are ASCII.
    unsigned ored = 0;
    for (unsigned i = failingIndex; i < source16.size(); ++i) {
        char16_t character = source16[i];
        ored |= character;
        data16[i] = toASCIIUpper(character);
    }
    if (!(ored & ~0x7F))
        return newImpl;

    // Do a slower implementation for cases that include non-ASCII characters.
    UErrorCode status = U_ZERO_ERROR;
    int32_t realLength = u_strToUpper(data16.data(), m_length, source16.data(), source16.size(), "", &status);
    if (U_SUCCESS(status) && realLength == static_cast<int32_t>(m_length))
        return newImpl;
    if (U_FAILURE(status) && status != U_BUFFER_OVERFLOW_ERROR)
        return nullptr;
    newImpl = tryCreateUninitialized(realLength, data16);
    if (!newImpl)
        return nullptr;
    status = U_ZERO_ERROR;
    u_strToUpper(data16.data(), data16.size(), source16.data(), source16.size(), "", &status);
    if (U_FAILURE(status))
        return nullptr;
    return newImpl;
}

NODELETE static inline bool needsTurkishCasingRules(const AtomString& locale)
{
    // Either "tr" or "az" locale, with ASCII case insensitive comparison and allowing for an ignored subtag.
    char16_t first = locale[0];
    char16_t second = locale[1];
    return ((isASCIIAlphaCaselessEqual(first, 't') && isASCIIAlphaCaselessEqual(second, 'r'))
        || (isASCIIAlphaCaselessEqual(first, 'a') && isASCIIAlphaCaselessEqual(second, 'z')))
        && (locale.length() == 2 || locale[2] == '-');
}

NODELETE static inline bool needsGreekUppercasingRules(const AtomString& locale)
{
    // The "el" locale, with ASCII case insensitive comparison and allowing for an ignored subtag.
    return isASCIIAlphaCaselessEqual(locale[0], 'e') && isASCIIAlphaCaselessEqual(locale[1], 'l')
        && (locale.length() == 2 || locale[2] == '-');
}

NODELETE static inline bool needsLithuanianCasingRules(const AtomString& locale)
{
    // The "lt" locale, with ASCII case insensitive comparison and allowing for an ignored subtag.
    return isASCIIAlphaCaselessEqual(locale[0], 'l') && isASCIIAlphaCaselessEqual(locale[1], 't')
        && (locale.length() == 2 || locale[2] == '-');
}

Ref<StringImpl> StringImpl::convertToLowercaseWithLocale(const AtomString& localeIdentifier)
{
    // Use the more-optimized code path most of the time.
    const char* locale;
    if (needsTurkishCasingRules(localeIdentifier)) {
        // Passing in the hardcoded locale "tr" is more efficient than
        // allocating memory just to turn localeIdentifier into a C string, and we assume
        // there is no difference between the lowercasing for "tr" and "az" locales.
        // FIXME: Could optimize further by looking for the three sequences that have locale-specific lowercasing.
        locale = "tr";
    } else if (needsLithuanianCasingRules(localeIdentifier))
        locale = "lt";
    else {
        RefPtr result = convertToLowercaseWithoutLocale();
        RELEASE_ASSERT(result);
        return result.releaseNonNull();
    }

    // FIXME: Could share more code with convertToLowercaseWithoutLocale.

    if (m_length > MaxLength)
        CRASH();

    auto upconvertedCharacters = StringView(*this).upconvertedCharacters();
    auto source16 = upconvertedCharacters.span();
    std::span<char16_t> data16;
    auto newString = createUninitialized(source16.size(), data16);
    UErrorCode status = U_ZERO_ERROR;
    size_t realLength = u_strToLower(data16.data(), data16.size(), source16.data(), source16.size(), locale, &status);
    if (U_SUCCESS(status) && realLength == source16.size())
        return newString;
    newString = createUninitialized(realLength, data16);
    status = U_ZERO_ERROR;
    u_strToLower(data16.data(), data16.size(), source16.data(), source16.size(), locale, &status);
    if (U_FAILURE(status))
        return *this;
    return newString;
}

Ref<StringImpl> StringImpl::convertToUppercaseWithLocale(const AtomString& localeIdentifier)
{
    // Use the more-optimized code path most of the time.
    const char* locale;
    if (needsTurkishCasingRules(localeIdentifier) && find('i') != notFound) {
        // Passing in the hardcoded locale "tr" is more efficient than
        // allocating memory just to turn localeIdentifier into a C string, and we assume
        // there is no difference between the uppercasing for "tr" and "az" locales.
        locale = "tr";
    } else if (needsGreekUppercasingRules(localeIdentifier))
        locale = "el";
    else if (needsLithuanianCasingRules(localeIdentifier))
        locale = "lt";
    else {
        RefPtr result = convertToUppercaseWithoutLocale();
        RELEASE_ASSERT(result);
        return result.releaseNonNull();
    }

    if (m_length > MaxLength)
        CRASH();

    auto upconvertedCharacters = StringView(*this).upconvertedCharacters();
    auto source16 = upconvertedCharacters.span();
    std::span<char16_t> data16;
    auto newString = createUninitialized(source16.size(), data16);
    UErrorCode status = U_ZERO_ERROR;
    size_t realLength = u_strToUpper(data16.data(), data16.size(), source16.data(), source16.size(), locale, &status);
    if (U_SUCCESS(status) && realLength == source16.size())
        return newString;
    newString = createUninitialized(realLength, data16);
    status = U_ZERO_ERROR;
    u_strToUpper(data16.data(), data16.size(), source16.data(), source16.size(), locale, &status);
    if (U_FAILURE(status))
        return *this;
    return newString;
}

Ref<StringImpl> StringImpl::foldCase()
{
    if (is8Bit()) {
        unsigned failingIndex;
        auto span = span8();
        for (unsigned i = 0; i < span.size(); ++i) {
            auto character = span[i];
            if (!isASCII(character) || isASCIIUpper(character)) [[unlikely]] {
                failingIndex = i;
                goto SlowPath;
            }
        }
        // String was all ASCII and no uppercase, so just return as-is.
        return *this;

SlowPath:
        bool need16BitCharacters = false;
        for (unsigned i = failingIndex; i < span.size(); ++i) {
            auto character = span[i];
            if (character == 0xB5 || character == 0xDF) {
                need16BitCharacters = true;
                break;
            }
        }

        if (!need16BitCharacters) {
            std::span<Latin1Character> data8;
            auto folded = createUninitializedInternalNonEmpty(m_length, data8);
            copyCharacters(data8, span.first(failingIndex));
            for (unsigned i = failingIndex; i < span.size(); ++i) {
                auto character = span[i];
                if (isASCII(character))
                    data8[i] = toASCIILower(character);
                else {
                    ASSERT(isLatin1(u_foldCase(character, U_FOLD_CASE_DEFAULT)));
                    data8[i] = static_cast<Latin1Character>(u_foldCase(character, U_FOLD_CASE_DEFAULT));
                }
            }
            return folded;
        }
    } else {
        // FIXME: Unclear why we use goto in the 8-bit case, and a different approach in the 16-bit case.
        bool noUpper = true;
        unsigned ored = 0;
        auto span = span16();
        for (unsigned i = 0; i < span.size(); ++i) {
            char16_t character = span[i];
            if (isASCIIUpper(character)) [[unlikely]]
                noUpper = false;
            ored |= character;
        }
        if (!(ored & ~0x7F)) {
            if (noUpper) {
                // String was all ASCII and no uppercase, so just return as-is.
                return *this;
            }
            std::span<char16_t> data16;
            auto folded = createUninitializedInternalNonEmpty(m_length, data16);
            for (unsigned i = 0; i < span.size(); ++i)
                data16[i] = toASCIILower(span[i]);
            return folded;
        }
    }

    if (m_length > MaxLength)
        CRASH();

    auto upconvertedCharacters = StringView(*this).upconvertedCharacters();
    auto source16 = upconvertedCharacters.span();

    std::span<char16_t> data;
    auto folded = createUninitializedInternalNonEmpty(source16.size(), data);
    UErrorCode status = U_ZERO_ERROR;
    size_t realLength = u_strFoldCase(data.data(), source16.size(), source16.data(), source16.size(), U_FOLD_CASE_DEFAULT, &status);
    if (U_SUCCESS(status) && realLength == source16.size())
        return folded;
    ASSERT(realLength > source16.size());
    folded = createUninitializedInternalNonEmpty(realLength, data);
    status = U_ZERO_ERROR;
    u_strFoldCase(data.data(), realLength, source16.data(), source16.size(), U_FOLD_CASE_DEFAULT, &status);
    if (U_FAILURE(status))
        return *this;
    return folded;
}

template<StringImpl::CaseConvertType type, typename CharacterType>
ALWAYS_INLINE Ref<StringImpl> StringImpl::convertASCIICase(StringImpl& impl, std::span<const CharacterType> data)
{
    size_t failingIndex;
    for (size_t i = 0; i < data.size(); ++i) {
        CharacterType character = data[i];
        if constexpr (type == CaseConvertType::Lower) {
            if (isASCIIUpper(character)) [[unlikely]] {
                failingIndex = i;
                goto SlowPath;
            }
        } else {
            if (isASCIILower(character)) [[likely]] {
                failingIndex = i;
                goto SlowPath;
            }
        }
    }
    return impl;

SlowPath:
    std::span<CharacterType> newData;
    auto newImpl = createUninitializedInternalNonEmpty(data.size(), newData);
    copyCharacters(newData, data.first(failingIndex));
    for (size_t i = failingIndex; i < data.size(); ++i)
        newData[i] = type == CaseConvertType::Lower ? toASCIILower(data[i]) : toASCIIUpper(data[i]);
    return newImpl;
}

Ref<StringImpl> StringImpl::convertToASCIILowercase()
{
    if (is8Bit())
        return convertASCIICase<CaseConvertType::Lower>(*this, span8());
    return convertASCIICase<CaseConvertType::Lower>(*this, span16());
}

Ref<StringImpl> StringImpl::convertToASCIIUppercase()
{
    if (is8Bit())
        return convertASCIICase<CaseConvertType::Upper>(*this, span8());
    return convertASCIICase<CaseConvertType::Upper>(*this, span16());
}

template<typename CharacterType, typename CodeUnitPredicate> inline Ref<StringImpl> StringImpl::trimMatchedCharacters(CodeUnitPredicate predicate)
{
    auto span = StringImpl::span<CharacterType>();
    if (span.empty())
        return *this;

    unsigned start = 0;
    unsigned end = span.size() - 1;

    // skip matched characters from start
    while (start <= end && predicate(span[start]))
        ++start;

    // only matched characters
    if (start > end) 
        return *empty();

    // skip matched characters from end
    while (end && predicate(span[end]))
        --end;

    if (!start && end == span.size() - 1)
        return *this;
    return create(span.subspan(start, end + 1 - start));
}

Ref<StringImpl> StringImpl::trim(CodeUnitMatchFunction predicate)
{
    if (is8Bit())
        return trimMatchedCharacters<Latin1Character>(predicate);
    return trimMatchedCharacters<char16_t>(predicate);
}

template<typename CharacterType, class CodeUnitPredicate> inline Ref<StringImpl> StringImpl::simplifyMatchedCharactersToSpace(CodeUnitPredicate predicate)
{
    // Return *this without allocating unless simplification is actually needed.
    {
        auto characters = span<CharacterType>();
        bool previousWasMatch = true; // Seeded true so a leading matched character counts as a run.
        bool needsSimplification = false;
        for (auto character : characters) {
            if (predicate(character)) {
                if (character != ' ' || previousWasMatch) {
                    needsSimplification = true;
                    break;
                }
                previousWasMatch = true;
            } else
                previousWasMatch = false;
        }
        // A trailing matched character (previousWasMatch still set) also needs simplification.
        if (!needsSimplification && (!previousWasMatch || characters.empty()))
            return *this;
    }

    StringBuffer<CharacterType> data(m_length);

    auto from = span<CharacterType>();
    unsigned outc = 0;
    bool changedToSpace = false;
    
    auto to = data.span();
    
    while (true) {
        while (!from.empty() && predicate(from.front())) {
            if (consume(from) != ' ')
                changedToSpace = true;
        }
        while (!from.empty() && !predicate(from.front()))
            to[outc++] = consume(from);
        if (!from.empty())
            to[outc++] = ' ';
        else
            break;
    }

    if (outc && to[outc - 1] == ' ')
        --outc;

    if (outc == m_length && !changedToSpace)
        return *this;

    data.shrink(outc);

    return adopt(WTF::move(data));
}

Ref<StringImpl> StringImpl::simplifyWhiteSpace(CodeUnitMatchFunction isWhiteSpace)
{
    if (is8Bit())
        return StringImpl::simplifyMatchedCharactersToSpace<Latin1Character>(isWhiteSpace);
    return StringImpl::simplifyMatchedCharactersToSpace<char16_t>(isWhiteSpace);
}

double StringImpl::toDouble(bool* ok)
{
    if (is8Bit())
        return charactersToDouble(span8(), ok);
    return charactersToDouble(span16(), ok);
}

float StringImpl::toFloat(bool* ok)
{
    if (is8Bit())
        return charactersToFloat(span8(), ok);
    return charactersToFloat(span16(), ok);
}

SUPPRESS_NODELETE size_t StringImpl::find(std::span<const Latin1Character> matchString, size_t start)
{
    ASSERT(!matchString.empty());
    ASSERT(isValidLength<Latin1Character>(matchString.size()));

    // Check start & matchLength are in range.
    if (start > length())
        return notFound;
    size_t searchLength = length() - start;
    if (matchString.size() > searchLength)
        return notFound;
    // delta is the number of additional times to test; delta == 0 means test only once.
    size_t delta = searchLength - matchString.size();

    // Optimization: keep a running hash of the strings,
    // only call equal if the hashes match.

    auto findWithHash = [&](auto searchCharacters) -> size_t {
        // Rabin-Karp style rolling hash with base 31.
        constexpr unsigned base = 31;
        unsigned searchHash = 0;
        unsigned matchHash = 0;
        unsigned basePower = 1; // base^(matchString.size()-1)
        for (size_t i = 0; i < matchString.size(); ++i) {
            searchHash = searchHash * base + searchCharacters[i];
            matchHash = matchHash * base + matchString[i];
            if (i)
                basePower *= base;
        }

        for (size_t i = 0; i <= delta; ++i) {
            if (searchHash == matchHash && equal(searchCharacters.subspan(i, matchString.size()), matchString))
                return start + i;
            if (i < delta) {
                searchHash -= searchCharacters[i] * basePower;
                searchHash = searchHash * base + searchCharacters[i + matchString.size()];
            }
        }
        return notFound;
    };

    return is8Bit() ? findWithHash(span8().subspan(start)) : findWithHash(span16().subspan(start));
}

size_t StringImpl::reverseFind(std::span<const Latin1Character> matchString, size_t start)
{
    ASSERT(!matchString.empty());

    if (matchString.size() > length())
        return notFound;

    if (is8Bit())
        return reverseFindInner(span8(), matchString, start);
    return reverseFindInner(span16(), matchString, start);
}

size_t StringImpl::find(StringView matchString)
{
    // Check for null string to match against
    if (!matchString) [[unlikely]]
        return notFound;
    unsigned matchLength = matchString.length();

    // Optimization 1: fast case for strings of length 1.
    if (matchLength == 1) {
        if (is8Bit()) {
            if (matchString.is8Bit())
                return WTF::find(span8(), matchString.span8().front());
            return WTF::find(span8(), matchString.span16().front());
        }
        if (matchString.is8Bit())
            return WTF::find(span16(), matchString.span8().front());
        return WTF::find(span16(), matchString.span16().front());
    }

    // Check matchLength is in range.
    if (matchLength > length())
        return notFound;

    // Check for empty string to match against
    if (!matchLength) [[unlikely]]
        return 0;

    if (is8Bit()) {
        if (matchString.is8Bit())
            return findInner(span8(), matchString.span8(), 0);
        return findInner(span8(), matchString.span16(), 0);
    }

    if (matchString.is8Bit())
        return findInner(span16(), matchString.span8(), 0);

    return findInner(span16(), matchString.span16(), 0);
}

size_t StringImpl::find(StringView matchString, size_t start)
{
    // Check for null or empty string to match against
    if (!matchString) [[unlikely]]
        return notFound;

    return findCommon(StringView { *this }, matchString, start);
}

size_t StringImpl::findIgnoringASCIICase(StringView matchString) const
{
    if (!matchString)
        return notFound;
    return ::WTF::findIgnoringASCIICase(*this, matchString, 0);
}

size_t StringImpl::findIgnoringASCIICase(StringView matchString, size_t start) const
{
    if (!matchString)
        return notFound;
    return ::WTF::findIgnoringASCIICase(*this, matchString, start);
}

size_t StringImpl::reverseFind(char16_t character, size_t start)
{
    if (is8Bit())
        return WTF::reverseFind(span8(), character, start);
    return WTF::reverseFind(span16(), character, start);
}

SUPPRESS_NODELETE size_t StringImpl::reverseFind(StringView matchString, size_t start)
{
    // Check for null or empty string to match against
    if (!matchString)
        return notFound;
    if (matchString.isEmpty())
        return std::min<size_t>(start, length());

    // Optimization 1: fast case for strings of length 1.
    if (matchString.length() == 1) {
        if (is8Bit())
            return WTF::reverseFind(span8(), matchString[0], start);
        return WTF::reverseFind(span16(), matchString[0], start);
    }

    // Check start & matchLength are in range.
    if (matchString.length() > length())
        return notFound;

    if (is8Bit()) {
        if (matchString.is8Bit())
            return reverseFindInner(span8(), matchString.span8(), start);
        return reverseFindInner(span8(), matchString.span16(), start);
    }
    
    if (matchString.is8Bit())
        return reverseFindInner(span16(), matchString.span8(), start);

    return reverseFindInner(span16(), matchString.span16(), start);
}

ALWAYS_INLINE static bool equalInner(const StringImpl& string, unsigned start, std::span<const char> matchString)
{
    ASSERT(matchString.size() <= string.length());
    ASSERT_WITH_SECURITY_IMPLICATION(start + matchString.size() <= string.length());

    if (string.is8Bit())
        return equal(string.span8().subspan(start).data(), byteCast<Latin1Character>(matchString));
    return equal(string.span16().subspan(start).data(), byteCast<Latin1Character>(matchString));
}

ALWAYS_INLINE static bool equalInner(const StringImpl& string, unsigned start, StringView matchString)
{
    if (start > string.length())
        return false;
    if (matchString.length() > string.length())
        return false;
    if (matchString.length() + start > string.length())
        return false;

    if (string.is8Bit()) {
        if (matchString.is8Bit())
            return equal(string.span8().subspan(start).data(), matchString.span8());
        return equal(string.span8().subspan(start).data(), matchString.span16());
    }
    if (matchString.is8Bit())
        return equal(string.span16().subspan(start).data(), matchString.span8());
    return equal(string.span16().subspan(start).data(), matchString.span16());
}

bool StringImpl::startsWith(StringView string) const
{
    return !string || ::WTF::startsWith(*this, string);
}

bool StringImpl::startsWithIgnoringASCIICase(StringView prefix) const
{
    return prefix && ::WTF::startsWithIgnoringASCIICase(*this, prefix);
}

NODELETE bool StringImpl::startsWith(char16_t character) const
{
    return m_length && (*this)[0] == character;
}

bool StringImpl::startsWith(std::span<const char> matchString) const
{
    return matchString.size() <= length() && equalInner(*this, 0, matchString);
}

bool StringImpl::hasInfixStartingAt(StringView matchString, size_t start) const
{
    return equalInner(*this, start, matchString);
}

bool StringImpl::endsWith(StringView suffix)
{
    return suffix && ::WTF::endsWith(*this, suffix);
}

bool StringImpl::endsWithIgnoringASCIICase(StringView suffix) const
{
    return suffix && ::WTF::endsWithIgnoringASCIICase(*this, suffix);
}

NODELETE bool StringImpl::endsWith(char16_t character) const
{
    return m_length && (*this)[m_length - 1] == character;
}

bool StringImpl::endsWith(std::span<const char> matchString) const
{
    return matchString.size() <= length() && equalInner(*this, length() - matchString.size(), matchString);
}

bool StringImpl::hasInfixEndingAt(StringView matchString, size_t end) const
{
    return end >= matchString.length() && equalInner(*this, end - matchString.length(), matchString);
}

Ref<StringImpl> StringImpl::replace(char16_t target, char16_t replacement)
{
    if (target == replacement)
        return *this;

    auto replaceAll = [&](auto characters) -> Ref<StringImpl> {
        // find() is SIMD-accelerated, and its Latin1 overload returns notFound for a
        // non-Latin1 target, so an 8-bit string with a 16-bit target is handled here too.
        size_t i = WTF::find(characters, target);
        if (i == notFound)
            return *this;
        return createByReplacingInCharacters(characters, target, replacement, i);
    };

    if (is8Bit())
        return replaceAll(span8());
    return replaceAll(span16());
}

Ref<StringImpl> StringImpl::replace(size_t position, size_t lengthToReplace, StringView string)
{
    position = std::min<size_t>(position, length());
    lengthToReplace = std::min(lengthToReplace, length() - position);
    size_t lengthToInsert = string.length();
    if (!lengthToReplace && !lengthToInsert)
        return *this;

    if ((length() - lengthToReplace) >= (MaxLength - lengthToInsert))
        CRASH();

    if (is8Bit() && (!string || string.is8Bit())) {
        std::span<Latin1Character> data;
        auto newImpl = createUninitialized(length() - lengthToReplace + lengthToInsert, data);
        copyCharacters(data, span8().first(position));
        if (string)
            copyCharacters(data.subspan(position), string.span8().first(lengthToInsert));
        copyCharacters(data.subspan(position + lengthToInsert), span8().subspan(position + lengthToReplace));
        return newImpl;
    }
    std::span<char16_t> data;
    auto newImpl = createUninitialized(length() - lengthToReplace + lengthToInsert, data);
    if (is8Bit())
        copyCharacters(data, span8().first(position));
    else
        copyCharacters(data, span16().first(position));
    if (string) {
        if (string.is8Bit())
            copyCharacters(data.subspan(position), string.span8().first(lengthToInsert));
        else
            copyCharacters(data.subspan(position), string.span16().first(lengthToInsert));
    }
    if (is8Bit())
        copyCharacters(data.subspan(position + lengthToInsert), span8().subspan(position + lengthToReplace));
    else
        copyCharacters(data.subspan(position + lengthToInsert), span16().subspan(position + lengthToReplace));
    return newImpl;
}

Ref<StringImpl> StringImpl::replace(char16_t pattern, StringView replacement)
{
    if (!replacement)
        return *this;
    if (replacement.is8Bit())
        return replace(pattern, replacement.span8());
    return replace(pattern, replacement.span16());
}

Ref<StringImpl> StringImpl::replace(char16_t pattern, std::span<const Latin1Character> replacement)
{
    ASSERT(replacement.data());

    size_t srcSegmentStart = 0;
    size_t matchCount = 0;

    // Count the matches.
    while ((srcSegmentStart = find(pattern, srcSegmentStart)) != notFound) {
        ++matchCount;
        ++srcSegmentStart;
    }

    // If we have 0 matches then we don't have to do any more work.
    if (!matchCount)
        return *this;

    if (!replacement.empty() && matchCount > MaxLength / replacement.size())
        CRASH();

    size_t replaceSize = matchCount * replacement.size();
    size_t newSize = m_length - matchCount;
    if (newSize >= (MaxLength - replaceSize))
        CRASH();

    newSize += replaceSize;

    // Construct the new data.
    size_t srcSegmentEnd;
    size_t srcSegmentLength;
    srcSegmentStart = 0;
    size_t dstOffset = 0;

    if (is8Bit()) {
        std::span<Latin1Character> data;
        auto newImpl = createUninitialized(newSize, data);

        while ((srcSegmentEnd = find(pattern, srcSegmentStart)) != notFound) {
            srcSegmentLength = srcSegmentEnd - srcSegmentStart;
            copyCharacters(data.subspan(dstOffset), span8().subspan(srcSegmentStart, srcSegmentLength));
            dstOffset += srcSegmentLength;
            copyCharacters(data.subspan(dstOffset), replacement);
            dstOffset += replacement.size();
            srcSegmentStart = srcSegmentEnd + 1;
        }

        srcSegmentLength = m_length - srcSegmentStart;
        copyCharacters(data.subspan(dstOffset), span8().subspan(srcSegmentStart));

        ASSERT(dstOffset + srcSegmentLength == newImpl.get().length());

        return newImpl;
    }

    std::span<char16_t> data;
    auto newImpl = createUninitialized(newSize, data);

    while ((srcSegmentEnd = find(pattern, srcSegmentStart)) != notFound) {
        srcSegmentLength = srcSegmentEnd - srcSegmentStart;
        copyCharacters(data.subspan(dstOffset), span16().subspan(srcSegmentStart, srcSegmentLength));

        dstOffset += srcSegmentLength;
        copyCharacters(data.subspan(dstOffset), replacement);

        dstOffset += replacement.size();
        srcSegmentStart = srcSegmentEnd + 1;
    }

    srcSegmentLength = m_length - srcSegmentStart;
    copyCharacters(data.subspan(dstOffset), span16().subspan(srcSegmentStart));

    ASSERT(dstOffset + srcSegmentLength == newImpl.get().length());

    return newImpl;
}

Ref<StringImpl> StringImpl::replace(char16_t pattern, std::span<const char16_t> replacement)
{
    ASSERT(replacement.data());

    size_t srcSegmentStart = 0;
    size_t matchCount = 0;

    // Count the matches.
    while ((srcSegmentStart = find(pattern, srcSegmentStart)) != notFound) {
        ++matchCount;
        ++srcSegmentStart;
    }

    // If we have 0 matches then we don't have to do any more work.
    if (!matchCount)
        return *this;

    if (!replacement.empty() && matchCount > MaxLength / replacement.size())
        CRASH();

    size_t replaceSize = matchCount * replacement.size();
    size_t newSize = m_length - matchCount;
    if (newSize >= (MaxLength - replaceSize))
        CRASH();

    newSize += replaceSize;

    // Construct the new data.
    size_t srcSegmentEnd;
    size_t srcSegmentLength;
    srcSegmentStart = 0;
    size_t dstOffset = 0;

    if (is8Bit()) {
        std::span<char16_t> data;
        auto newImpl = createUninitialized(newSize, data);

        while ((srcSegmentEnd = find(pattern, srcSegmentStart)) != notFound) {
            srcSegmentLength = srcSegmentEnd - srcSegmentStart;
            copyCharacters(data.subspan(dstOffset), span8().subspan(srcSegmentStart, srcSegmentLength));

            dstOffset += srcSegmentLength;
            copyCharacters(data.subspan(dstOffset), replacement);

            dstOffset += replacement.size();
            srcSegmentStart = srcSegmentEnd + 1;
        }

        srcSegmentLength = m_length - srcSegmentStart;
        copyCharacters(data.subspan(dstOffset), span8().subspan(srcSegmentStart));

        ASSERT(dstOffset + srcSegmentLength == newImpl.get().length());

        return newImpl;
    }

    std::span<char16_t> data;
    auto newImpl = createUninitialized(newSize, data);

    while ((srcSegmentEnd = find(pattern, srcSegmentStart)) != notFound) {
        srcSegmentLength = srcSegmentEnd - srcSegmentStart;
        copyCharacters(data.subspan(dstOffset), span16().subspan(srcSegmentStart, srcSegmentLength));

        dstOffset += srcSegmentLength;
        copyCharacters(data.subspan(dstOffset), replacement);

        dstOffset += replacement.size();
        srcSegmentStart = srcSegmentEnd + 1;
    }

    srcSegmentLength = m_length - srcSegmentStart;
    copyCharacters(data.subspan(dstOffset), span16().subspan(srcSegmentStart));

    ASSERT(dstOffset + srcSegmentLength == newImpl.get().length());

    return newImpl;
}

Ref<StringImpl> StringImpl::replace(StringView pattern, StringView replacement)
{
    if (!pattern || !replacement)
        return *this;

    unsigned patternLength = pattern.length();
    if (!patternLength)
        return *this;

    unsigned repStrLength = replacement.length();
    size_t srcSegmentStart = 0;
    unsigned matchCount = 0;

    // Count the matches.
    while ((srcSegmentStart = find(pattern, srcSegmentStart)) != notFound) {
        ++matchCount;
        srcSegmentStart += patternLength;
    }

    // If we have 0 matches, we don't have to do any more work
    if (!matchCount)
        return *this;

    unsigned newSize = m_length - matchCount * patternLength;
    if (repStrLength && matchCount > MaxLength / repStrLength)
        CRASH();

    if (newSize > (MaxLength - matchCount * repStrLength))
        CRASH();

    newSize += matchCount * repStrLength;


    // Construct the new data
    size_t srcSegmentEnd;
    unsigned srcSegmentLength;
    srcSegmentStart = 0;
    unsigned dstOffset = 0;
    bool srcIs8Bit = is8Bit();
    bool replacementIs8Bit = replacement.is8Bit();

    // There are 4 cases:
    // 1. This and replacement are both 8 bit.
    // 2. This and replacement are both 16 bit.
    // 3. This is 8 bit and replacement is 16 bit.
    // 4. This is 16 bit and replacement is 8 bit.
    if (srcIs8Bit && replacementIs8Bit) {
        // Case 1
        std::span<Latin1Character> data;
        auto newImpl = createUninitialized(newSize, data);
        while ((srcSegmentEnd = find(pattern, srcSegmentStart)) != notFound) {
            srcSegmentLength = srcSegmentEnd - srcSegmentStart;
            copyCharacters(data.subspan(dstOffset), span8().subspan(srcSegmentStart, srcSegmentLength));
            dstOffset += srcSegmentLength;
            copyCharacters(data.subspan(dstOffset), replacement.span8().first(repStrLength));
            dstOffset += repStrLength;
            srcSegmentStart = srcSegmentEnd + patternLength;
        }

        srcSegmentLength = m_length - srcSegmentStart;
        copyCharacters(data.subspan(dstOffset), span8().subspan(srcSegmentStart));

        ASSERT(dstOffset + srcSegmentLength == newImpl.get().length());

        return newImpl;
    }

    std::span<char16_t> data;
    auto newImpl = createUninitialized(newSize, data);
    while ((srcSegmentEnd = find(pattern, srcSegmentStart)) != notFound) {
        srcSegmentLength = srcSegmentEnd - srcSegmentStart;
        if (srcIs8Bit) {
            // Case 3.
            copyCharacters(data.subspan(dstOffset), span8().subspan(srcSegmentStart, srcSegmentLength));
        } else {
            // Case 2 & 4.
            copyCharacters(data.subspan(dstOffset), span16().subspan(srcSegmentStart, srcSegmentLength));
        }
        dstOffset += srcSegmentLength;
        if (replacementIs8Bit) {
            // Cases 2 & 3.
            copyCharacters(data.subspan(dstOffset), replacement.span8().first(repStrLength));
        } else {
            // Case 4
            copyCharacters(data.subspan(dstOffset), replacement.span16().first(repStrLength));
        }
        dstOffset += repStrLength;
        srcSegmentStart = srcSegmentEnd + patternLength;
    }

    srcSegmentLength = m_length - srcSegmentStart;
    if (srcIs8Bit) {
        // Case 3.
        copyCharacters(data.subspan(dstOffset), span8().subspan(srcSegmentStart));
    } else {
        // Cases 2 & 4.
        copyCharacters(data.subspan(dstOffset), span16().subspan(srcSegmentStart));
    }

    ASSERT(dstOffset + srcSegmentLength == newImpl.get().length());

    return newImpl;
}

bool equal(const StringImpl* a, const StringImpl* b)
{
    return equalCommon(a, b);
}

template<typename CharacterType> NODELETE inline bool equalInternal(const StringImpl* a, std::span<const CharacterType> b)
{
    if (!a)
        return !b.data();
    if (!b.data())
        return false;

    if (a->length() != b.size())
        return false;
    if (b.empty())
        return true;
    if (a->is8Bit())
        return a->span8().front() == b.front() && equal(a->span8().subspan(1).data(), b.subspan(1));
    return a->span16().front() == b.front() && equal(a->span16().subspan(1).data(), b.subspan(1));
}

bool equal(const StringImpl* a, std::span<const Latin1Character> b)
{
    return equalInternal(a, b);
}

bool equal(const StringImpl* a, std::span<const char16_t> b)
{
    return equalInternal(a, b);
}

bool equal(const StringImpl& a, const StringImpl& b)
{
    unsigned aHash = a.rawHash();
    unsigned bHash = b.rawHash();
    if (aHash != bHash && aHash && bHash)
        return false;
    return equalCommon(a, b);
}

bool equalIgnoringNullity(StringImpl* a, StringImpl* b)
{
    if (!a && b && !b->length())
        return true;
    if (!b && a && !a->length())
        return true;
    return equal(a, b);
}

bool equalIgnoringASCIICase(const StringImpl* a, const StringImpl* b)
{
    return a == b || (a && b && equalIgnoringASCIICase(*a, *b));
}

NODELETE bool equalIgnoringASCIICaseNonNull(const StringImpl* a, const StringImpl* b)
{
    ASSERT(a);
    ASSERT(b);
    return equalIgnoringASCIICase(*a, *b);
}

std::optional<UCharDirection> StringImpl::defaultWritingDirection()
{
    for (auto codePoint : StringView(this).codePoints()) {
        auto charDirection = u_charDirection(codePoint);
        if (charDirection == U_LEFT_TO_RIGHT)
            return U_LEFT_TO_RIGHT;
        if (charDirection == U_RIGHT_TO_LEFT || charDirection == U_RIGHT_TO_LEFT_ARABIC) {
            return U_RIGHT_TO_LEFT;
        }
    }
    return std::nullopt;
}

Ref<StringImpl> StringImpl::adopt(StringBuffer<Latin1Character>&& buffer)
{
    if (!buffer.length())
        return *empty();
    return adoptRef(*new StringImpl(buffer.release()));
}

Ref<StringImpl> StringImpl::adopt(StringBuffer<char16_t>&& buffer)
{
    if (!buffer.length())
        return *empty();
    return adoptRef(*new StringImpl(buffer.release()));
}

NODELETE size_t StringImpl::sizeInBytes() const
{
    // FIXME: support substrings
    size_t size = length();
    if (!is8Bit())
        size *= 2;
    return size + sizeof(*this);
}

NEVER_INLINE unsigned StringImpl::hashSlowCase() const
{
    unsigned hash = is8Bit() ? StringHasher::computeHashAndMaskTop8Bits(span8()) : StringHasher::computeHashAndMaskTop8Bits(span16());
    setHash(hash);
    return hash;
}

unsigned StringImpl::concurrentHash() const
{
    unsigned hash;
    if (is8Bit())
        hash = StringHasher::computeHashAndMaskTop8Bits(span8());
    else
        hash = StringHasher::computeHashAndMaskTop8Bits(span16());
    ASSERT(((hash << s_flagCount) >> s_flagCount) == hash);
    return hash;
}

SUPPRESS_NODELETE bool equalIgnoringNullity(std::span<const char16_t> a, StringImpl* b)
{
    if (!b)
        return a.empty();
    if (a.size() != b->length())
        return false;
    if (b->is8Bit()) {
        for (auto [aCharacter, bCharacter] : zippedRange(a, b->span8())) {
            if (aCharacter != bCharacter)
                return false;
        }
        return true;
    }
    return equal(a, b->span16());
}

} // namespace WTF
