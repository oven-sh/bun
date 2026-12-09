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
#include <JavaScriptCore/BuiltinUtils.h>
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
    macro(addAbortAlgorithmToSignal) \
    macro(arrayBuffer) \
    macro(asUint8Array) \
    macro(asymmetricMatch) \
    macro(atimeMs) \
    macro(atimeNs) \
    macro(attributes) \
    macro(autoAllocateChunkSize) \
    macro(bareStandardStreamPrototypes) \
    macro(basename) \
    macro(birthtimeMs) \
    macro(birthtimeNs) \
    macro(blob) \
    macro(body) \
    macro(boundFd) \
    macro(bunNativePtr) \
    macro(bytes) \
    macro(callAbortListener) \
    macro(cancel) \
    macro(capturedFrames) \
    macro(checks) \
    macro(close) \
    macro(cmd) \
    macro(code) \
    macro(createCommonJSModule) \
    macro(createFIFO) \
    macro(createInternalModuleById) \
    macro(createUninitializedArrayBuffer) \
    macro(ctimeMs) \
    macro(ctimeNs) \
    macro(cwd) \
    macro(data) \
    macro(decode) \
    macro(defaultTimeout) \
    macro(dest) \
    macro(detail) \
    macro(dirname) \
    macro(document) \
    macro(domain) \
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
    macro(expires) \
    macro(exports) \
    macro(extname) \
    macro(fastPath) \
    macro(fatal) \
    macro(fd) \
    macro(fdIsWriteOnly) \
    macro(fetchRoute) \
    macro(filename) \
    macro(flush) \
    macro(format) \
    macro(globScan) \
    macro(globScanSync) \
    macro(handleEvent) \
    macro(headers) \
    macro(highWaterMark) \
    macro(holdLoop) \
    macro(host) \
    macro(hostDefinedImportType) \
    macro(hostname) \
    macro(httpOnly) \
    macro(ignoreBOM) \
    macro(ignoresNonReadEvents) \
    macro(importer) \
    macro(inherits) \
    macro(initialExports) \
    macro(inspectWithoutUtil) \
    macro(internal) \
    macro(internalMessage) \
    macro(internalModuleRegistry) \
    macro(internalRequire) \
    macro(isAbortSignal) \
    macro(isAbsolute) \
    macro(isEqualNode) \
    macro(isModuleHooksThread) \
    macro(isOpen) \
    macro(isPrepared) \
    macro(isUncloneable) \
    macro(isUntransferable) \
    macro(join) \
    macro(json) \
    macro(kResistStopPropagation) \
    macro(kWeakHandler) \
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
    macro(maxAge) \
    macro(maxHeaderPairs) \
    macro(metafileJson) \
    macro(method) \
    macro(min) \
    macro(mockedFunction) \
    macro(mode) \
    macro(moduleGraph) \
    macro(mtimeMs) \
    macro(mtimeNs) \
    macro(napiDlopenHandle) \
    macro(napiWrappedContents) \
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
    macro(ownsNetHandle) \
    macro(parse) \
    macro(partitioned) \
    macro(path) \
    macro(paths) \
    macro(peekPromiseSettledValue) \
    macro(peekPromiseStatus) \
    macro(pokePromiseAsHandled) \
    macro(port) \
    macro(prepareStackTrace) \
    macro(prev) \
    macro(preventAbort) \
    macro(preventCancel) \
    macro(preventClose) \
    macro(processBindingConstants) \
    macro(pull) \
    macro(rawHeaders) \
    macro(read) \
    macro(readable) \
    macro(readableType) \
    macro(redirect) \
    macro(relative) \
    macro(releaseLoop) \
    macro(removeAbortAlgorithmFromSignal) \
    macro(requestListener) \
    macro(require) \
    macro(requireCacheCompiledEntry) \
    macro(requireCacheDidDelete) \
    macro(requireCacheWillSet) \
    macro(isHiddenFromRequireCache) \
    macro(requireCommonJS) \
    macro(requireESM) \
    macro(requireMap) \
    macro(requireMock) \
    macro(requireNativeModule) \
    macro(resolveSync) \
    macro(resumeUnlessFlowing) \
    macro(runTail) \
    macro(sameSite) \
    macro(secure) \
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
    macro(transferMode) \
    macro(transform) \
    macro(type) \
    macro(updateRef) \
    macro(url) \
    macro(vmErrorDecorated) \
    macro(warning) \
    macro(webStreamClosedPromise) \
    macro(webStreamControllerError) \
    macro(webWorkerURL) \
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

    const JSC::Identifier& resolvePublicName() const { return m_vm.propertyNames->resolve;}
    const JSC::Identifier& inspectCustomPublicName() {
        if (m_inspectCustomPublicName.isEmpty()) [[unlikely]] {
            m_inspectCustomPublicName = Identifier::fromUid(m_vm.symbolRegistry().symbolForKey("nodejs.util.inspect.custom"_s));
        }
        return m_inspectCustomPublicName;
    }

private:
    JSC::VM& m_vm;
    JSC::Identifier m_inspectCustomPublicName {};
    std::array<JSC::Identifier, count> m_publicNames;
    std::array<JSC::Identifier, count> m_privateNames;
};

} // namespace WebCore

#ifdef ORIGINAL_ASSERT_ENABLED
#undef ASSERT_ENABLED
#define ASSERT_ENABLED 1
#undef ORIGINAL_ASSERT_ENABLED
#endif
