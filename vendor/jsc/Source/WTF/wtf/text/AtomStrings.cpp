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

#include "config.h"
#include <wtf/text/AtomStrings.h>

#include "AtomStringsData.h"
#include <wtf/text/AtomStringTable.h>

namespace WTF {

// Every way into the table goes through its construction, so no atom can be created at runtime with the same
// characters as a static atom before the static one is in the table.
#if USE(BUN_JSC_ADDITIONS)
// Each atom goes into the shard of its hash, and the table of a shard is allocated once, for the atoms that it gets. The
// tables are not locked: no other thread can reach a table that is being constructed.
template<> AtomStringTable::StripedUniquedStringTable()
{
    std::array<unsigned, shardCount> countOfShard { };
    for (auto& atom : AtomStrings::data.atoms)
        ++countOfShard[shardIndexForHash(static_cast<StringImpl&>(*atom.m_pointer).existingHash())];
    for (unsigned index = 0; index < shardCount; ++index)
        m_shards[index].table.m_table.reserveInitialCapacity(countOfShard[index]);
    for (auto& atom : AtomStrings::data.atoms) {
        StringImpl& string = static_cast<StringImpl&>(*atom.m_pointer);
        shardForHash(string.existingHash()).m_table.addAssumingAbsent(StringEntry { &string });
    }
}
#else
template<> AtomStringTable::UniquedStringTable()
{
    m_table.reserveInitialCapacity(AtomStrings::count);
    for (auto& atom : AtomStrings::data.atoms)
        m_table.addAssumingAbsent(StringEntry { &static_cast<StringImpl&>(*atom.m_pointer) });
}
#endif

} // namespace WTF
