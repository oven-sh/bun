#pragma once

#include "root.h"
#include "ncrypto.h"
#include "CryptoGenKeyPair.h"

namespace Bun {

struct EcKeyPairJobCtx : KeyPairJobCtx {
    static constexpr bool testsPrimes = false;

    EcKeyPairJobCtx(int curveNid, int paramEncoding, const KeyEncodingConfig& config)
        : KeyPairJobCtx(config.publicKeyEncoding, config.privateKeyEncoding)
        , m_curveNid(curveNid)
        , m_paramEncoding(paramEncoding)
    {
    }

    void runTask(JSC::JSGlobalObject*) { generate(setup()); }
    ncrypto::EVPKeyCtxPointer setup();
    static std::optional<EcKeyPairJobCtx> fromJS(JSC::JSGlobalObject* globalObject, JSC::ThrowScope& scope, const JSC::GCOwnedDataScope<WTF::StringView>& typeView, JSC::JSValue optionsValue, const KeyEncodingConfig& config);

    int m_curveNid;
    int m_paramEncoding;
};

} // namespace Bun
