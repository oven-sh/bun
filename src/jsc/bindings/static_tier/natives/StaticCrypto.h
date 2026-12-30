// What StaticKeyObjects.cpp and StaticWebCrypto.cpp need of StaticCrypto.cpp.
#pragma once

#include "Natives.h"

#ifdef HAS_STATIC_TIER

#include <openssl/digest.h>

namespace Bun::StaticTier::Natives::Crypto {

// What createCryptoError() would make, as a list that starts with the message. It empties the queue of errors.
Value cryptoFailure(uint32_t error, const char* message = nullptr);

// The same bytes, as a result that is wiped once the heap has its copy.
Block asSecret(Buffer&&);

struct RunningDigest {
    explicit RunningDigest(unsigned kind);
    RunningDigest(unsigned kind, Bytes state);
    bool update(std::span<const uint8_t>);
    Buffer finish();

    bssl::ScopedEVP_MD_CTX context;
};

} // namespace Bun::StaticTier::Natives::Crypto

#endif
