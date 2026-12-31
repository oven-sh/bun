/*
 * Copyright (C) 2026 Apple Inc. All rights reserved.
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
 * THIS SOFTWARE IS PROVIDED BY APPLE INC. AND ITS CONTRIBUTORS ``AS IS''
 * AND ANY EXPRESS OR IMPLIED WARRANTIES, INCLUDING, BUT NOT LIMITED TO,
 * THE IMPLIED WARRANTIES OF MERCHANTABILITY AND FITNESS FOR A PARTICULAR
 * PURPOSE ARE DISCLAIMED. IN NO EVENT SHALL APPLE INC. OR ITS CONTRIBUTORS
 * BE LIABLE FOR ANY DIRECT, INDIRECT, INCIDENTAL, SPECIAL, EXEMPLARY, OR
 * CONSEQUENTIAL DAMAGES (INCLUDING, BUT NOT LIMITED TO, PROCUREMENT OF
 * SUBSTITUTE GOODS OR SERVICES; LOSS OF USE, DATA, OR PROFITS; OR BUSINESS
 * INTERRUPTION) HOWEVER CAUSED AND ON ANY THEORY OF LIABILITY, WHETHER IN
 * CONTRACT, STRICT LIABILITY, OR TORT (INCLUDING NEGLIGENCE OR OTHERWISE)
 * ARISING IN ANY WAY OUT OF THE USE OF THIS SOFTWARE, EVEN IF ADVISED OF
 * THE POSSIBILITY OF SUCH DAMAGE.
 */

#pragma once

#include <JavaScriptCore/Identifier.h>
#include <wtf/text/AtomStrings.h>

// Identifiers for the static atoms in WTF::AtomStrings. The ones for static symbols, Identifiers::<name>Symbol() and
// Identifiers::<name>PrivateName(), are in BuiltinNames.h.
namespace JSC::Identifiers {

inline const Identifier& nullIdentifier() { return Identifier::fromStaticAtom(WTF::nullAtom()); }
inline const Identifier& emptyIdentifier() { return Identifier::fromStaticAtom(WTF::emptyAtom()); }
inline const Identifier& singleCharacterAtom(Latin1Character character) { return Identifier::fromStaticAtom(WTF::AtomStrings::singleCharacterAtom(character)); }

#define JSC_DEFINE_STATIC_ATOM_IDENTIFIER(name) \
    inline const Identifier& name##Atom() { return Identifier::fromStaticAtom(WTF::AtomStrings::name##Atom()); }
WTF_FOR_EACH_STATIC_ATOM_STRING(JSC_DEFINE_STATIC_ATOM_IDENTIFIER)
#undef JSC_DEFINE_STATIC_ATOM_IDENTIFIER

} // namespace JSC::Identifiers
