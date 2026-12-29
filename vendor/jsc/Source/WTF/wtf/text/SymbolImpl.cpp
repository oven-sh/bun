/*
 * Copyright (C) 2016 Yusuke Suzuki <utatane.tea@gmail.com>.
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

#include "config.h"
#include <wtf/text/SymbolImpl.h>

#include <atomic>

#if USE(BUN_JSC_ADDITIONS)
#include <wtf/text/AtomStringImpl.h>
#endif

namespace WTF {

SymbolImpl::SymbolImpl(std::span<const Latin1Character> characters, Ref<StringImpl>&& base, Flags flags)
    : UniquedStringImpl(CreateSymbol, characters)
    , m_owner(&base.leakRef())
    , m_hashForSymbolShiftedWithFlagCount(nextHashForSymbol())
    , m_flags(flags)
{
    static_assert(StringImpl::tailOffset<StringImpl*>() == OBJECT_OFFSETOF(SymbolImpl, m_owner));
}

SymbolImpl::SymbolImpl(std::span<const char16_t> characters, Ref<StringImpl>&& base, Flags flags)
    : UniquedStringImpl(CreateSymbol, characters)
    , m_owner(&base.leakRef())
    , m_hashForSymbolShiftedWithFlagCount(nextHashForSymbol())
    , m_flags(flags)
{
    static_assert(StringImpl::tailOffset<StringImpl*>() == OBJECT_OFFSETOF(SymbolImpl, m_owner));
}

SymbolImpl::SymbolImpl(Flags flags)
    : UniquedStringImpl(CreateSymbol)
    , m_owner(StringImpl::empty())
    , m_hashForSymbolShiftedWithFlagCount(nextHashForSymbol())
    , m_flags(flags | s_flagIsNullSymbol)
{
    m_owner->ref();
    static_assert(StringImpl::tailOffset<StringImpl*>() == OBJECT_OFFSETOF(SymbolImpl, m_owner));
}

IGNORE_CLANG_WARNINGS_BEGIN("missing-noreturn")
// Always destroyed via StringImpl::destroy().
SymbolImpl::~SymbolImpl()
{
    RELEASE_ASSERT_NOT_REACHED();
}
IGNORE_CLANG_WARNINGS_END

PrivateSymbolImpl::PrivateSymbolImpl(std::span<const Latin1Character> characters, Ref<StringImpl>&& base)
    : SymbolImpl(characters, WTF::move(base), s_flagIsPrivate)
{
}

PrivateSymbolImpl::PrivateSymbolImpl(std::span<const char16_t> characters, Ref<StringImpl>&& base)
    : SymbolImpl(characters, WTF::move(base), s_flagIsPrivate)
{
}

RegisteredSymbolImpl::RegisteredSymbolImpl(std::span<const Latin1Character> characters, Ref<StringImpl>&& base, Flags flags)
    : SymbolImpl(characters, WTF::move(base), flags)
{
}

RegisteredSymbolImpl::RegisteredSymbolImpl(std::span<const char16_t> characters, Ref<StringImpl>&& base, Flags flags)
    : SymbolImpl(characters, WTF::move(base), flags)
{
}

// In addition to the normal hash value, store specialized hash value for
// symbolized StringImpl*. And don't use the normal hash value for symbolized
// StringImpl* when they are treated as Identifiers. Unique nature of these
// symbolized StringImpl* keys means that we don't need them to match any other
// string (in fact, that's exactly the oposite of what we want!), and the
// normal hash would lead to lots of conflicts.
unsigned SymbolImpl::nextHashForSymbol()
{
    static std::atomic<unsigned> s_nextHashForSymbol { 0 };
    unsigned nextHash = s_nextHashForSymbol.fetch_add(1u << s_flagCount, std::memory_order_relaxed) + (1u << s_flagCount);
    return nextHash | (1u << 31);
}

Ref<SymbolImpl> SymbolImpl::create(StringImpl& rep)
{
    RefPtr ownerRep = (rep.bufferOwnership() == BufferSubstring) ? rep.substringBuffer() : &rep;
    ASSERT(ownerRep->bufferOwnership() != BufferSubstring);
    if (rep.is8Bit())
        return adoptRef(*new SymbolImpl(rep.span8(), *ownerRep));
    return adoptRef(*new SymbolImpl(rep.span16(), *ownerRep));
}

Ref<SymbolImpl> SymbolImpl::createNullSymbol()
{
    return adoptRef(*new SymbolImpl);
}

Ref<PrivateSymbolImpl> PrivateSymbolImpl::create(StringImpl& rep)
{
    RefPtr ownerRep = (rep.bufferOwnership() == BufferSubstring) ? rep.substringBuffer() : &rep;
    ASSERT(ownerRep->bufferOwnership() != BufferSubstring);
    if (rep.is8Bit())
        return adoptRef(*new PrivateSymbolImpl(rep.span8(), *ownerRep));
    return adoptRef(*new PrivateSymbolImpl(rep.span16(), *ownerRep));
}

Ref<RegisteredSymbolImpl> RegisteredSymbolImpl::create(StringImpl& rep, unsigned hash, Flags flags)
{
    ASSERT(flags & s_flagIsRegistered);
#if USE(BUN_JSC_ADDITIONS)
    // The registries are the process's, like the atom table: a registered symbol lives until the last thread that holds
    // it drops it, and that thread destroys it. So the symbol keeps its key only if the key owns its characters
    // (AtomStringImpl::ownsCharacters()). Of a substring, of another symbol and of an external string it keeps a copy of
    // the characters: not the longer string that they are shared with, and not the memory of an embedder.
    if (!AtomStringImpl::ownsCharacters(rep)) {
        Ref copy = rep.is8Bit() ? StringImpl::create(rep.span8()) : StringImpl::create(rep.span16());
        return create(copy.get(), hash, flags);
    }
#endif
    RefPtr ownerRep = (rep.bufferOwnership() == BufferSubstring) ? rep.substringBuffer() : &rep;
    ASSERT(ownerRep->bufferOwnership() != BufferSubstring);
    Ref symbol = rep.is8Bit()
        ? adoptRef(*new RegisteredSymbolImpl(rep.span8(), *ownerRep, flags))
        : adoptRef(*new RegisteredSymbolImpl(rep.span16(), *ownerRep, flags));
    symbol->setHash(hash);
    // The private registry's symbols are synthetic names never visible to script (the parser's names for computed class
    // members), each the only one in the registry with its contents; so, like a StaticSymbolImpl, one can hash by its
    // contents -- which the registry's lookup just computed -- instead of by creation order. That keeps the iteration
    // order of the parser's variable environments, which reaches generated bytecode, the same in every process.
    if (flags & s_flagIsPrivate)
        symbol->m_hashForSymbolShiftedWithFlagCount = hash << s_flagCount;
    return symbol;
}

} // namespace WTF
