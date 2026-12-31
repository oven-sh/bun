// clang-format off
#pragma once

#ifdef ASSERT_ENABLED
#if ASSERT_ENABLED
#define ORIGINAL_ASSERT_ENABLED 1
#undef ASSERT_ENABLED
#define ASSERT_ENABLED 0
#endif
#endif

#include "root.h"

#include <JavaScriptCore/VM.h>
#include <JavaScriptCore/Identifier.h>
#include <JavaScriptCore/BuiltinNames.h>
#include <JavaScriptCore/BuiltinUtils.h>
#include <wtf/text/SymbolRegistry.h>
#include "BunBuiltinNames+extras.h"

namespace WebCore {

using namespace JSC;

// Keep this list sorted.
#define BUN_COMMON_PRIVATE_IDENTIFIERS_EACH_PROPERTY_NAME(macro) \
    macro(AbortSignal) \
    macro(Buffer) \
    macro(ReadableByteStreamController) \
    macro(ReadableStream) \
    macro(ReadableStreamBYOBReader) \
    macro(ReadableStreamBYOBRequest) \
    macro(ReadableStreamDefaultController) \
    macro(ReadableStreamDefaultReader) \
    macro(SQL) \
    macro(TransformStream) \
    macro(TransformStreamDefaultController) \
    macro(WritableStream) \
    macro(WritableStreamDefaultController) \
    macro(WritableStreamDefaultWriter) \
    macro(_events) \
    macro(abort) \
    macro(arrayBuffer) \
    macro(asUint8Array) \
    macro(asymmetricMatch) \
    macro(atimeMs) \
    macro(attributes) \
    macro(autoAllocateChunkSize) \
    macro(bareStandardStreamPrototypes) \
    macro(basename) \
    macro(birthtimeMs) \
    macro(blob) \
    macro(body) \
    macro(bunNativePtr) \
    macro(bytes) \
    macro(cancel) \
    macro(checks) \
    macro(close) \
    macro(cmd) \
    macro(code) \
    macro(createCommonJSModule) \
    macro(createFIFO) \
    macro(createInternalModuleById) \
    macro(createUninitializedArrayBuffer) \
    macro(ctimeMs) \
    macro(data) \
    macro(decode) \
    macro(defaultTimeout) \
    macro(dest) \
    macro(detail) \
    macro(dirname) \
    macro(document) \
    macro(drain) \
    macro(encoding) \
    macro(end) \
    macro(env) \
    macro(errno) \
    macro(esmLoadSync) \
    macro(esmNamespaceForCjs) \
    macro(esmRegistryDelete) \
    macro(esmRegistryEvaluatedKeys) \
    macro(esmRegistryHasEvaluated) \
    macro(evaluateCommonJSModule) \
    macro(evictIsolationSourceProviderCache) \
    macro(exchange) \
    macro(exports) \
    macro(extname) \
    macro(fastPath) \
    macro(fatal) \
    macro(fd) \
    macro(fdIsWriteOnly) \
    macro(fetchRoute) \
    macro(filename) \
    macro(filesThatThrew) \
    macro(flush) \
    macro(format) \
    macro(globScan) \
    macro(globScanSync) \
    macro(handleEvent) \
    macro(headers) \
    macro(highWaterMark) \
    macro(host) \
    macro(hostDefinedImportType) \
    macro(hostname) \
    macro(ignoreBOM) \
    macro(ignoresNonReadEvents) \
    macro(importer) \
    macro(inherits) \
    macro(initialExports) \
    macro(internal) \
    macro(internalMessage) \
    macro(internalModuleRegistry) \
    macro(internalRequire) \
    macro(isAbsolute) \
    macro(isEqualNode) \
    macro(isOpen) \
    macro(isPrepared) \
    macro(isUncloneable) \
    macro(isUntransferable) \
    macro(join) \
    macro(json) \
    macro(kResistStopPropagation) \
    macro(lazy) \
    macro(lightStandardStreams) \
    macro(lineText) \
    macro(loadEsmIntoCjs) \
    macro(main) \
    macro(makeAbortError) \
    macro(makeDOMException) \
    macro(makeErrorWithCode) \
    macro(makeGetterTypeError) \
    macro(masked) \
    macro(maxHeaderPairs) \
    macro(metafileJson) \
    macro(method) \
    macro(min) \
    macro(mockedFunction) \
    macro(mode) \
    macro(moduleGraph) \
    macro(mtimeMs) \
    macro(napiDlopenHandle) \
    macro(napiWrappedContents) \
    macro(nativeFetchError) \
    macro(natives) \
    macro(nodeName) \
    macro(nodeType) \
    macro(normalize) \
    macro(onClose) \
    macro(onDrain) \
    macro(onEndCallbacks) \
    macro(originalColumn) \
    macro(originalLine) \
    macro(overridableRequire) \
    macro(ownReadableState) \
    macro(parse) \
    macro(path) \
    macro(paths) \
    macro(peekPromiseSettledValue) \
    macro(peekPromiseStatus) \
    macro(pokePromiseAsHandled) \
    macro(port) \
    macro(prev) \
    macro(preventAbort) \
    macro(preventCancel) \
    macro(preventClose) \
    macro(processBindingConstants) \
    macro(pull) \
    macro(rawHeaders) \
    macro(readable) \
    macro(readableType) \
    macro(redirect) \
    macro(relative) \
    macro(requestListener) \
    macro(require) \
    macro(requireCacheCompiledEntry) \
    macro(requireCacheDidDelete) \
    macro(requireCacheWillSet) \
    macro(isHiddenFromRequireCache) \
    macro(requireCommonJS) \
    macro(requireESM) \
    macro(requireMap) \
    macro(requireNativeModule) \
    macro(resolveSync) \
    macro(resumeUnlessFlowing) \
    macro(runTail) \
    macro(self) \
    macro(setColumnNameTransform) \
    macro(sharedFd) \
    macro(signal) \
    macro(size) \
    macro(specifier) \
    macro(start) \
    macro(status) \
    macro(statusCode) \
    macro(statusMessage) \
    macro(statusText) \
    macro(storage) \
    macro(stream) \
    macro(syscall) \
    macro(text) \
    macro(textDecoderStreamDecoder) \
    macro(textEncoderStreamEncoder) \
    macro(toClass) \
    macro(toNamespacedPath) \
    macro(traceRequire) \
    macro(transform) \
    macro(type) \
    macro(updateRef) \
    macro(url) \
    macro(vmErrorDecorated) \
    macro(warning) \
    macro(webStreamClosedPromise) \
    macro(webStreamControllerError) \
    macro(wholeBody) \
    macro(writable) \
    macro(writableType) \
    macro(write) \
    macro(writer) \
    macro(written) \
    BUN_ADDITIONAL_BUILTIN_NAMES(macro)
// --- END of BUN_COMMON_PRIVATE_IDENTIFIERS_EACH_PROPERTY_NAME ---

// Among the names above: those that only src/js reads and writes, never native code. A property under one of them is an
// ordinary property that nothing lists: a Proxy reads and writes it on its target, without a trap. Keep this list sorted.
#define BUN_MODULE_PRIVATE_IDENTIFIERS_EACH_PROPERTY_NAME(macro) \
    macro(exchange) \
    macro(ignoresNonReadEvents) \
    macro(isOpen) \
    macro(isPrepared) \
    macro(ownReadableState) \
    macro(requestListener) \
    macro(resumeUnlessFlowing)

class BunBuiltinNames {
    WTF_MAKE_NONCOPYABLE(BunBuiltinNames);
    friend class JSVMClientData;
    explicit BunBuiltinNames(JSC::VM&);

public:
    ~BunBuiltinNames();
    // For a VM without JSVMClientData that still needs to parse builtins (ahead-of-time bytecode generation).
    static std::unique_ptr<BunBuiltinNames> createStandalone(JSC::VM& vm) { return std::unique_ptr<BunBuiltinNames>(new BunBuiltinNames(vm)); }

    enum class Name : uint16_t {
#define BUN_BUILTIN_NAME_ENUM(name) k_##name,
        BUN_COMMON_PRIVATE_IDENTIFIERS_EACH_PROPERTY_NAME(BUN_BUILTIN_NAME_ENUM)
#undef BUN_BUILTIN_NAME_ENUM
        Count_
    };
    static constexpr size_t count = static_cast<size_t>(Name::Count_);

    // The identifiers live in two arrays (built by a loop over a string table
    // in the .cpp) rather than one member per name; the accessors index them.
#define BUN_DECLARE_BUILTIN_IDENTIFIER_ACCESSOR(name) \
    const JSC::Identifier& name##PublicName() const { return m_publicNames[static_cast<size_t>(Name::k_##name)]; } \
    const JSC::Identifier& name##PrivateName() const { return m_privateNames[static_cast<size_t>(Name::k_##name)]; }
    BUN_COMMON_PRIVATE_IDENTIFIERS_EACH_PROPERTY_NAME(BUN_DECLARE_BUILTIN_IDENTIFIER_ACCESSOR)
#undef BUN_DECLARE_BUILTIN_IDENTIFIER_ACCESSOR

    const JSC::Identifier& publicName(Name name) const { return m_publicNames[static_cast<size_t>(name)]; }
    const JSC::Identifier& privateName(Name name) const { return m_privateNames[static_cast<size_t>(name)]; }

    const JSC::Identifier& resolvePublicName() const { return JSC::Identifiers::resolveAtom();}
    const JSC::Identifier& inspectCustomPublicName() {
        if (m_inspectCustomPublicName.isEmpty()) [[unlikely]] {
            m_inspectCustomPublicName = Identifier::fromUid(WTF::SymbolRegistry::symbolForKey(*"nodejs.util.inspect.custom"_si));
        }
        return m_inspectCustomPublicName;
    }
    // `version` is 1 or 2.
    const JSC::Identifier& globalDispatcherPublicName(size_t version) {
        auto& name = m_globalDispatcherPublicNames[version - 1];
        if (name.isEmpty()) [[unlikely]] {
            name = Identifier::fromUid(m_vm.symbolRegistry().symbolForKey(version == 1 ? "undici.globalDispatcher.1"_s : "undici.globalDispatcher.2"_s));
        }
        return name;
    }

private:
    JSC::Identifier m_inspectCustomPublicName {};
    std::array<JSC::Identifier, 2> m_globalDispatcherPublicNames {};
    std::array<JSC::Identifier, count> m_publicNames;
    std::array<JSC::Identifier, count> m_privateNames;
};

} // namespace WebCore

#ifdef ORIGINAL_ASSERT_ENABLED
#undef ASSERT_ENABLED
#define ASSERT_ENABLED 1
#undef ORIGINAL_ASSERT_ENABLED
#endif
