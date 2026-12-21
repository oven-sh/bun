// JavaScript has a key as a Buffer, so that none needs a finalizer and any thread can use or make one.
// The Buffer is encrypted, since the static heap does not wipe what it frees. It starts with a serial number.
#pragma once

#include "Natives.h"

#ifdef HAS_STATIC_TIER

#include <openssl/aes.h>
#include <openssl/rand.h>
#include <wtf/Lock.h>
#include <wtf/UnalignedAccess.h>

namespace Bun::StaticTier::Natives::SealedKeys {

using Serial = uint64_t;

inline Serial serialOf(std::span<const uint8_t> sealed)
{
    RELEASE_ASSERT(sealed.size() >= sizeof(Serial));
    return WTF::unalignedLoad<Serial>(sealed.data());
}

inline Serial nextSerial()
{
    static std::atomic<Serial> count;
    return ++count;
}

// Encrypts or decrypts.
inline void applyCipher(Bytes bytes, Serial serial)
{
    static const auto key = [] {
        uint8_t random[32];
        RAND_bytes(random, sizeof random);
        AES_KEY expanded;
        AES_set_encrypt_key(random, 8 * sizeof random, &expanded);
        return expanded;
    }();
    // Only the second half of the counter counts.
    uint8_t counter[AES_BLOCK_SIZE] {}, lastBlock[AES_BLOCK_SIZE] {};
    WTF::unalignedStore<Serial>(counter, serial);
    unsigned used = 0;
    AES_ctr128_encrypt(bytes.data(), bytes.data(), bytes.size(), &key, counter, lastBlock, &used);
}

template<typename Facts> Buffer seal(std::span<const uint8_t> material, const Facts& facts)
{
    Serial serial = nextSerial();
    Buffer sealed;
    sealed.reserveInitialCapacity(sizeof serial + material.size() + sizeof facts);
    sealed.append(asByteSpan(serial));
    sealed.append(material);
    sealed.append(asByteSpan(facts));
    applyCipher(sealed.mutableSpan().subspan(sizeof serial), serial);
    return sealed;
}

template<typename Facts> std::pair<Buffer, Facts> unseal(std::span<const uint8_t> sealed)
{
    RELEASE_ASSERT(sealed.size() >= sizeof(Serial) + sizeof(Facts));
    Buffer material(sealed.subspan(sizeof(Serial)));
    applyCipher(material.mutableSpan(), serialOf(sealed));
    Facts facts;
    memcpy(&facts, material.span().last(sizeof facts).data(), sizeof facts);
    material.shrink(material.size() - sizeof facts);
    return { WTF::move(material), facts };
}

// The asymmetric keys that were used last. To parse one and prepare its tables takes about as long as to use it.
template<typename Key> class Parsed {
public:
    static RefPtr<Key> find(std::span<const uint8_t> sealed)
    {
        Serial serial = serialOf(sealed);
        Locker locker { lock };
        auto found = std::ranges::find(entries(), serial, &Entry::serial);
        if (found == entries().end())
            return nullptr;
        std::rotate(entries().begin(), found, found + 1);
        return entries().first().key;
    }

    static void add(std::span<const uint8_t> sealed, RefPtr<Key> key)
    {
        Locker locker { lock };
        if (entries().size() == capacity)
            entries().removeLast();
        entries().insert(0, Entry { serialOf(sealed), WTF::move(key) });
    }

private:
    struct Entry {
        Serial serial;
        RefPtr<Key> key;
    };
    static Vector<Entry>& entries()
    {
        static NeverDestroyed<Vector<Entry>> all;
        return all;
    }
    static constexpr size_t capacity = 64;
    static inline Lock lock;
};

} // namespace Bun::StaticTier::Natives::SealedKeys

#endif
