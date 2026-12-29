/*
 * Copyright (C) 2017 Yusuke Suzuki <utatane.tea@gmail.com>.
 * Copyright (C) 2019-2023 Apple Inc. All rights reserved.
 *
 * Redistribution and use in source and binary forms, with or without
 * modification, are permitted provided that the following conditions
 * are met:
 * 1. Redistributions of source code must retain the above copyright
 *    notice, this list of conditions and the following disclaimer.
 * 2. Redistributions in binary form must reproduce the above copyright
 *    notice, this list of conditions and the following disclaimer in the
 *    documentation and/or other materials provided with the distribution.
 *
 * THIS SOFTWARE IS PROVIDED BY APPLE INC. ``AS IS'' AND ANY
 * EXPRESS OR IMPLIED WARRANTIES, INCLUDING, BUT NOT LIMITED TO, THE
 * IMPLIED WARRANTIES OF MERCHANTABILITY AND FITNESS FOR A PARTICULAR
 * PURPOSE ARE DISCLAIMED.  IN NO EVENT SHALL APPLE INC. OR
 * CONTRIBUTORS BE LIABLE FOR ANY DIRECT, INDIRECT, INCIDENTAL, SPECIAL,
 * EXEMPLARY, OR CONSEQUENTIAL DAMAGES (INCLUDING, BUT NOT LIMITED TO,
 * PROCUREMENT OF SUBSTITUTE GOODS OR SERVICES; LOSS OF USE, DATA, OR
 * PROFITS; OR BUSINESS INTERRUPTION) HOWEVER CAUSED AND ON ANY THEORY
 * OF LIABILITY, WHETHER IN CONTRACT, STRICT LIABILITY, OR TORT
 * (INCLUDING NEGLIGENCE OR OTHERWISE) ARISING IN ANY WAY OUT OF THE USE
 * OF THIS SOFTWARE, EVEN IF ADVISED OF THE POSSIBILITY OF SUCH DAMAGE.
 */

#include "config.h"
#include "BuiltinNames.h"

#include "IdentifierInlines.h"
#include <wtf/NeverDestroyed.h>
#include <wtf/TZoneMallocInlines.h>

namespace JSC {
namespace Symbols {

#define INITIALIZE_BUILTIN_STATIC_SYMBOLS(name) SymbolImpl::StaticSymbolImpl name##Symbol { "Symbol." #name };
JSC_COMMON_PRIVATE_IDENTIFIERS_EACH_WELL_KNOWN_SYMBOL(INITIALIZE_BUILTIN_STATIC_SYMBOLS)
#undef INITIALIZE_BUILTIN_STATIC_SYMBOLS

#define INITIALIZE_BUILTIN_PRIVATE_NAMES(name) SymbolImpl::StaticSymbolImpl name##PrivateName { #name, SymbolImpl::s_flagIsPrivate };
JSC_FOREACH_BUILTIN_FUNCTION_NAME(INITIALIZE_BUILTIN_PRIVATE_NAMES)
JSC_COMMON_PRIVATE_IDENTIFIERS_EACH_PROPERTY_NAME(INITIALIZE_BUILTIN_PRIVATE_NAMES)
#undef INITIALIZE_BUILTIN_PRIVATE_NAMES

SymbolImpl::StaticSymbolImpl dollarVMPrivateName { "$vm", SymbolImpl::s_flagIsPrivate };
SymbolImpl::StaticSymbolImpl polyProtoPrivateName { "PolyProto", SymbolImpl::s_flagIsPrivate };
SymbolImpl::StaticSymbolImpl stackPrivateName { "stack", SymbolImpl::s_flagIsPrivate };

#define WELL_KNOWN_SYMBOL_IDENTIFIER(name) { &name##Symbol },
constinit const std::array<StaticSymbolIdentifier, static_cast<unsigned>(WellKnownSymbolIndex::Count)> wellKnownSymbolIdentifiers { {
    JSC_COMMON_PRIVATE_IDENTIFIERS_EACH_WELL_KNOWN_SYMBOL(WELL_KNOWN_SYMBOL_IDENTIFIER)
} };
#undef WELL_KNOWN_SYMBOL_IDENTIFIER

#define PRIVATE_NAME_IDENTIFIER(name) { &name##PrivateName },
constinit const std::array<StaticSymbolIdentifier, static_cast<unsigned>(PrivateNameIndex::Count)> privateNameIdentifiers { {
    JSC_FOREACH_BUILTIN_FUNCTION_NAME(PRIVATE_NAME_IDENTIFIER)
    JSC_COMMON_PRIVATE_IDENTIFIERS_EACH_PROPERTY_NAME(PRIVATE_NAME_IDENTIFIER)
    JSC_PRIVATE_NAMES_WITHOUT_BUILTIN_PUBLIC_NAME(PRIVATE_NAME_IDENTIFIER)
} };
#undef PRIVATE_NAME_IDENTIFIER

} // namespace Symbols

#define ADDRESS_OF_PRIVATE_NAME(name) &JSC::Symbols::name##PrivateName,

#define INITIALIZE_WELL_KNOWN_SYMBOL_PUBLIC_TO_PRIVATE_ENTRY(name) \
    m_wellKnownSymbolsMap.add(Identifiers::name##Atom().impl(), &static_cast<SymbolImpl&>(JSC::Symbols::name##Symbol));

WTF_MAKE_TZONE_ALLOCATED_IMPL(BuiltinNames);

#if USE(BUN_JSC_ADDITIONS)
BuiltinNames::BuiltinNames()
{
    // Allocated here and not when they are filled, because allocating may fail by then. Each has room for twice its
    // entries: an add into a table of this kind moves a run of entries when the table is nearly full.
    m_privateNameSet.reserveInitialCapacity(2 * static_cast<unsigned>(Symbols::PrivateNameIndex::Count));
    m_wellKnownSymbolsMap.reserveInitialCapacity(2 * static_cast<unsigned>(Symbols::WellKnownSymbolIndex::Count));
}

// The body is that of upstream's constructor.
void BuiltinNames::fillSets() const
{
    Locker locker { m_fillLock };
    if (m_hasFilledSets.load(std::memory_order_relaxed))
        return;
    unsigned capacityOfSet = m_privateNameSet.capacity();
    unsigned capacityOfMap = m_wellKnownSymbolsMap.capacity();
#else
BuiltinNames::BuiltinNames()
{
#endif
    static SymbolImpl::StaticSymbolImpl* const privateNames[] = {
        JSC_FOREACH_BUILTIN_FUNCTION_NAME(ADDRESS_OF_PRIVATE_NAME)
        JSC_COMMON_PRIVATE_IDENTIFIERS_EACH_PROPERTY_NAME(ADDRESS_OF_PRIVATE_NAME)
    };
    for (SymbolImpl::StaticSymbolImpl* name : privateNames) {
        SymbolImpl* symbol = &static_cast<SymbolImpl&>(*name);
        checkPublicToPrivateMapConsistency(m_privateNameSet, symbol);
        m_privateNameSet.add(symbol);
    }
    JSC_COMMON_PRIVATE_IDENTIFIERS_EACH_WELL_KNOWN_SYMBOL(INITIALIZE_WELL_KNOWN_SYMBOL_PUBLIC_TO_PRIVATE_ENTRY)
    m_privateNameSet.add(&static_cast<SymbolImpl&>(Symbols::dollarVMPrivateName));
#if USE(BUN_JSC_ADDITIONS)
    // A table that grew here has lost its reserve in the constructor, and then every fill pays for the growth.
    RELEASE_ASSERT(m_privateNameSet.capacity() == capacityOfSet && m_wellKnownSymbolsMap.capacity() == capacityOfMap);
    RELEASE_ASSERT(m_privateNameSet.capacity() >= 2 * m_privateNameSet.size());
    if (m_externalSet)
        fillExternalSet();
    m_hasFilledSets.store(true, std::memory_order_release);
#endif
}

#if USE(BUN_JSC_ADDITIONS)
void BuiltinNames::registerExternalNames(PrivateNameSet& set, std::span<SymbolImpl::StaticSymbolImpl* const> names) const
{
    Locker locker { m_fillLock };
    RELEASE_ASSERT(!m_externalSet);
    m_externalSet = &set;
    m_externalNames = names;
    if (m_hasFilledSets.load(std::memory_order_relaxed))
        fillExternalSet();
}

void BuiltinNames::fillExternalSet() const
{
    unsigned capacity = m_externalSet->capacity();
    for (SymbolImpl::StaticSymbolImpl* name : m_externalNames) {
        SymbolImpl* symbol = &static_cast<SymbolImpl&>(*name);
        checkPublicToPrivateMapConsistency(m_privateNameSet, symbol);
        checkPublicToPrivateMapConsistency(*m_externalSet, symbol);
        m_externalSet->add(symbol);
    }
    RELEASE_ASSERT(m_externalSet->capacity() == capacity);
}
#endif

const BuiltinNames& BuiltinNames::singleton()
{
    static NeverDestroyed<const BuiltinNames> builtinNames;
    return builtinNames;
}

#undef ADDRESS_OF_PRIVATE_NAME
#undef INITIALIZE_WELL_KNOWN_SYMBOL_PUBLIC_TO_PRIVATE_ENTRY


using Latin1Buffer = WTF::HashTranslatorCharBuffer<Latin1Character>;
using UTF16Buffer = WTF::HashTranslatorCharBuffer<char16_t>;

template<typename CharacterType>
struct CharBufferSeacher {
    using Buffer = WTF::HashTranslatorCharBuffer<CharacterType>;
    NODELETE static unsigned hash(const Buffer& buf)
    {
        return buf.hash;
    }

    NODELETE static bool equal(const String& str, const Buffer& buf)
    {
        return WTF::equal(str.impl(), buf.characters);
    }
};

template<typename CharacterType>
static PrivateSymbolImpl* lookUpPrivateNameImpl(const BuiltinNames::PrivateNameSet& set, const WTF::HashTranslatorCharBuffer<CharacterType>& buffer)
{
    auto iterator = set.find<CharBufferSeacher<CharacterType>>(buffer);
    if (iterator == set.end())
        return nullptr;
    StringImpl* impl = iterator->impl();
    ASSERT(impl->isSymbol());
    SymbolImpl* symbol = static_cast<SymbolImpl*>(impl);
    ASSERT(symbol->isPrivate());
    return static_cast<PrivateSymbolImpl*>(symbol);
}

template<typename CharacterType>
static SymbolImpl* lookUpWellKnownSymbolImpl(const BuiltinNames::WellKnownSymbolMap& map, const WTF::HashTranslatorCharBuffer<CharacterType>& buffer)
{
    auto iterator = map.find<CharBufferSeacher<CharacterType>>(buffer);
    if (iterator == map.end())
        return nullptr;
    return iterator->value;
}

PrivateSymbolImpl* BuiltinNames::lookUpPrivateName(const PrivateNameSet& set, std::span<const Latin1Character> characters)
{
    Latin1Buffer buffer { characters };
    return lookUpPrivateNameImpl(set, buffer);
}

PrivateSymbolImpl* BuiltinNames::lookUpPrivateName(const PrivateNameSet& set, std::span<const char16_t> characters)
{
    UTF16Buffer buffer { characters };
    return lookUpPrivateNameImpl(set, buffer);
}

PrivateSymbolImpl* BuiltinNames::lookUpPrivateName(const PrivateNameSet& set, const String& string)
{
    if (string.is8Bit()) {
        Latin1Buffer buffer { string.span8(), string.hash() };
        return lookUpPrivateNameImpl(set, buffer);
    }
    UTF16Buffer buffer { string.span16(), string.hash() };
    return lookUpPrivateNameImpl(set, buffer);
}

SymbolImpl* BuiltinNames::lookUpWellKnownSymbol(std::span<const Latin1Character> characters) const
{
    Latin1Buffer buffer { characters };
    return lookUpWellKnownSymbolImpl(wellKnownSymbolsMap(), buffer);
}

SymbolImpl* BuiltinNames::lookUpWellKnownSymbol(std::span<const char16_t> characters) const
{
    UTF16Buffer buffer { characters };
    return lookUpWellKnownSymbolImpl(wellKnownSymbolsMap(), buffer);
}

SymbolImpl* BuiltinNames::lookUpWellKnownSymbol(const String& string) const
{
    if (string.is8Bit()) {
        Latin1Buffer buffer { string.span8(), string.hash() };
        return lookUpWellKnownSymbolImpl(wellKnownSymbolsMap(), buffer);
    }
    UTF16Buffer buffer { string.span16(), string.hash() };
    return lookUpWellKnownSymbolImpl(wellKnownSymbolsMap(), buffer);
}

} // namespace JSC
