/*
 * Copyright (C) 2026 Oven, Inc. All rights reserved.
 * SPDX-License-Identifier: BSD-2-Clause
 */

#include "config.h"
#include "AOTImageText.h"

#if ENABLE(AOT)

#include "AOTCodedTexts.h"
#include "AOTIdentifierTable.h"
#include "AOTImage.h"
#include "AOTState.h"
#include "AOTVector.h"
#include <algorithm>
#include <array>
#include <bit>
#include <wtf/HashMap.h>
#include <wtf/Lock.h>
#include <wtf/MathExtras.h>
#include <wtf/OSAllocator.h>
#include <wtf/PageBlock.h>
#include <wtf/StdLibExtras.h>
#include <wtf/Threading.h>
#include <wtf/text/AtomStringImpl.h>
#include <wtf/text/StringHasherInlines.h>
#include <wtf/text/StringImpl.h>

#if ASAN_ENABLED && OS(LINUX)
#include <sanitizer/lsan_interface.h>
#endif

WTF_ALLOW_UNSAFE_BUFFER_USAGE_BEGIN

namespace JSC { namespace AOT {

static_assert(ImageString::hashMask == StringHasher::maskHash && ImageIdentifier::hashMask == StringHasher::maskHash);

static_assert(!(imageSectionAlignment % alignof(ImageStringRecord)));

struct ImageText::DecodedTexts {
    WTF_DEPRECATED_MAKE_STRUCT_FAST_ALLOCATED(DecodedTexts);

    static constexpr size_t numberOfRecentTexts = 512;

    struct RecentText {
        uint32_t numberPlusOne;
        uint8_t length;
        std::array<uint8_t, 59> characters;
    };

    Lock lock;
    Vector<RecentText> recentTexts WTF_GUARDED_BY_LOCK(lock);
    HashMap<uint32_t, String, IntHash<uint32_t>, WTF::UnsignedWithZeroKeyHashTraits<uint32_t>> viewedTexts WTF_GUARDED_BY_LOCK(lock);
};

ImageText::ImageText(const Image& image)
    : m_image(image)
    , m_endOfIdentifiers(image.header().numbers.endOfIdentifiers)
    , m_strings(image.section<ImageStringWord>(ImageSection::Strings).first(image.header().numbers.numberOfStringWords))
    , m_codedTexts(image.section<uint8_t>(ImageSection::Strings).subspan(m_strings.size_bytes()))
    , m_numberOfCodedTexts(image.header().numbers.numberOfCodedTexts)
    , m_decodedTexts(makeUnique<DecodedTexts>())
    , m_listedStrings(image.section<uint32_t>(ImageSection::LongStrings))
    , m_text(image.section<uint8_t>(ImageSection::Text))
    , m_identifiers(image.section<uint8_t>(ImageSection::Identifiers).first(image.header().numbers.endOfIdentifiers))
    , m_otherIdentifiers(spanReinterpretCast<const ImageOtherIdentifier>(image.section<uint8_t>(ImageSection::Identifiers).subspan(ImageOtherIdentifier::offsetFor(m_identifiers.size()))))
    , m_stringConstants(image.section<uint32_t>(ImageSection::StringConstants).first(image.section<uint32_t>(ImageSection::StringConstants).size() - image.header().numbers.numberOfPlacedConstants))
    , m_hashesOfPlacedConstants(image.section<uint32_t>(ImageSection::StringConstants).last(image.header().numbers.numberOfPlacedConstants))
    , m_stringRecords(image.section<ImageStringRecord>(ImageSection::StringHeaders))
{
    m_identifierSlots = static_cast<IdentifierSlot*>(reserveGuardedPages(identifierSlotsSize(), OSAllocator::UnknownUsage));
#if ASAN_ENABLED && OS(LINUX)
    // A slot holds the reference of the image to its atom. LeakSanitizer does not look into pages that are mapped by hand, and the atom table packs its pointers.
    __lsan_register_root_region(m_identifierSlots, identifierSlotsSize());
#endif
    m_lazyHeaderOffsets = static_cast<std::atomic<uint32_t>*>(reserveGuardedPages(lazyHeaderOffsetsSize(), OSAllocator::UnknownUsage));
    m_lazyHeadersReservation = reserveGuardedPages(lazyHeadersReservationSize(), OSAllocator::UnknownUsage);
    m_lazyHeaders = std::bit_cast<uint8_t*>(roundUpToMultipleOf<lazyHeadersAlignment>(std::bit_cast<uintptr_t>(m_lazyHeadersReservation)));
    RELEASE_ASSERT(lazyHeadersCapacity() <= std::numeric_limits<uint32_t>::max());
    auto& arena = *reinterpret_cast<LazyStringHeaderArena*>(m_lazyHeaders);
    arena.end = sizeof(LazyStringHeaderArena);
}

ImageText::~ImageText()
{
    for (uint32_t number = 0; number < m_endOfIdentifiers; ++number) {
        if (UniquedStringImpl* uid = tryGetUid(number))
            uid->deref();
    }
#if ASAN_ENABLED && OS(LINUX)
    __lsan_unregister_root_region(m_identifierSlots, identifierSlotsSize());
#endif
    releaseGuardedPages(m_identifierSlots, identifierSlotsSize());
    releaseGuardedPages(m_lazyHeaderOffsets, lazyHeaderOffsetsSize());
    releaseGuardedPages(m_lazyHeadersReservation, lazyHeadersReservationSize());
}

size_t ImageText::identifierSlotsSize() const
{
    return roundUpToMultipleOf(pageSize(), std::max<size_t>(m_endOfIdentifiers, 1) * sizeof(IdentifierSlot));
}

size_t ImageText::lazyHeadersReservationSize() const
{
    return roundUpToMultipleOf(pageSize(), lazyHeadersCapacity()) + lazyHeadersAlignment;
}

size_t ImageText::lazyHeaderOffsetsSize() const
{
    return roundUpToMultipleOf(pageSize(), std::max<size_t>(m_stringRecords.size(), 1) * sizeof(uint32_t));
}

namespace {

class LazyStringHeaderLocker {
    WTF_MAKE_NONCOPYABLE(LazyStringHeaderLocker);
public:
    explicit LazyStringHeaderLocker(uint8_t* lazyHeaders)
        : m_arena(*reinterpret_cast<LazyStringHeaderArena*>(lazyHeaders))
    {
        while (m_arena.isLocked.exchange(1, std::memory_order_acquire)) [[unlikely]]
            Thread::yield();
    }

    ~LazyStringHeaderLocker() { m_arena.isLocked.store(0, std::memory_order_release); }

    uint32_t& end() { return m_arena.end; }

private:
    LazyStringHeaderArena& m_arena;
};

} // anonymous namespace

size_t ImageText::lazyHeadersSize() const
{
    return LazyStringHeaderLocker(m_lazyHeaders).end();
}

NEVER_INLINE StringImpl& ImageText::createLazyHeader(uint32_t number) const
{
    RELEASE_ASSERT(number >= m_endOfIdentifiers);
    const ImageStringRecord& record = m_stringRecords[number];
    RELEASE_ASSERT(record.hasText());
    ImageLongString range = rangeFor(record);
    ImageStringHeader header = ImageStringHeader::create(std::bit_cast<uint64_t>(m_text.data() + range.offset), range.length, record.hash(), record.is16Bit());
    LazyStringHeaderLocker locker(m_lazyHeaders);
    if (StringImpl* existing = tryGetLazyHeader(number)) [[unlikely]]
        return *existing;
    uint32_t offset = locker.end();
    locker.end() = offset + sizeof(LazyStringHeader);
    auto& created = *reinterpret_cast<LazyStringHeader*>(m_lazyHeaders + offset);
    created.header = header;
    m_lazyHeaderOffsets[number].store(offset, std::memory_order_release);
    return reinterpret_cast<StringImpl&>(created);
}

NEVER_INLINE AtomStringImpl& ImageText::atomSlow(uint32_t number) const
{
    RELEASE_ASSERT(number < m_endOfIdentifiers);
    const ImageStringRecord& record = m_stringRecords[number];
    RELEASE_ASSERT(record.hasText());
    StringView characters = view(record);
    auto atomOfTable = [&]<typename CharacterType>(std::span<const CharacterType> span) -> Ref<AtomStringImpl> {
        WTF::HashTranslatorCharBuffer<CharacterType> buffer { span, record.hash() };
        // An image that is not published can be destroyed, and the atom is the table's: it gets a copy of the characters.
        if (!m_aliasesCharacters)
            return AtomStringImpl::add(buffer).releaseNonNull();
        // A published image lives as long as the process. An atom that is made here is never counted: the threads that
        // use the name write no count that they share. An atom that the table has already is taken as it is.
        return AtomStringImpl::addImmortalWithoutCopying(buffer);
    };
    Ref<AtomStringImpl> atom = record.is16Bit() ? atomOfTable(characters.span16()) : atomOfTable(characters.span8());
    ASSERT(AtomStringImpl::ownsCharacters(atom.get()));
    // The slot's reference is taken before the slot is filled: whoever reads the pointer reads one that the slot owns.
    UniquedStringImpl* expected = nullptr;
    if (m_identifierSlots[number].compare_exchange_strong(expected, atom.ptr(), std::memory_order_release, std::memory_order_acquire))
        return atom.leakRef();
    ASSERT(expected == atom.ptr());
    return static_cast<AtomStringImpl&>(*expected);
}

UniquedStringImpl& ImageText::publishUid(uint32_t number, UniquedStringImpl& uid) const
{
    RELEASE_ASSERT(number < m_endOfIdentifiers);
    // The slot keeps the uid for as long as the image lives. An atom shares the characters of no other string, which the slot would keep as long.
    ASSERT(uid.isSymbol() || AtomStringImpl::ownsCharacters(uid));
    uid.ref();
    UniquedStringImpl* expected = nullptr;
    if (m_identifierSlots[number].compare_exchange_strong(expected, &uid, std::memory_order_release, std::memory_order_acquire))
        return uid;
    uid.deref();
    return *expected;
}

std::optional<uint32_t> ImageText::numberOfText(StringView characters, unsigned hash) const
{
    return IdentifierTable(m_image.programTables().identifiersByHash()).find(hash, [&](uint32_t number) {
        const ImageStringRecord& record = m_stringRecords[number];
        return record.hasText() ? record.hash() == hash && view(record) == characters : characters.isEmpty();
    });
}

std::optional<uint32_t> ImageText::numberOfAtom(AtomStringImpl& atom) const
{
    unsigned hash = atom.existingHash();
    return IdentifierTable(m_image.programTables().identifiersByHash()).find(hash, [&](uint32_t number) {
        if (UniquedStringImpl* filled = tryGetUid(number))
            return filled == &atom;
        // An empty slot says nothing: the text decides, and the atom of the table for that text is what the slot must hold.
        const ImageStringRecord& record = m_stringRecords[number];
        bool isText = record.hasText() ? record.hash() == hash && view(record) == StringView(atom) : atom.isEmpty();
        if (isText)
            publishUid(number, atom);
        return isText;
    });
}

AtomStringImpl* ImageText::atomOfText(StringView characters, unsigned hash) const
{
    std::optional<uint32_t> number = numberOfText(characters, hash);
    return number && hasCharacters(*number) ? &atom(*number) : nullptr;
}

Ref<PrivateSymbolImpl> ImageText::ownPrivateName(const String& text) const
{
    const String& key = text.isNull() ? emptyString() : text;
    Locker locker { m_ownPrivateNamesLock };
    if (auto found = m_ownPrivateNames.find(key); found != m_ownPrivateNames.end())
        return found->value;
    // A symbol can outlive the image, and the caller's text can be a header or characters of the image: the name gets a copy.
    Ref<StringImpl> ownText = key.is8Bit() ? StringImpl::create(key.span8()) : StringImpl::create(key.span16());
    Ref<PrivateSymbolImpl> name = PrivateSymbolImpl::create(ownText.get());
    m_ownPrivateNames.add(String(WTF::move(ownText)), name.copyRef());
    return name;
}

StringImpl* ImageText::headerOf(ImageStringWord word) const
{
    RELEASE_ASSERT_WITH_MESSAGE(word.hasText(), "AOT: the image has no text for this string because nothing referenced it at build time");
    RELEASE_ASSERT(word.hasHeader());
    if (word.hasIdentifierNumber())
        return hasCharacters(word.number()) ? &atom(word.number()) : nullptr;
    return m_stringRecords[word.number()].hasText() ? &ensureLazyHeader(word.number()) : nullptr;
}

uint32_t ImageText::textOfListedIdentifier(uint32_t number) const
{
    auto other = std::ranges::lower_bound(m_otherIdentifiers, number, { }, &ImageOtherIdentifier::number);
    return other != m_otherIdentifiers.end() && other->number == number ? other->textPlusOne : 0;
}

String ImageText::createStringOfCodedText(ImageStringWord word) const
{
    DecodedTexts& decoded = *m_decodedTexts;
    Locker locker { decoded.lock };
    if (decoded.recentTexts.isEmpty()) {
        if (!decoded.recentTexts.tryReserveCapacity(DecodedTexts::numberOfRecentTexts)) [[unlikely]] {
            std::array<uint8_t, 1024> room;
            std::optional<std::span<const uint8_t>> text = CodedTexts(m_codedTexts, m_numberOfCodedTexts).tryRead(word.number(), room);
            if (!text)
                return { };
            std::span<Latin1Character> characters;
            RefPtr string = StringImpl::tryCreateUninitialized(text->size(), characters);
            if (!string)
                return { };
            std::ranges::copy(byteCast<Latin1Character>(*text), characters.begin());
            return string;
        }
        decoded.recentTexts.fill(DecodedTexts::RecentText { }, DecodedTexts::numberOfRecentTexts);
    }
    DecodedTexts::RecentText& recent = decoded.recentTexts[word.number() % DecodedTexts::numberOfRecentTexts];
    if (recent.numberPlusOne != word.number() + 1) {
        Vector<uint8_t, 64> text = CodedTexts(m_codedTexts, m_numberOfCodedTexts).at(word.number());
        if (text.size() > recent.characters.size())
            return String(byteCast<Latin1Character>(text.span()));
        recent.numberPlusOne = word.number() + 1;
        recent.length = static_cast<uint8_t>(text.size());
        std::ranges::copy(text, recent.characters.begin());
    }
    return String(byteCast<Latin1Character>(std::span<const uint8_t>(recent.characters).first(recent.length)));
}

NEVER_INLINE StringView ImageText::viewOfCodedText(ImageStringWord word) const
{
    DecodedTexts& decoded = *m_decodedTexts;
    Locker locker { decoded.lock };
    return decoded.viewedTexts.ensure(word.number(), [&] {
        Vector<uint8_t, 64> text = CodedTexts(m_codedTexts, m_numberOfCodedTexts).at(word.number());
        return String(byteCast<Latin1Character>(text.span()));
    }).iterator->value;
}

String ImageText::createStringWithoutHeader(ImageStringWord word) const
{
    if (word.isCoded())
        return createStringOfCodedText(word);
    StringView characters = view(word);
    if (characters.isEmpty())
        return emptyString();
    if (characters.is8Bit())
        return StringImpl::createWithoutCopying(characters.span8());
    return StringImpl::createWithoutCopying(characters.span16());
}

StringView ImageText::view(ImageStringWord word) const
{
    RELEASE_ASSERT_WITH_MESSAGE(word.hasText(), "AOT: the image has no text for this string because nothing referenced it at build time");
    ImageLongString range { 0, 0 };
    bool is16Bit = word.is16Bit();
    if (!word.hasHeader()) {
        if (word.isCoded()) [[unlikely]]
            return viewOfCodedText(word);
        range = word.isPlacedConstant() ? ImagePlacedString::rangeOf(m_stringConstants[word.number()]) : ImageListedString::read(m_listedStrings.subspan(word.number()));
    } else {
        const ImageStringRecord& record = m_stringRecords[word.number()];
        range = rangeFor(record);
        is16Bit = record.is16Bit();
    }
    if (is16Bit)
        return StringView(spanReinterpretCast<const char16_t>(m_text.subspan(range.offset, range.length * sizeof(char16_t))));
    return StringView(byteCast<Latin1Character>(m_text.subspan(range.offset, range.length)));
}

unsigned ImageText::hash(ImageStringWord word) const
{
    if (word.isPlacedConstant())
        return m_hashesOfPlacedConstants[word.number()];
    if (word.hasListedHash()) {
        std::span<const uint32_t> words = m_listedStrings.subspan(word.number());
        return words[ImageListedString::numberOfWords(ImageListedString::read(words))];
    }
    if (!word.hasHeader())
        return view(word).hash();
    const ImageStringRecord& record = m_stringRecords[word.number()];
    return record.hasText() ? record.hash() : StringImpl::empty()->hash();
}

bool ImageText::equals(StringID string, StringView text) const
{
    return hasText(string) && view(string) == text;
}

String ImageText::createString(ImageStringWord word) const
{
    if (!hasHeader(word))
        return createStringWithoutHeader(word);
    StringImpl* header = headerOf(word);
    return header ? String(*header) : emptyString();
}

Vector<String> ImageText::createStrings(std::span<const StringID> strings) const
{
    CodedTexts texts(m_codedTexts, m_numberOfCodedTexts);
    CodedTexts::Cursor cursor(texts);
    return Vector<String>(strings.size(), [&](size_t index) {
        ImageStringWord word = wordOf(strings[index]);
        return word.isCoded() ? String(byteCast<Latin1Character>(cursor.at(word.number()))) : createString(word);
    });
}

std::strong_ordering ImageText::compare(StringID string, StringView text) const
{
    ImageStringWord word = wordOf(string);
    if (!word.isCoded())
        return codePointCompare(view(word), text);
    Vector<uint8_t, 64> characters = CodedTexts(m_codedTexts, m_numberOfCodedTexts).at(word.number());
    return codePointCompare(StringView(byteCast<Latin1Character>(characters.span())), text);
}

bool ImageText::isIdentifier(const StringImpl& string) const
{
    return string.isAtom() && numberOfAtom(const_cast<AtomStringImpl&>(static_cast<const AtomStringImpl&>(string))).has_value();
}

String ImageText::createAtom(ImageStringWord word) const
{
    if (word.hasIdentifierNumber()) {
        StringImpl* name = headerOf(word);
        return name ? String(*name) : emptyString();
    }
    // An image that is not published can be destroyed, and an atom can outlive it: the atom gets a copy of the characters.
    if (!m_aliasesCharacters && !word.isCoded()) {
        StringView characters = view(word);
        return characters.isEmpty() ? emptyString() : characters.toAtomString().string();
    }
    if (!hasHeader(word))
        return AtomString(createStringWithoutHeader(word)).string();
    StringImpl* header = headerOf(word);
    if (!header)
        return emptyString();
    return AtomStringImpl::add(header);
}

} } // namespace JSC::AOT

WTF_ALLOW_UNSAFE_BUFFER_USAGE_END

#endif // ENABLE(AOT)
