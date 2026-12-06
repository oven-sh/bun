#pragma once

#include "root.h"

#include "JSDOMException.h"

namespace WebCore {

// https://webidl.spec.whatwg.org/#quotaexceedederror
class JSQuotaExceededError final : public JSDOMException {
public:
    using Base = JSDOMException;

    DECLARE_INFO;

    static JSQuotaExceededError* create(JSC::VM&, JSC::Structure*, const String& message, std::optional<double> quota = std::nullopt, std::optional<double> requested = std::nullopt, JSC::JSObject* newTarget = nullptr);
    static JSC::Structure* createStructure(JSC::VM&, JSC::JSGlobalObject*, JSC::JSValue prototype);
    static JSC::JSObject* createPrototype(JSC::VM&, JSDOMGlobalObject&);
    static JSC::JSObject* prototype(JSC::VM& vm, JSDOMGlobalObject& globalObject) { return getDOMPrototype<JSQuotaExceededError>(vm, globalObject); }
    static JSC::JSValue getConstructor(JSC::VM&, const JSC::JSGlobalObject*);

    template<typename, JSC::SubspaceAccess mode> static JSC::GCClient::IsoSubspace* subspaceFor(JSC::VM& vm)
    {
        if constexpr (mode == JSC::SubspaceAccess::Concurrently)
            return nullptr;
        return subspaceForImpl<JSQuotaExceededError, UseCustomHeapCellType::Yes>(vm, BUN_SUBSPACE_SLOTS(m_clientSubspaceForQuotaExceededError, m_subspaceForQuotaExceededError));
    }
    static void destroy(JSC::JSCell* cell) { static_cast<JSQuotaExceededError*>(cell)->JSQuotaExceededError::~JSQuotaExceededError(); }

    std::optional<double> quota() const { return m_quota; }
    std::optional<double> requested() const { return m_requested; }

private:
    JSQuotaExceededError(JSC::VM&, JSC::Structure*, const String& message, std::optional<double> quota, std::optional<double> requested);

    std::optional<double> m_quota;
    std::optional<double> m_requested;
};

} // namespace WebCore
