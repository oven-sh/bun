/*
 * Copyright (C) 2004-2026 Apple Inc. All rights reserved.
 * Copyright (C) 2010 Patrick Gansterer <paroga@paroga.com>
 * Copyright (C) 2012 Google Inc. All rights reserved.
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

#include <array>
#include <wtf/CompactPtr.h>
#include <wtf/HashSet.h>
#include <wtf/Lock.h>
#include <wtf/Packed.h>
#include <wtf/text/StringHash.h>
#include <wtf/text/StringImpl.h>

namespace WTF {

class AtomStringImpl;

template<typename ImplType>
class UniquedStringTable {
    WTF_DEPRECATED_MAKE_FAST_ALLOCATED(UniquedStringTable);
    WTF_MAKE_NONCOPYABLE(UniquedStringTable);
public:
    UniquedStringTable() { }

    // If CompactPtr is 32bit, it is more efficient than PackedPtr (6 bytes).
    // We select underlying implementation based on CompactPtr's efficacy.
    using StringEntry = std::conditional_t<CompactPtrTraits<StringImpl>::is32Bit, CompactPtr<StringImpl>, PackedPtr<StringImpl>>;
    using StringTableImpl = HashSet<StringEntry>;

    template<typename T, typename HashTranslator>
    Ref<ImplType> add(const T& value)
    {
        Locker locker { m_lock };
        while (true) {
            auto addResult = m_table.template add<HashTranslator>(value);
            if (addResult.isNewEntry)
                return adoptRef(uncheckedDowncast<ImplType>(*addResult.iterator->get()));
            if (RefPtr entry = tryRefEntry(*addResult.iterator->get())) [[likely]]
                return entry.releaseNonNull();
            evictDyingEntry(addResult.iterator);
        }
    }

    template<typename OnNewEntry>
    Ref<ImplType> addExisting(StringImpl& string, NOESCAPE const OnNewEntry& onNewEntry)
    {
        return addExistingImpl(string, onNewEntry, [&] {
            return Ref { uncheckedDowncast<ImplType>(string) };
        });
    }

    template<typename OnNewEntry>
    Ref<ImplType> addExisting(Ref<StringImpl>&& string, NOESCAPE const OnNewEntry& onNewEntry)
    {
        return addExistingImpl(string.get(), onNewEntry, [&] {
            return uncheckedDowncast<ImplType>(WTF::move(string));
        });
    }

    template<typename T, typename HashTranslator>
    RefPtr<ImplType> lookUp(const T& value)
    {
        Locker locker { m_lock };
        auto iterator = m_table.template find<HashTranslator>(value);
        if (iterator != m_table.end())
            return tryRefEntry(*iterator->get());
        return nullptr;
    }

    RefPtr<ImplType> lookUp(StringImpl& string)
    {
        Locker locker { m_lock };
        auto iterator = m_table.template find<StringLookupHashTranslator>(&string);
        if constexpr (std::is_same_v<ImplType, AtomStringImpl>)
            ASSERT(!string.isAtom() || (iterator != m_table.end() && iterator->get() == &string));
        if (iterator != m_table.end())
            return tryRefEntry(*iterator->get());
        return nullptr;
    }

    void remove(ImplType* string)
    {
        ASSERT(string->hasHash());
        // Match by pointer identity: evictDyingEntry() may have already removed this entry and allowed a new one with the same characters to take its place.
        struct RemovalHashTranslator {
            static unsigned hash(const StringImpl* key) { return key->existingHash(); }
            NODELETE static bool equal(const StringEntry& a, const StringImpl* b) { return a == b; }
        };

        Locker locker { m_lock };
        auto iterator = m_table.template find<RemovalHashTranslator>(string);
        m_table.remove(iterator);
    }

#if USE(BUN_JSC_ADDITIONS)
    // The shards of a StripedUniquedStringTable (below) are tables of this class. It fills them when it is constructed,
    // and it walks them under their locks.
    template<typename, unsigned> friend class StripedUniquedStringTable;
#endif

#if ASSERT_ENABLED
    bool contains(StringImpl* string)
    {
        Locker locker { m_lock };
        return m_table.template find<StringLookupHashTranslator>(string) != m_table.end();
    }
#endif

private:
    // Use a translator instead of m_table.find(&string) so transient lookup keys are not encoded into
    // CompactPtr<StringImpl>. Non-compact pointers (e.g. StaticStringImpl) would otherwise permanently
    // consume slots in the bounded OutsizedCompactPtr table.
    struct StringLookupHashTranslator {
        static unsigned hash(const StringImpl* key) { return key->hash(); }
        NODELETE static bool equal(const StringEntry& a, const StringImpl* b) { return WTF::equal(a.get(), b); }
    };

    template<typename OnNewEntry, typename TakeNewEntry>
    Ref<ImplType> addExistingImpl(StringImpl& string, NOESCAPE const OnNewEntry& onNewEntry, NOESCAPE const TakeNewEntry& takeNewEntry)
    {
        Locker locker { m_lock };
        while (true) {
            auto addResult = m_table.add(&string);
            if constexpr (std::is_same_v<ImplType, AtomStringImpl>)
                ASSERT(!string.isAtom() || addResult.iterator->get() == &string);
            if (addResult.isNewEntry) {
                ASSERT(addResult.iterator->get() == &string);
                onNewEntry(string);
                return takeNewEntry();
            }
            if (RefPtr entry = tryRefEntry(*addResult.iterator->get())) [[likely]]
                return entry.releaseNonNull();
            evictDyingEntry(addResult.iterator);
        }
    }

    // Another thread can drop an entry's last reference before taking m_lock in remove().
    static ALWAYS_INLINE RefPtr<ImplType> tryRefEntry(StringImpl& entry)
    {
        if (!entry.tryRef()) [[unlikely]]
            return nullptr;
        return adoptRef(uncheckedDowncast<ImplType>(entry));
    }

    NEVER_INLINE void evictDyingEntry(decltype(StringTableImpl::AddResult::iterator) iterator) WTF_REQUIRES_LOCK(m_lock)
    {
        ASSERT(!iterator->get()->hasAtLeastOneRef());
        m_table.remove(typename StringTableImpl::iterator(iterator));
    }

    Lock m_lock;
    StringTableImpl m_table WTF_GUARDED_BY_LOCK(m_lock);
};

#if USE(BUN_JSC_ADDITIONS)

// 2^shardCountLog2 tables, each with a lock of its own. A string is in the table that the top bits of its hash name, so
// threads that add, look up and remove different strings seldom wait for each other. The functions are those of
// UniquedStringTable and answer as they do there. Each takes the hash of its string before any lock, and then the lock of
// one shard: an entry is removed from the shard that it was added to, and no thread ever holds two of the locks.
template<typename ImplType, unsigned shardCountLog2>
class StripedUniquedStringTable {
    WTF_DEPRECATED_MAKE_FAST_ALLOCATED(StripedUniquedStringTable);
    WTF_MAKE_NONCOPYABLE(StripedUniquedStringTable);
public:
    using Table = UniquedStringTable<ImplType>;
    using StringEntry = typename Table::StringEntry;
    using StringTableImpl = typename Table::StringTableImpl;

    static constexpr unsigned shardCount = 1u << shardCountLog2;

    // A table takes the index of a string from the low bits of its hash, and the status byte from the 7 bits above the
    // index. The top bits are the last that the table of a shard comes to use as it grows.
    static constexpr unsigned shardIndexForHash(unsigned hash)
    {
        // Masked: a hash that a caller read from a file can have bits above those of a hash.
        return (hash >> (hashBits - shardCountLog2)) & (shardCount - 1);
    }

    StripedUniquedStringTable() { }

    template<typename T, typename HashTranslator>
    Ref<ImplType> add(const T& value)
    {
        Hashed<T> key { value, HashTranslator::hash(value) };
        return shardForHash(key.hash).template add<Hashed<T>, HashedTranslator<T, HashTranslator>>(key);
    }

    template<typename OnNewEntry>
    Ref<ImplType> addExisting(StringImpl& string, NOESCAPE const OnNewEntry& onNewEntry)
    {
        return shardForHash(string.hash()).addExisting(string, onNewEntry);
    }

    template<typename OnNewEntry>
    Ref<ImplType> addExisting(Ref<StringImpl>&& string, NOESCAPE const OnNewEntry& onNewEntry)
    {
        Table& shard = shardForHash(string->hash());
        return shard.addExisting(WTF::move(string), onNewEntry);
    }

    template<typename T, typename HashTranslator>
    RefPtr<ImplType> lookUp(const T& value)
    {
        Hashed<T> key { value, HashTranslator::hash(value) };
        return shardForHash(key.hash).template lookUp<Hashed<T>, HashedTranslator<T, HashTranslator>>(key);
    }

    RefPtr<ImplType> lookUp(StringImpl& string)
    {
        return shardForHash(string.hash()).lookUp(string);
    }

    void remove(ImplType* string)
    {
        shardForHash(string->existingHash()).remove(string);
    }

    // Whether the functor returns true for the table of a shard. It gets the tables to read, in the order of their
    // indices, each under its lock, and one lock is held at a time: what it sees is not one moment of the whole table.
    // A string that is in the table from before the call until after it is in the table that the functor gets for its
    // shard. No iterator and no entry of a table may leave the functor.
    template<typename Functor>
    bool anyLockedTable(NOESCAPE const Functor& functor)
    {
        for (auto& shard : m_shards) {
            Table& table = shard.table;
            Locker locker { table.m_lock };
            const StringTableImpl& entries = table.m_table;
            if (functor(entries))
                return true;
        }
        return false;
    }

#if ASSERT_ENABLED
    bool contains(StringImpl* string)
    {
        return shardForHash(string->hash()).contains(string);
    }
#endif

private:
    static constexpr unsigned hashBits = sizeof(unsigned) * 8 - StringHasher::flagCount;
    static_assert(shardCountLog2 <= hashBits);

    // What a caller adds or looks up, with the hash that chose the shard. The table of the shard does not compute it again.
    template<typename T>
    struct Hashed {
        const T& value;
        unsigned hash;
    };

    template<typename T, typename HashTranslator>
    struct HashedTranslator {
        NODELETE static unsigned hash(const Hashed<T>& key) { return key.hash; }
        static bool equal(const StringEntry& entry, const Hashed<T>& key) { return HashTranslator::equal(entry, key.value); }
        static void translate(StringEntry* location, const Hashed<T>& key, unsigned hash) { HashTranslator::translate(location, key.value, hash); }
    };

    Table& shardForHash(unsigned hash) { return m_shards[shardIndexForHash(hash)].table; }

    // A shard has cache lines to itself: a thread that takes the lock of one does not take the line of another shard
    // away from the thread that is in it.
#if CPU(ARM64) && OS(DARWIN)
    static constexpr size_t cacheLineSize = 128;
#else
    static constexpr size_t cacheLineSize = 64;
#endif
    struct alignas(cacheLineSize) Shard {
        Table table;
    };

    std::array<Shard, shardCount> m_shards;
};

#endif // USE(BUN_JSC_ADDITIONS)

} // namespace WTF
