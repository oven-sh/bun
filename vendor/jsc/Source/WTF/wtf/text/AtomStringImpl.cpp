/*
 * Copyright (C) 2004-2022 Apple Inc. All rights reserved.
 * Copyright (C) 2010 Patrick Gansterer <paroga@paroga.com>
 * Copyright (C) 2012 Google Inc. All rights reserved.
 * Copyright (C) 2015 Yusuke Suzuki<utatane.tea@gmail.com>. All rights reserved.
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
#include <wtf/text/AtomStringImpl.h>

#include <wtf/NeverDestroyed.h>
#include <wtf/dtoa.h>
#include <wtf/text/ASCIIFastPath.h>
#include <wtf/text/AtomStringTable.h>
#include <wtf/text/IntegerToStringConversion.h>
#include <wtf/text/StringImplFunctions.h>
#include <wtf/text/WTFString.h>

namespace WTF {

using namespace Unicode;

IGNORE_CLANG_WARNINGS_BEGIN("missing-noreturn")
// Always destroyed via StringImpl::destroy().
AtomStringImpl::~AtomStringImpl()
{
    RELEASE_ASSERT_NOT_REACHED();
}
IGNORE_CLANG_WARNINGS_END

static ALWAYS_INLINE AtomStringTable& atomStringTable()
{
    static NeverDestroyed<AtomStringTable> table;
    return table.get();
}

#if USE(BUN_JSC_ADDITIONS)

// Threads that make the same names at run time ask the same shard for them, and wait for its lock. An immortal atom is the
// atom of its text for good, so once there are several threads with a VM it is kept where it is found without a lock: in
// one of two slots that its hash names. Only the atoms that the table has answered with get here, and any may be dropped.
static constinit std::array<std::atomic<AtomStringImpl*>, 8192> immortalAtomCache { };

static ALWAYS_INLINE RefPtr<AtomStringImpl> findInImmortalAtomCacheOrTable(unsigned hash, NOESCAPE const auto& isEqual, NOESCAPE const auto& askTable)
{
    size_t index = hash % immortalAtomCache.size();
    for (size_t way = 0; way < 2; ++way) {
        SUPPRESS_UNCOUNTED_LOCAL auto* cached = immortalAtomCache[index ^ way].load(std::memory_order_acquire);
        if (cached && cached->existingHash() == hash && isEqual(cached))
            return cached;
    }

    RefPtr<AtomStringImpl> atom = askTable();
    if (atom && atom->isStatic()) {
        SUPPRESS_UNCOUNTED_LOCAL auto* displaced = immortalAtomCache[index].exchange(atom.get(), std::memory_order_acq_rel);
        // An atom that was in its second slot is dropped. One that nobody asks for would go back and forth for good.
        if (displaced && displaced != atom.get() && displaced->existingHash() % immortalAtomCache.size() == index)
            immortalAtomCache[index ^ 1].store(displaced, std::memory_order_release);
    }
    return atom;
}

enum class IfAbsent : bool { ReturnNull, Add };

template<typename T, typename HashTranslator>
static NEVER_INLINE RefPtr<AtomStringImpl> findAmongThreads(const T& value, IfAbsent ifAbsent)
{
    return findInImmortalAtomCacheOrTable(HashTranslator::hash(value), [&](StringImpl* atom) {
        return HashTranslator::equal(AtomStringTable::StringEntry { atom }, value);
    }, [&]() -> RefPtr<AtomStringImpl> {
        if (ifAbsent == IfAbsent::Add)
            return atomStringTable().add<T, HashTranslator>(value);
        return atomStringTable().lookUp<T, HashTranslator>(value);
    });
}

static NEVER_INLINE RefPtr<AtomStringImpl> findExistingAmongThreads(StringImpl& string, IfAbsent ifAbsent)
{
    return findInImmortalAtomCacheOrTable(string.hash(), [&](StringImpl* atom) {
        return equal(*atom, string);
    }, [&]() -> RefPtr<AtomStringImpl> {
        if (ifAbsent == IfAbsent::ReturnNull)
            return atomStringTable().lookUp(string);
        return atomStringTable().addExisting(string, [](StringImpl& entry) {
            entry.setIsAtom(true);
        });
    });
}

#endif // USE(BUN_JSC_ADDITIONS)

template<typename T, typename HashTranslator>
static inline Ref<AtomStringImpl> addToStringTable(const T& value)
{
#if USE(BUN_JSC_ADDITIONS)
    if (StringImpl::haveSeveralThreadsCreatedVM()) [[unlikely]]
        return findAmongThreads<T, HashTranslator>(value, IfAbsent::Add).releaseNonNull();
#endif
    return atomStringTable().add<T, HashTranslator>(value);
}

using UTF16Buffer = HashTranslatorCharBuffer<char16_t>;
struct UTF16BufferTranslator {
    NODELETE static unsigned hash(const UTF16Buffer& buf)
    {
        return buf.hash;
    }

    NODELETE static bool equal(AtomStringTable::StringEntry const& str, const UTF16Buffer& buf)
    {
        return WTF::equal(str.get(), buf.characters);
    }

    static void translate(AtomStringTable::StringEntry* location, const UTF16Buffer& buf, unsigned hash)
    {
        Ref stringImpl = StringImpl::create8BitIfPossible(buf.characters);
        stringImpl->initializeHashAndIsAtom(hash);
        std::construct_at(location, &stringImpl.leakRef());
    }
};

RefPtr<AtomStringImpl> AtomStringImpl::add(std::span<const char16_t> characters)
{
    if (!characters.data())
        return nullptr;

    if (characters.empty())
        return uncheckedDowncast<AtomStringImpl>(StringImpl::empty());

    UTF16Buffer buffer { characters };
    return addToStringTable<UTF16Buffer, UTF16BufferTranslator>(buffer);
}

RefPtr<AtomStringImpl> AtomStringImpl::add(HashTranslatorCharBuffer<char16_t>& buffer)
{
    if (!buffer.characters.data())
        return nullptr;

    if (buffer.characters.empty())
        return uncheckedDowncast<AtomStringImpl>(StringImpl::empty());

    return addToStringTable<UTF16Buffer, UTF16BufferTranslator>(buffer);
}

struct SubstringLocation {
    SUPPRESS_UNCOUNTED_MEMBER StringImpl* baseString;
    unsigned start;
    unsigned length;
};

struct SubstringTranslator {
    static void translate(AtomStringTable::StringEntry* location, const SubstringLocation& buffer, unsigned hash)
    {
#if USE(BUN_JSC_ADDITIONS)
        // An atom owns its characters (AtomStringImpl::ownsCharacters()): it gets a copy of the part and does not keep
        // the base string.
        Ref stringImpl = buffer.baseString->is8Bit()
            ? StringImpl::create(buffer.baseString->span8().subspan(buffer.start, buffer.length))
            : StringImpl::create8BitIfPossible(buffer.baseString->span16().subspan(buffer.start, buffer.length));
#else
        SUPPRESS_UNCOUNTED_ARG Ref stringImpl = StringImpl::createSubstringSharingImpl(*buffer.baseString, buffer.start, buffer.length);
#endif
        stringImpl->initializeHashAndIsAtom(hash);
        std::construct_at(location, &stringImpl.leakRef());
    }
};

struct SubstringTranslator8 : SubstringTranslator {
    static unsigned hash(const SubstringLocation& buffer)
    {
        return StringHasher::computeHashAndMaskTop8Bits(buffer.baseString->span8().subspan(buffer.start, buffer.length));
    }

    NODELETE static bool equal(AtomStringTable::StringEntry const& string, const SubstringLocation& buffer)
    {
        return WTF::equal(string.get(), buffer.baseString->span8().subspan(buffer.start, buffer.length));
    }
};

struct SubstringTranslator16 : SubstringTranslator {
    static unsigned hash(const SubstringLocation& buffer)
    {
        return StringHasher::computeHashAndMaskTop8Bits(buffer.baseString->span16().subspan(buffer.start, buffer.length));
    }

    NODELETE static bool equal(AtomStringTable::StringEntry const& string, const SubstringLocation& buffer)
    {
        return WTF::equal(string.get(), buffer.baseString->span16().subspan(buffer.start, buffer.length));
    }
};

RefPtr<AtomStringImpl> AtomStringImpl::add(StringImpl* baseString, unsigned start, unsigned length)
{
    if (!baseString)
        return nullptr;

    if (!length || start >= baseString->length())
        return uncheckedDowncast<AtomStringImpl>(StringImpl::empty());

    unsigned maxLength = baseString->length() - start;
    if (length >= maxLength) {
        if (!start)
            return add(baseString);
        length = maxLength;
    }

    SubstringLocation buffer = { baseString, start, length };
    if (baseString->is8Bit())
        return addToStringTable<SubstringLocation, SubstringTranslator8>(buffer);
    return addToStringTable<SubstringLocation, SubstringTranslator16>(buffer);
}
    
using Latin1Buffer = HashTranslatorCharBuffer<Latin1Character>;
struct Latin1BufferTranslator {
    NODELETE static unsigned hash(const Latin1Buffer& buf)
    {
        return buf.hash;
    }

    NODELETE static bool equal(AtomStringTable::StringEntry const& str, const Latin1Buffer& buf)
    {
        return WTF::equal(str.get(), buf.characters);
    }

    static void translate(AtomStringTable::StringEntry* location, const Latin1Buffer& buf, unsigned hash)
    {
        Ref stringImpl = StringImpl::create(buf.characters);
        stringImpl->initializeHashAndIsAtom(hash);
        std::construct_at(location, &stringImpl.leakRef());
    }
};

template<typename CharType>
struct BufferFromStaticDataTranslator {
    using Buffer = HashTranslatorCharBuffer<CharType>;
    NODELETE static unsigned hash(const Buffer& buf)
    {
        return buf.hash;
    }

    NODELETE static bool equal(AtomStringTable::StringEntry const& str, const Buffer& buf)
    {
        return WTF::equal(str.get(), buf.characters);
    }

    static void translate(AtomStringTable::StringEntry* location, const Buffer& buf, unsigned hash)
    {
        Ref stringImpl = StringImpl::createWithoutCopying(buf.characters);
        stringImpl->initializeHashAndIsAtom(hash);
        std::construct_at(location, &stringImpl.leakRef());
    }
};

template<typename CharType>
struct StaticStringAtomBuffer {
    SUPPRESS_UNCOUNTED_MEMBER const StringImpl& staticImpl;
    std::span<const CharType> characters;
    unsigned hash;
};

// Translator that stores a StaticStringImpl directly in the atom table without
// heap-allocating a copy. The StaticStringImpl must have been constructed with
// StringImpl::StringAtom so that isAtom() returns true. This enables global
// atom strings that share the same StringImpl* across all threads.
template<typename CharType>
struct StaticStringAtomTranslator {
    using Buffer = StaticStringAtomBuffer<CharType>;

    NODELETE static unsigned hash(const Buffer& buf)
    {
        return buf.hash;
    }

    NODELETE static bool equal(AtomStringTable::StringEntry const& str, const Buffer& buf)
    {
        return WTF::equal(str.get(), buf.characters);
    }

    NODELETE static void translate(AtomStringTable::StringEntry* location, const Buffer& buf, unsigned)
    {
        std::construct_at(location, const_cast<StringImpl*>(&buf.staticImpl));
    }
};

RefPtr<AtomStringImpl> AtomStringImpl::add(HashTranslatorCharBuffer<Latin1Character>& buffer)
{
    if (!buffer.characters.data())
        return nullptr;

    if (buffer.characters.empty())
        return uncheckedDowncast<AtomStringImpl>(StringImpl::empty());

    return addToStringTable<Latin1Buffer, Latin1BufferTranslator>(buffer);
}

RefPtr<AtomStringImpl> AtomStringImpl::add(std::span<const Latin1Character> characters)
{
    if (!characters.data())
        return nullptr;

    if (characters.empty())
        return uncheckedDowncast<AtomStringImpl>(StringImpl::empty());

    Latin1Buffer buffer { characters };
    return addToStringTable<Latin1Buffer, Latin1BufferTranslator>(buffer);
}

// This may create the atom table and rehash it, but no iterator into the table can outlive its lock: the table is
// private and every function that accesses it returns a reference to the string, never an iterator. Entries are raw
// pointers, so a rehash only frees the table's own buffer, and evicting a dying entry only unlinks it. Nothing is destroyed.
SUPPRESS_NODELETE Ref<AtomStringImpl> AtomStringImpl::addLiteral(std::span<const Latin1Character> characters)
{
    ASSERT(characters.data());
    ASSERT(!characters.empty());

    Latin1Buffer buffer { characters };
    return addToStringTable<Latin1Buffer, BufferFromStaticDataTranslator<Latin1Character>>(buffer);
}

#if USE(BUN_JSC_ADDITIONS)
Ref<AtomStringImpl> AtomStringImpl::addWithoutCopying(HashTranslatorCharBuffer<Latin1Character>& buffer)
{
    ASSERT(isValidPrecomputedHash(buffer.hash));
    if (buffer.characters.empty())
        return *uncheckedDowncast<AtomStringImpl>(StringImpl::empty());
    return addToStringTable<Latin1Buffer, BufferFromStaticDataTranslator<Latin1Character>>(buffer);
}

Ref<AtomStringImpl> AtomStringImpl::addWithoutCopying(HashTranslatorCharBuffer<char16_t>& buffer)
{
    ASSERT(isValidPrecomputedHash(buffer.hash));
    if (buffer.characters.empty())
        return *uncheckedDowncast<AtomStringImpl>(StringImpl::empty());
    return addToStringTable<UTF16Buffer, BufferFromStaticDataTranslator<char16_t>>(buffer);
}

template<typename CharType>
struct ImmortalAtomFromStaticDataTranslator : BufferFromStaticDataTranslator<CharType> {
    static void translate(AtomStringTable::StringEntry* location, const HashTranslatorCharBuffer<CharType>& buffer, unsigned hash)
    {
        BufferFromStaticDataTranslator<CharType>::translate(location, buffer, hash);
        location->get()->setIsImmortal();
    }
};

Ref<AtomStringImpl> AtomStringImpl::addImmortalWithoutCopying(HashTranslatorCharBuffer<Latin1Character>& buffer)
{
    ASSERT(isValidPrecomputedHash(buffer.hash));
    if (buffer.characters.empty())
        return *uncheckedDowncast<AtomStringImpl>(StringImpl::empty());
    return addToStringTable<Latin1Buffer, ImmortalAtomFromStaticDataTranslator<Latin1Character>>(buffer);
}

Ref<AtomStringImpl> AtomStringImpl::addImmortalWithoutCopying(HashTranslatorCharBuffer<char16_t>& buffer)
{
    ASSERT(isValidPrecomputedHash(buffer.hash));
    if (buffer.characters.empty())
        return *uncheckedDowncast<AtomStringImpl>(StringImpl::empty());
    return addToStringTable<UTF16Buffer, ImmortalAtomFromStaticDataTranslator<char16_t>>(buffer);
}
#endif

static Ref<AtomStringImpl> addSymbol(StringImpl& base)
{
    ASSERT(base.length());
    ASSERT(base.isSymbol());

    SubstringLocation buffer = { &base, 0, base.length() };
    if (base.is8Bit())
        return addToStringTable<SubstringLocation, SubstringTranslator8>(buffer);
    return addToStringTable<SubstringLocation, SubstringTranslator16>(buffer);
}

// An atom made from a static string that is not an atom lives as long as the table, and is never counted: the threads
// that use the name write no count that they share. The list is what LeakSanitizer finds the atoms by.
static void holdAtomOfStaticString(StringImpl& atom)
{
    static Lock lock;
    static NeverDestroyed<Vector<Ref<StringImpl>>> atomsOfStaticStrings;
    Locker locker { lock };
    atomsOfStaticStrings->append(atom);
#if USE(BUN_JSC_ADDITIONS)
    atom.setIsImmortal();
#endif
}

template<typename CharType>
struct AtomOfStaticStringTranslator : BufferFromStaticDataTranslator<CharType> {
    static void translate(AtomStringTable::StringEntry* location, const HashTranslatorCharBuffer<CharType>& buf, unsigned hash)
    {
        BufferFromStaticDataTranslator<CharType>::translate(location, buf, hash);
        holdAtomOfStaticString(*location->get());
    }
};

static Ref<AtomStringImpl> addStatic(const StringImpl& base)
{
    ASSERT(base.length());
    RELEASE_ASSERT(base.isStatic());

    // StaticStringImpl with StringAtom: store the static pointer directly in the
    // atom table with no heap allocation. The isAtom() flag is already set at
    // construction time, enabling uncheckedDowncast<AtomStringImpl> and the
    // dynamicDowncast fast path in add(StringImpl&). All threads that register
    // the same StaticStringImpl share the same StringImpl pointer.
    if (base.isAtom()) {
        if (base.is8Bit()) {
            StaticStringAtomBuffer<Latin1Character> buffer { base, base.span8(), base.hash() };
            return addToStringTable<StaticStringAtomBuffer<Latin1Character>, StaticStringAtomTranslator<Latin1Character>>(buffer);
        }
        StaticStringAtomBuffer<char16_t> buffer { base, base.span16(), base.hash() };
        return addToStringTable<StaticStringAtomBuffer<char16_t>, StaticStringAtomTranslator<char16_t>>(buffer);
    }

    if (base.is8Bit()) {
        Latin1Buffer buffer { base.span8(), base.hash() };
        return addToStringTable<Latin1Buffer, AtomOfStaticStringTranslator<Latin1Character>>(buffer);
    }
    UTF16Buffer buffer { base.span16(), base.hash() };
    return addToStringTable<UTF16Buffer, AtomOfStaticStringTranslator<char16_t>>(buffer);
}

RefPtr<AtomStringImpl> AtomStringImpl::add(const StaticStringImpl& string)
{
    ASSERT(static_cast<const StringImpl&>(string).isStatic());
    SUPPRESS_UNCOUNTED_ARG return addStatic(static_cast<const StringImpl&>(string));
}

#if USE(BUN_JSC_ADDITIONS)
// Finds the atom of the text of a string as the table finds it for a string that it can take: by the hash of the string
// and by its characters. Where the table has none, the new atom is not the string. It has a copy of the characters, like
// the atom that Latin1BufferTranslator and UTF16BufferTranslator make of characters.
struct CopyOfStringTranslator {
    static unsigned hash(const StringImpl* string)
    {
        return string->hash();
    }

    NODELETE static bool equal(AtomStringTable::StringEntry const& entry, const StringImpl* string)
    {
        return WTF::equal(entry.get(), string);
    }

    static void translate(AtomStringTable::StringEntry* location, const StringImpl* string, unsigned hash)
    {
        if (string->is8Bit())
            Latin1BufferTranslator::translate(location, Latin1Buffer { string->span8(), hash }, hash);
        else
            UTF16BufferTranslator::translate(location, UTF16Buffer { string->span16(), hash }, hash);
    }
};

// The atom of the text of a string that may not become the atom itself (AtomStringImpl::ownsCharacters()). The string
// stays as it is.
static Ref<AtomStringImpl> addCopyOfCharacters(StringImpl& string)
{
    return addToStringTable<const StringImpl*, CopyOfStringTranslator>(&string);
}
#endif

Ref<AtomStringImpl> AtomStringImpl::addSlowCase(StringImpl& string)
{
    // This check is necessary for null symbols.
    // Their length is zero, but they are not AtomStringImpl.
    if (!string.length())
        return *uncheckedDowncast<AtomStringImpl>(StringImpl::empty());

    if (string.isStatic())
        return addStatic(string);

    if (string.isSymbol())
        return addSymbol(string);

#if USE(BUN_JSC_ADDITIONS)
    if (!ownsCharacters(string)) [[unlikely]]
        return addCopyOfCharacters(string);
    if (haveSeveralThreadsCreatedVM()) [[unlikely]]
        return findExistingAmongThreads(string, IfAbsent::Add).releaseNonNull();
#endif

    return atomStringTable().addExisting(string, [](StringImpl& entry) {
        entry.setIsAtom(true);
    });
}

Ref<AtomStringImpl> AtomStringImpl::addSlowCase(Ref<StringImpl>&& string)
{
    // This check is necessary for null symbols.
    // Their length is zero, but they are not AtomStringImpl.
    if (!string->length())
        return *uncheckedDowncast<AtomStringImpl>(StringImpl::empty());

    if (string->isStatic())
        return addStatic(WTF::move(string));

    if (string->isSymbol())
        return addSymbol(WTF::move(string));

#if USE(BUN_JSC_ADDITIONS)
    if (!ownsCharacters(string.get())) [[unlikely]]
        return addCopyOfCharacters(string.get());
    if (haveSeveralThreadsCreatedVM()) [[unlikely]]
        return findExistingAmongThreads(string.get(), IfAbsent::Add).releaseNonNull();
#endif

    return atomStringTable().addExisting(WTF::move(string), [](StringImpl& entry) {
        entry.setIsAtom(true);
    });
}

#if USE(BUN_JSC_ADDITIONS)
bool AtomStringImpl::hasAtomOfLengthAtLeast(unsigned length)
{
    return atomStringTable().anyLockedTable([&](const AtomStringTable::StringTableImpl& table) {
        for (auto& atom : table) {
            if (atom->length() >= length)
                return true;
        }
        return false;
    });
}
#endif

void AtomStringImpl::remove(AtomStringImpl* string)
{
    ASSERT(string->isAtom());
    atomStringTable().remove(string);
}

RefPtr<AtomStringImpl> AtomStringImpl::lookUpSlowCase(StringImpl& string)
{
    // Another thread sharing the string may have atomized it in place since the caller checked, in which case the table
    // contains the string itself.

    if (!string.length())
        return uncheckedDowncast<AtomStringImpl>(StringImpl::empty());

#if USE(BUN_JSC_ADDITIONS)
    if (haveSeveralThreadsCreatedVM()) [[unlikely]]
        return findExistingAmongThreads(string, IfAbsent::ReturnNull);
#endif
    return atomStringTable().lookUp(string);
}

RefPtr<AtomStringImpl> AtomStringImpl::add(std::span<const char8_t> characters)
{
    if (charactersAreAllASCII(characters))
        return add(byteCast<Latin1Character>(characters));
    auto string = String::fromUTF8(characters);
    if (string.isNull())
        return nullptr;
    return add(string.releaseImpl());
}

RefPtr<AtomStringImpl> AtomStringImpl::fromNumber(int number)
{
    return numberToStringSigned<RefPtr<AtomStringImpl>>(number);
}

RefPtr<AtomStringImpl> AtomStringImpl::fromNumber(unsigned number)
{
    return numberToStringUnsigned<RefPtr<AtomStringImpl>>(number);
}

RefPtr<AtomStringImpl> AtomStringImpl::fromNumber(unsigned long number)
{
    return numberToStringUnsigned<RefPtr<AtomStringImpl>>(number);
}

RefPtr<AtomStringImpl> AtomStringImpl::fromNumber(unsigned long long number)
{
    return numberToStringUnsigned<RefPtr<AtomStringImpl>>(number);
}

RefPtr<AtomStringImpl> AtomStringImpl::fromNumber(float number)
{
    NumberToStringBuffer buffer;
    auto span = numberToStringAndSize(number, buffer);
    return AtomStringImpl::add(byteCast<Latin1Character>(span));
}

RefPtr<AtomStringImpl> AtomStringImpl::fromNumber(double number)
{
    NumberToStringBuffer buffer;
    auto span = numberToStringAndSize(number, buffer);
    return AtomStringImpl::add(byteCast<Latin1Character>(span));
}

RefPtr<AtomStringImpl> AtomStringImpl::fromUTF8(std::span<const char> characters)
{
    return add(byteCast<char8_t>(characters));
}

RefPtr<AtomStringImpl> AtomStringImpl::fromUTF8(const char* characters)
{
    return add(byteCast<char8_t>(unsafeSpan(characters)));
}

RefPtr<AtomStringImpl> AtomStringImpl::lookUp(std::span<const Latin1Character> characters)
{
    Latin1Buffer buffer { characters };
#if USE(BUN_JSC_ADDITIONS)
    if (haveSeveralThreadsCreatedVM()) [[unlikely]]
        return findAmongThreads<Latin1Buffer, Latin1BufferTranslator>(buffer, IfAbsent::ReturnNull);
#endif
    return atomStringTable().lookUp<Latin1Buffer, Latin1BufferTranslator>(buffer);
}

RefPtr<AtomStringImpl> AtomStringImpl::lookUp(std::span<const char16_t> characters)
{
    UTF16Buffer buffer { characters };
#if USE(BUN_JSC_ADDITIONS)
    if (haveSeveralThreadsCreatedVM()) [[unlikely]]
        return findAmongThreads<UTF16Buffer, UTF16BufferTranslator>(buffer, IfAbsent::ReturnNull);
#endif
    return atomStringTable().lookUp<UTF16Buffer, UTF16BufferTranslator>(buffer);
}

#if ASSERT_ENABLED
bool AtomStringImpl::isInAtomStringTable(StringImpl* string)
{
    return atomStringTable().contains(string);
}
#endif

} // namespace WTF
