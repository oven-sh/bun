#pragma once

#include "CryptoAlgorithm.h"

#if ENABLE(WEB_CRYPTO)

namespace WebCore {

// The checks Node runs before it starts an operation, with its order and messages.
// https://github.com/nodejs/node/tree/v26.12.1/lib/internal/crypto
namespace CryptoAlgorithmValidation {

using Result = std::optional<Exception>;

ASCIILiteral formatName(CryptoKeyFormat);

// The rules on the members of a normalized algorithm. They need neither a key nor data.
Result cipherParameters(const CryptoAlgorithmParameters&);
Result signParameters(const CryptoAlgorithmParameters&);
Result digestParameters(const CryptoAlgorithmParameters&);
Result generateParameters(const CryptoAlgorithmParameters&);
Result importParameters(const CryptoAlgorithmParameters&);
Result deriveParameters(const CryptoAlgorithmParameters&, std::optional<size_t> length);

Result generateKey(const CryptoAlgorithmParameters&, CryptoKeyUsageBitmap);
// Both resolve `format` to the spelling the algorithm implements.
Result importKey(CryptoKeyFormat&, const KeyData&, const CryptoAlgorithmParameters&, bool extractable, CryptoKeyUsageBitmap);
Result exportKey(CryptoKeyFormat&, const CryptoKey&);
Result keyUsages(CryptoAlgorithmIdentifier, CryptoKeyType, CryptoKeyUsageBitmap);
Result deriveBits(const CryptoAlgorithmParameters&, const CryptoKey& baseKey, std::optional<size_t> length);
Result signOrVerify(const CryptoAlgorithmParameters&, const CryptoKey&, CryptoKeyUsageBitmap operation);

} // namespace CryptoAlgorithmValidation

} // namespace WebCore

#endif // ENABLE(WEB_CRYPTO)
