#pragma once

#include "root.h"
#include "ncrypto.h"
#include "CryptoKeyType.h"
#include <wtf/FixedVector.h>
#include <wtf/Lock.h>

struct KeyObjectData : ThreadSafeRefCounted<KeyObjectData> {
    WTF_MAKE_TZONE_ALLOCATED(KeyObjectData);

    KeyObjectData(WTF::Vector<uint8_t>&& symmetricKey)
        : symmetricKey(WTF::move(symmetricKey))
    {
    }

    KeyObjectData(ncrypto::EVPKeyPointer&& asymmetricKey)
        : asymmetricKey(WTF::move(asymmetricKey))
    {
    }

public:
    ~KeyObjectData() { OPENSSL_cleanse(symmetricKey.mutableSpan().data(), symmetricKey.size()); }

    static RefPtr<KeyObjectData> create(WTF::Vector<uint8_t>&& symmetricKey)
    {
        return adoptRef(*new KeyObjectData(WTF::move(symmetricKey)));
    }

    static RefPtr<KeyObjectData> create(ncrypto::EVPKeyPointer&& asymmetricKey)
    {
        return adoptRef(*new KeyObjectData(WTF::move(asymmetricKey)));
    }

    WTF::Vector<uint8_t> symmetricKey;
    const ncrypto::EVPKeyPointer asymmetricKey;

    // 0x04, x and y of an EC key, or empty on failure. It is kept because it takes a field inversion.
    std::span<const uint8_t> uncompressedPublicPoint();

private:
    WTF::Lock m_publicPointLock;
    WTF::FixedVector<uint8_t> m_publicPoint WTF_GUARDED_BY_LOCK(m_publicPointLock);
};
