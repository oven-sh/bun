/*
 * Copyright (C) 2015 Yusuke Suzuki <utatane.tea@gmail.com>.
 * Copyright (C) 2022 Apple Inc. All rights reserved.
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
#include <wtf/text/SymbolRegistry.h>

#include <wtf/NeverDestroyed.h>
#include <wtf/text/SymbolImpl.h>
#include <wtf/text/UniquedStringTable.h>
#include <wtf/text/WTFString.h>

namespace WTF {

using SymbolRegistryTable = UniquedStringTable<RegisteredSymbolImpl>;

static ALWAYS_INLINE SymbolRegistryTable& symbolTable(SymbolRegistry::Type type)
{
    static NeverDestroyed<SymbolRegistryTable> publicTable;
    static NeverDestroyed<SymbolRegistryTable> privateTable;
    return type == SymbolRegistry::Type::Private ? privateTable.get() : publicTable.get();
}

Ref<RegisteredSymbolImpl> SymbolRegistry::createSymbol(StringImpl& key, unsigned hash, SymbolImpl::Flags flags)
{
    return RegisteredSymbolImpl::create(key, hash, flags);
}

template<SymbolRegistry::Type type>
struct RegisteredSymbolTranslator {
    static unsigned hash(const StringImpl* key) { return key->hash(); }
    NODELETE static bool equal(const SymbolRegistryTable::StringEntry& entry, const StringImpl* key)
    {
        return WTF::equal(entry.get(), key);
    }
    static void translate(SymbolRegistryTable::StringEntry* location, const StringImpl* key, unsigned hash)
    {
        Ref symbol = SymbolRegistry::createSymbol(*const_cast<StringImpl*>(key), hash, static_cast<SymbolImpl::Flags>(type));
        std::construct_at(location, &symbol.leakRef());
    }
};

Ref<RegisteredSymbolImpl> SymbolRegistry::symbolForKey(StringImpl& rep)
{
    return symbolTable(Type::Public).add<const StringImpl*, RegisteredSymbolTranslator<Type::Public>>(&rep);
}

Ref<RegisteredSymbolImpl> SymbolRegistry::privateSymbolForKey(StringImpl& rep)
{
    return symbolTable(Type::Private).add<const StringImpl*, RegisteredSymbolTranslator<Type::Private>>(&rep);
}

RefPtr<RegisteredSymbolImpl> SymbolRegistry::lookUp(StringImpl& rep)
{
    return symbolTable(Type::Public).lookUp(rep);
}

RefPtr<RegisteredSymbolImpl> SymbolRegistry::lookUpPrivate(StringImpl& rep)
{
    return symbolTable(Type::Private).lookUp(rep);
}

void SymbolRegistry::remove(RegisteredSymbolImpl& uid)
{
    ASSERT(uid.isRegistered());
    symbolTable(uid.isPrivate() ? Type::Private : Type::Public).remove(&uid);
}

} // namespace WTF
