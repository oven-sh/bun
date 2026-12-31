/*
 * Copyright (C) 2006-2019 Apple Inc. All rights reserved.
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

#include <wtf/TypeCasts.h>
#include <wtf/text/UniquedStringImpl.h>

namespace WTF {

class AtomStringImpl final : public UniquedStringImpl {
public:
    WTF_EXPORT_PRIVATE static RefPtr<AtomStringImpl> lookUp(std::span<const Latin1Character>);
    WTF_EXPORT_PRIVATE static RefPtr<AtomStringImpl> lookUp(std::span<const char16_t>);
    static RefPtr<AtomStringImpl> lookUp(StringImpl*);

    // Called by ~StringImpl().
    static void remove(AtomStringImpl*);

    WTF_EXPORT_PRIVATE static RefPtr<AtomStringImpl> add(std::span<const Latin1Character>);
    WTF_EXPORT_PRIVATE static RefPtr<AtomStringImpl> add(std::span<const char16_t>);
    ALWAYS_INLINE static RefPtr<AtomStringImpl> add(std::span<const char> characters);

    WTF_EXPORT_PRIVATE static RefPtr<AtomStringImpl> add(HashTranslatorCharBuffer<Latin1Character>&);
    WTF_EXPORT_PRIVATE static RefPtr<AtomStringImpl> add(HashTranslatorCharBuffer<char16_t>&);
#if USE(BUN_JSC_ADDITIONS)
    // Like add(HashTranslatorCharBuffer&), but a new atom aliases the (immortal) characters instead of copying them.
    WTF_EXPORT_PRIVATE static Ref<AtomStringImpl> addWithoutCopying(HashTranslatorCharBuffer<Latin1Character>&);
    WTF_EXPORT_PRIVATE static Ref<AtomStringImpl> addWithoutCopying(HashTranslatorCharBuffer<char16_t>&);
    // Like addWithoutCopying(), for characters that live as long as the process: a new atom is never counted and stays in
    // the table for good, so that threads which use the name write no count that they share.
    WTF_EXPORT_PRIVATE static Ref<AtomStringImpl> addImmortalWithoutCopying(HashTranslatorCharBuffer<Latin1Character>&);
    WTF_EXPORT_PRIVATE static Ref<AtomStringImpl> addImmortalWithoutCopying(HashTranslatorCharBuffer<char16_t>&);
    // A hash read back from a serialized table is only usable (here or in a HashTranslatorCharBuffer) if it is what
    // StringHasher::computeHashAndMaskTop8Bits can return; anything else must be recomputed from the characters.
    static bool isValidPrecomputedHash(unsigned hash) { return hash && !(hash & ~StringHasher::maskHash); }
    // For a fresh (unpublished, non-atom, non-static, non-symbol) string whose characters and StringHasher hash come
    // from the same trusted serialized table: records the hash so neither the atom table nor a later hash() computes
    // it. A hash that does not match the characters makes this string a distinct atom/property key from its equal.
    static void adoptPrecomputedHash(const StringImpl& string, unsigned hash)
    {
        ASSERT(!string.isAtom() && !string.isStatic() && !string.isSymbol());
        ASSERT(isValidPrecomputedHash(hash));
        string.setHash(hash);
    }
#endif

    WTF_EXPORT_PRIVATE static RefPtr<AtomStringImpl> add(StringImpl*, unsigned offset, unsigned length);
    ALWAYS_INLINE static RefPtr<AtomStringImpl> add(StringImpl*);
    ALWAYS_INLINE static RefPtr<AtomStringImpl> add(RefPtr<StringImpl>&&);
    WTF_EXPORT_PRIVATE static RefPtr<AtomStringImpl> add(const StaticStringImpl&);
#if USE(BUN_JSC_ADDITIONS)
    // Whether add() may make this string the atom of its text as it is. The table is the process's: an atom lives until
    // the last thread that holds it drops it, and that thread destroys it. An atom that is a substring would keep the
    // whole string that it shares alive for as long, and one that is an external string would run the free function of
    // its embedder on that thread. So add() gives the text of such a string a new atom with a copy of the characters.
    // A registered symbol keeps its key by the same rule (RegisteredSymbolImpl::create()).
    // A string of StringImpl::createWithoutCopying() counts as owning its characters: nothing frees them, and whoever
    // made the string keeps them for as long as it can be reached, as an atom too.
    // The ownership bits decide alone, so an external string whose characters nothing frees
    // (ExternalStringImpl::createStatic()) gets a copy too. A string that add() does not take never becomes an atom:
    // every add() of it looks its text up in the table, and makes the atom again if nothing has kept it.
    static bool ownsCharacters(const StringImpl& string)
    {
        auto ownership = string.bufferOwnership();
        return ownership == BufferInternal || ownership == BufferOwned;
    }
    // Whether the table has an atom of this length or longer. Walks the whole table, a shard at a time: an atom that the
    // caller holds is seen, one that another thread adds or drops meanwhile may or may not be.
    WTF_EXPORT_PRIVATE static bool hasAtomOfLengthAtLeast(unsigned length);
#endif
    ALWAYS_INLINE static Ref<AtomStringImpl> add(ASCIILiteral);

    // Returns null if the input data contains an invalid UTF-8 sequence.
    WTF_EXPORT_PRIVATE static RefPtr<AtomStringImpl> add(std::span<const char8_t>);

    WTF_EXPORT_PRIVATE static RefPtr<AtomStringImpl> fromNumber(int);
    WTF_EXPORT_PRIVATE static RefPtr<AtomStringImpl> fromNumber(unsigned);
    WTF_EXPORT_PRIVATE static RefPtr<AtomStringImpl> fromNumber(unsigned long);
    WTF_EXPORT_PRIVATE static RefPtr<AtomStringImpl> fromNumber(unsigned long long);
    WTF_EXPORT_PRIVATE static RefPtr<AtomStringImpl> fromNumber(float);
    WTF_EXPORT_PRIVATE static RefPtr<AtomStringImpl> fromNumber(double);

    WTF_EXPORT_PRIVATE static RefPtr<AtomStringImpl> fromUTF8(std::span<const char>);
    WTF_EXPORT_PRIVATE static RefPtr<AtomStringImpl> fromUTF8(const char*);

#if USE(CF)
    WTF_EXPORT_PRIVATE static RefPtr<AtomStringImpl> add(CFStringRef);
#endif

#if ASSERT_ENABLED
    WTF_EXPORT_PRIVATE static bool isInAtomStringTable(StringImpl*);
#endif

private:
    AtomStringImpl() = delete;
    ~AtomStringImpl();

    ALWAYS_INLINE static Ref<AtomStringImpl> add(StringImpl&);
    ALWAYS_INLINE static Ref<AtomStringImpl> add(Ref<StringImpl>&&);
    NODELETE WTF_EXPORT_PRIVATE static Ref<AtomStringImpl> addLiteral(std::span<const Latin1Character>);

    WTF_EXPORT_PRIVATE static Ref<AtomStringImpl> addSlowCase(StringImpl&);
    WTF_EXPORT_PRIVATE static Ref<AtomStringImpl> addSlowCase(Ref<StringImpl>&&);

    WTF_EXPORT_PRIVATE static RefPtr<AtomStringImpl> lookUpSlowCase(StringImpl&);
} DERIVED_CLASS_SWIFT_SHARED_REFERENCE(.ref, .deref);

inline RefPtr<AtomStringImpl> AtomStringImpl::lookUp(StringImpl* string)
{
    if (!string)
        return nullptr;
    if (auto* atom = dynamicDowncast<AtomStringImpl>(*string))
        return atom;
    return lookUpSlowCase(*string);
}

ALWAYS_INLINE RefPtr<AtomStringImpl> AtomStringImpl::add(std::span<const char> characters)
{
    return add(byteCast<Latin1Character>(characters));
}

ALWAYS_INLINE RefPtr<AtomStringImpl> AtomStringImpl::add(StringImpl* string)
{
    if (!string)
        return nullptr;
    return add(*string);
}

ALWAYS_INLINE RefPtr<AtomStringImpl> AtomStringImpl::add(RefPtr<StringImpl>&& string)
{
    if (!string)
        return nullptr;
    return add(string.releaseNonNull());
}

ALWAYS_INLINE Ref<AtomStringImpl> AtomStringImpl::add(ASCIILiteral literal)
{
    return addLiteral(literal.span8());
}

ALWAYS_INLINE Ref<AtomStringImpl> AtomStringImpl::add(StringImpl& string)
{
    if (auto* atom = dynamicDowncast<AtomStringImpl>(string)) {
        ASSERT_WITH_MESSAGE(!string.length() || isInAtomStringTable(&string), "The atom string is not in the atom string table!");
        return *atom;
    }
    return addSlowCase(string);
}

ALWAYS_INLINE Ref<AtomStringImpl> AtomStringImpl::add(Ref<StringImpl>&& string)
{
    if (is<AtomStringImpl>(string)) {
        ASSERT_WITH_MESSAGE(!string->length() || isInAtomStringTable(string.ptr()), "The atom string is not in the atom string table!");
        return uncheckedDowncast<AtomStringImpl>(WTF::move(string));
    }
    return addSlowCase(WTF::move(string));
}

#if ASSERT_ENABLED

// AtomStringImpls created from StaticStringImpl will ASSERT in the generic ValueCheck<T>::checkConsistency,
// as they are not allocated by fastMalloc. We don't currently have any way to detect that case, so we don't
// do any consistency check for AtomStringImpl*.

template<> struct ValueCheck<AtomStringImpl*> {
    static void checkConsistency(const AtomStringImpl*) { }
};

template<> struct ValueCheck<const AtomStringImpl*> {
    static void checkConsistency(const AtomStringImpl*) { }
};

#endif // ASSERT_ENABLED

inline void printInternal(PrintStream& out, const AtomStringImpl* value) { printInternal(out, std::bit_cast<const StringImpl*>(value)); }
inline void printInternal(PrintStream& out, AtomStringImpl* value) { printInternal(out, static_cast<const AtomStringImpl*>(value)); }

inline RefPtr<AtomStringImpl> HashTraits<RefPtr<AtomStringImpl>>::peek(const RefPtr<AtomStringImpl>& value) { return value; }
inline RefPtr<AtomStringImpl> HashTraits<RefPtr<AtomStringImpl>>::peek(AtomStringImpl* value) { return value; }

template<> struct MarkableTraits<RefPtr<AtomStringImpl>> {
    static bool isEmptyValue(const RefPtr<AtomStringImpl>& string) { return !string; }
    static RefPtr<AtomStringImpl> emptyValue() { return nullptr; }
};

struct AtomStringImplHash {
    static unsigned hash(const AtomStringImpl* key) { return key->existingHash(); }
    static unsigned hash(const RefPtr<AtomStringImpl>& key) { return key->existingHash(); }
    static unsigned hash(const Ref<AtomStringImpl>& key) { return key->existingHash(); }

    static bool equal(const AtomStringImpl* a, const AtomStringImpl* b) { return a == b; }
    static bool equal(const RefPtr<AtomStringImpl>& a, const RefPtr<AtomStringImpl>& b) { return a.get() == b.get(); }
    static bool equal(const RefPtr<AtomStringImpl>& a, const AtomStringImpl* b) { return a.get() == b; }
    static bool equal(const AtomStringImpl* a, const RefPtr<AtomStringImpl>& b) { return a == b.get(); }
    static bool equal(const Ref<AtomStringImpl>& a, const Ref<AtomStringImpl>& b) { return a.ptrAllowingHashTableEmptyValue() == b.ptrAllowingHashTableEmptyValue(); }
    static bool equal(const Ref<AtomStringImpl>& a, const AtomStringImpl* b) { return a.ptrAllowingHashTableEmptyValue() == b; }
    static bool equal(const AtomStringImpl* a, const Ref<AtomStringImpl>& b) { return a == b.ptrAllowingHashTableEmptyValue(); }

    static constexpr bool safeToCompareToEmptyOrDeleted = true;
    static constexpr bool hasHashInValue = true;
};

template<typename> struct DefaultHash;
template<> struct DefaultHash<RefPtr<AtomStringImpl>> : AtomStringImplHash { };
template<> struct DefaultHash<Ref<AtomStringImpl>> : AtomStringImplHash { };

inline namespace StringLiterals {

inline RefPtr<AtomStringImpl> operator""_atom(const char* characters, size_t)
{
    return static_cast<RefPtr<AtomStringImpl>>(ASCIILiteral::fromLiteralUnsafe(characters));
}

} // inline StringLiterals

} // namespace WTF

SPECIALIZE_TYPE_TRAITS_BEGIN(WTF::AtomStringImpl) \
    static bool isType(const WTF::StringImpl& string) { return string.isAtom(); } \
SPECIALIZE_TYPE_TRAITS_END()

namespace WTF {

inline ASCIILiteral::operator RefPtr<AtomStringImpl>() const
{
    if (isNull())
        return nullptr;
    if (!length())
        return uncheckedDowncast<AtomStringImpl>(StringImpl::empty());
    return AtomStringImpl::add(*this);
}

} // namespace WTF

using WTF::AtomStringImpl;
