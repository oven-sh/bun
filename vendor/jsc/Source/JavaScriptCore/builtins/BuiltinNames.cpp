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

#include "AOTEngineNames.h"
#include "IdentifierInlines.h"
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

} // namespace Symbols

#define INITIALIZE_BUILTIN_FUNCTION_NAMES_IN_JSC(name) , m_##name(AOT::identifierOfEngineName(vm, AOT::EngineName::BuiltinFunction_##name, #name ""_s))
#define INITIALIZE_PRIVATE_IDENTIFIER_NAMES_IN_JSC(name) , m_##name(AOT::identifierOfEngineName(vm, AOT::EngineName::PrivateIdentifier_##name, #name ""_s))
#define INITIALIZE_BUILTIN_SYMBOLS_IN_JSC(name) \
    , m_##name##Symbol(JSC::Identifier::fromUid(vm, &static_cast<SymbolImpl&>(JSC::Symbols::name##Symbol))) \
    , m_##name##SymbolPrivateIdentifier(AOT::identifierOfEngineName(vm, AOT::EngineName::WellKnownSymbol_##name, #name ""_s))

#define ADDRESS_OF_PRIVATE_NAME(name) &JSC::Symbols::name##PrivateName,

#define INITIALIZE_WELL_KNOWN_SYMBOL_PUBLIC_TO_PRIVATE_ENTRY(name) \
    do { \
        SymbolImpl* symbol = static_cast<SymbolImpl*>(m_##name##Symbol.impl()); \
        m_wellKnownSymbolsMap.add(m_##name##SymbolPrivateIdentifier.impl(), symbol); \
    } while (0);

WTF_MAKE_TZONE_ALLOCATED_IMPL(BuiltinNames);

// We treat the dollarVM name as a special case below for $vm (because CommonIdentifiers does not
// yet support the $ character).
BuiltinNames::BuiltinNames(VM& vm, CommonIdentifiers* commonIdentifiers)
    : m_emptyIdentifier(commonIdentifiers->emptyIdentifier)
    JSC_FOREACH_BUILTIN_FUNCTION_NAME(INITIALIZE_BUILTIN_FUNCTION_NAMES_IN_JSC)
    JSC_COMMON_PRIVATE_IDENTIFIERS_EACH_PROPERTY_NAME(INITIALIZE_PRIVATE_IDENTIFIER_NAMES_IN_JSC)
    JSC_COMMON_PRIVATE_IDENTIFIERS_EACH_WELL_KNOWN_SYMBOL(INITIALIZE_BUILTIN_SYMBOLS_IN_JSC)
    , m_dollarVMName(Identifier::fromString(vm, "$vm"_s))
    , m_dollarVMPrivateName(Identifier::fromUid(vm, &static_cast<SymbolImpl&>(Symbols::dollarVMPrivateName)))
    , m_polyProtoPrivateName(Identifier::fromUid(vm, &static_cast<SymbolImpl&>(Symbols::polyProtoPrivateName)))
    , m_stackPrivateName(Identifier::fromUid(vm, &static_cast<SymbolImpl&>(Symbols::stackPrivateName)))
{
    // Pre-size so the set does not rehash repeatedly while it fills. It holds JSC's own private
    // names and well-known symbols, plus whatever the embedder appends through appendExternalName -
    // WebCore adds about 750 of them, which is what dominates the final size.
    // Reserved here and not when the sets are filled, because allocating may fail by then.
    m_privateNameSet.reserveInitialCapacity(1024);
    m_wellKnownSymbolsMap.reserveInitialCapacity(32);
}

void BuiltinNames::fillSets() const
{
    ASSERT(!m_hasFilledSets);
    static SymbolImpl::StaticSymbolImpl* const privateNames[] = {
        JSC_FOREACH_BUILTIN_FUNCTION_NAME(ADDRESS_OF_PRIVATE_NAME)
        JSC_COMMON_PRIVATE_IDENTIFIERS_EACH_PROPERTY_NAME(ADDRESS_OF_PRIVATE_NAME)
    };
    for (SymbolImpl::StaticSymbolImpl* name : privateNames) {
        SymbolImpl* symbol = &static_cast<SymbolImpl&>(*name);
        checkPublicToPrivateMapConsistency(symbol);
        m_privateNameSet.add(symbol);
    }
    JSC_COMMON_PRIVATE_IDENTIFIERS_EACH_WELL_KNOWN_SYMBOL(INITIALIZE_WELL_KNOWN_SYMBOL_PUBLIC_TO_PRIVATE_ENTRY)
    m_privateNameSet.add(static_cast<SymbolImpl*>(m_dollarVMPrivateName.impl()));
    for (auto& name : std::exchange(m_externalPrivateNames, { })) {
        checkPublicToPrivateMapConsistency(name.ptr());
        m_privateNameSet.add(name.ptr());
    }
    m_hasFilledSets = true;
}

#undef INITIALIZE_BUILTIN_FUNCTION_NAMES_IN_JSC
#undef INITIALIZE_PRIVATE_IDENTIFIER_NAMES_IN_JSC
#undef INITIALIZE_BUILTIN_SYMBOLS_IN_JSC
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

PrivateSymbolImpl* BuiltinNames::lookUpPrivateName(std::span<const Latin1Character> characters) const
{
    Latin1Buffer buffer { characters };
    return lookUpPrivateNameImpl(privateNameSet(), buffer);
}

PrivateSymbolImpl* BuiltinNames::lookUpPrivateName(std::span<const char16_t> characters) const
{
    UTF16Buffer buffer { characters };
    return lookUpPrivateNameImpl(privateNameSet(), buffer);
}

PrivateSymbolImpl* BuiltinNames::lookUpPrivateName(const String& string) const
{
    if (string.is8Bit()) {
        Latin1Buffer buffer { string.span8(), string.hash() };
        return lookUpPrivateNameImpl(privateNameSet(), buffer);
    }
    UTF16Buffer buffer { string.span16(), string.hash() };
    return lookUpPrivateNameImpl(privateNameSet(), buffer);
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
