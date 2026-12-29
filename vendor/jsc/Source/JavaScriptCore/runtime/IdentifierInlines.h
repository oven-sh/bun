/*
 * Copyright (C) 2014-2019 Apple Inc. All rights reserved.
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

#pragma once

#include "CallFrame.h"
#include "Identifier.h"
#include "Symbol.h"
#include "VM.h"
#include <JavaScriptCore/JSString.h>
#include <wtf/text/AtomStrings.h>

namespace JSC  {

inline Identifier::Identifier(std::span<const Latin1Character> string)
    : m_string(add(string))
{
    ASSERT(m_string.impl()->isAtom());
}

inline Identifier::Identifier(std::span<const char16_t> string)
    : m_string(add(string))
{
    ASSERT(m_string.impl()->isAtom());
}

ALWAYS_INLINE Identifier::Identifier(ASCIILiteral literal)
    : m_string(add(literal))
{
    ASSERT(m_string.impl()->isAtom());
}

inline Identifier::Identifier(AtomStringImpl* string)
    : m_string(string)
{
#ifndef NDEBUG
    if (string)
        ASSERT_WITH_MESSAGE(!string->length() || string->isSymbol() || AtomStringImpl::isInAtomStringTable(string), "The atom string is not in the atom string table!");
#endif
}

inline Identifier::Identifier(const AtomString& string)
    : m_string(string)
{
#ifndef NDEBUG
    if (!string.isNull())
        ASSERT_WITH_MESSAGE(!string.length() || string.impl()->isSymbol() || AtomStringImpl::isInAtomStringTable(string.impl()), "The atom string is not in the atom string table!");
#endif
}

inline Identifier::Identifier(const String& string)
    : m_string(add(string.impl()))
{
    ASSERT(m_string.impl()->isAtom());
}

inline Identifier::Identifier(StringImpl* rep)
    : m_string(add(rep))
{
    ASSERT(m_string.impl()->isAtom());
}

inline Ref<AtomStringImpl> Identifier::add(ASCIILiteral literal)
{
    if (literal.length() == 1)
        return *WTF::AtomStrings::singleCharacterAtom(literal.codeUnitAt(0)).impl();
    return AtomStringImpl::add(literal);
}

template <typename T>
Ref<AtomStringImpl> Identifier::add(std::span<const T> string)
{
    if (string.size() == 1) {
        T c = string.front();
        if (canUseSingleCharacterString(c))
            return *WTF::AtomStrings::singleCharacterAtom(static_cast<Latin1Character>(c)).impl();
    }
    if (string.empty())
        return *static_cast<AtomStringImpl*>(StringImpl::empty());

    return AtomStringImpl::add(string).releaseNonNull();
}

inline Ref<AtomStringImpl> Identifier::add(StringImpl* r)
{
    return AtomStringImpl::add(r).releaseNonNull();
}

inline Identifier Identifier::createLatin1(VM&, std::span<const char16_t> string)
{
    return Identifier(add8(string));
}

SUPPRESS_NODELETE inline Identifier Identifier::fromUid(UniquedStringImpl* uid)
{
    if (!uid)
        return Identifier();
    if (!uid->isSymbol()) {
        ASSERT(uid->isAtom());
        return Identifier(static_cast<AtomStringImpl*>(uid));
    }
    return static_cast<SymbolImpl&>(*uid);
}

SUPPRESS_NODELETE inline Identifier Identifier::fromUid(VM&, UniquedStringImpl* uid)
{
    return fromUid(uid);
}

inline Identifier Identifier::fromUid(const PrivateName& name)
{
    return name.uid();
}

inline Identifier Identifier::fromUid(SymbolImpl& symbol)
{
    return symbol;
}

inline Identifier Identifier::fromString(ASCIILiteral s)
{
    return Identifier(s);
}

ALWAYS_INLINE Identifier Identifier::fromString(VM&, ASCIILiteral s)
{
    return Identifier(s);
}

inline Identifier Identifier::fromString(VM&, std::span<const Latin1Character> s)
{
    return Identifier(s);
}

inline Identifier Identifier::fromString(VM&, std::span<const char16_t> s)
{
    return Identifier(s);
}

inline Identifier Identifier::fromString(VM&, const String& string)
{
    return Identifier(string.impl());
}

inline Identifier Identifier::fromString(VM&, AtomStringImpl* atomStringImpl)
{
    return Identifier(atomStringImpl);
}

inline Identifier Identifier::fromString(VM&, Ref<AtomStringImpl>&& atomStringImpl)
{
    return Identifier(WTF::move(atomStringImpl));
}

inline Identifier Identifier::fromString(VM&, const AtomString& atomString)
{
    return Identifier(atomString);
}

inline Identifier Identifier::fromString(VM&, SymbolImpl* symbolImpl)
{
    return Identifier(static_cast<StringImpl*>(symbolImpl));
}

inline JSValue identifierToJSValue(VM& vm, const Identifier& identifier)
{
    if (identifier.isSymbol())
        return Symbol::create(vm, static_cast<SymbolImpl&>(*identifier.impl()));
    return jsString(vm, identifier.string().impl());
}

inline JSValue identifierToSafePublicJSValue(VM& vm, const Identifier& identifier) 
{
    if (identifier.isSymbol() && !identifier.isPrivateName())
        return Symbol::create(vm, static_cast<SymbolImpl&>(*identifier.impl()));
    return jsString(vm, identifier.string().impl());
}

} // namespace JSC
