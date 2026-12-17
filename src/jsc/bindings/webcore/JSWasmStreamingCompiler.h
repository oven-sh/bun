#pragma once

#include "JSDOMInterface.h"
#include "JavaScriptCore/WasmStreamingCompiler.h"

#if ENABLE(WEBASSEMBLY)

namespace WebCore {

class JSWasmStreamingCompiler final : public JSDOMInterface<JSWasmStreamingCompiler, JSC::Wasm::StreamingCompiler> {
public:
    using JSDOMInterface::JSDOMInterface;

    DECLARE_INFO;
    static constexpr auto subspaceSlots = BUN_SUBSPACE_SLOTS(m_clientSubspaceForWasmStreamingCompiler, m_subspaceForWasmStreamingCompiler);

    static JSC::JSObject* createPrototype(JSC::VM&, JSDOMGlobalObject&);
};

// All the bytes are there: the event loop stays alive until the compiler is done with `promise`.
void finalizeWasmStreaming(JSC::JSGlobalObject*, JSC::Wasm::StreamingCompiler&, JSC::JSValue promise);

template<> struct JSDOMWrapperConverterTraits<JSC::Wasm::StreamingCompiler> {
    using WrapperClass = JSWasmStreamingCompiler;
};

} // namespace WebCore

#endif // ENABLE(WEBASSEMBLY)
