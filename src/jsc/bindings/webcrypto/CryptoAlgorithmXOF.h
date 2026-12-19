#pragma once

#include "CryptoAlgorithm.h"

#if ENABLE(WEB_CRYPTO)

namespace WebCore {

// The digests whose output length is a parameter: TurboSHAKE and KangarooTwelve (RFC 9861).
class CryptoAlgorithmXOF final : public CryptoAlgorithm {
public:
    template<CryptoAlgorithmIdentifier identifier> static Ref<CryptoAlgorithm> create() { return adoptRef(*new CryptoAlgorithmXOF(identifier)); }

    static void digest(CryptoAlgorithmParameters&&, Vector<uint8_t>&&, VectorCallback&&, ExceptionCallback&&, ScriptExecutionContext&, WorkQueue&);

private:
    using CryptoAlgorithm::digest;

    explicit CryptoAlgorithmXOF(CryptoAlgorithmIdentifier identifier)
        : m_identifier(identifier)
    {
    }

    CryptoAlgorithmIdentifier identifier() const final { return m_identifier; }

    CryptoAlgorithmIdentifier m_identifier;
};

} // namespace WebCore

#endif // ENABLE(WEB_CRYPTO)
