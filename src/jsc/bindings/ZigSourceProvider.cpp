#include "root.h"

#include "helpers.h"

#include "ZigSourceProvider.h"
#include "MimallocWTFMalloc.h"

#include "ZigGlobalObject.h"
#include "wtf/Assertions.h"

#include <JavaScriptCore/Completion.h>
#include <wtf/Scope.h>
#include <wtf/text/StringHash.h>
#include <sys/stat.h>
#include <JavaScriptCore/SourceCodeKey.h>
#include <JavaScriptCore/CodeCache.h>
#include <JavaScriptCore/Nodes.h>
#include <JavaScriptCore/Parser.h>
#include "BunBuiltinNames.h"

RefPtr<JSC::CachedBytecode> ResolvedSourceBytecode::take()
{
    static_assert(offsetof(ResolvedSourceBytecode, m_owned) == 16 && offsetof(ResolvedSourceBytecode, m_persistent) == 17 && offsetof(ResolvedSourceBytecode, m_entryOffset) == 20, "Bytecode layout is mirrored in src/jsc/ResolvedSource.rs");
    if (!m_bytes)
        return nullptr;
    // No destructor for borrowed bytes, so that JSC treats them as outliving the CachedBytecode only when `m_persistent` says so.
    JSC::CachePayload::Destructor destructor = nullptr;
    if (m_owned) {
        destructor = [](const void* ptr) {
            ResolvedSource__freeBytecode(static_cast<uint8_t*>(const_cast<void*>(ptr)));
        };
    }
    Ref<JSC::CachedBytecode> bytecode = JSC::CachedBytecode::create(std::span<uint8_t>(std::exchange(m_bytes, nullptr), m_size), WTF::move(destructor), {});
    if (m_persistent)
        bytecode->setPayloadIsPersistent();
    bytecode->setEntryOffset(m_entryOffset);
    return bytecode;
}

// BunAOTRuntime.cpp
namespace Bun {
void willCreateVM();
}

namespace Zig {

using SourceOrigin = JSC::SourceOrigin;
using String = WTF::String;
using SourceProviderSourceType = JSC::SourceProviderSourceType;

SourceOrigin toSourceOrigin(const String& sourceURL, bool isBuiltin)
{

    ASSERT_WITH_MESSAGE(!sourceURL.startsWith("file://"_s), "specifier should not already be a file URL");

    if (isBuiltin) {
        if (sourceURL.startsWith("node:"_s)) {
            return SourceOrigin(WTF::URL(makeString("builtin://node/"_s, sourceURL.substring(5))));
        } else if (sourceURL.startsWith("bun:"_s)) {
            return SourceOrigin(WTF::URL(makeString("builtin://bun/"_s, sourceURL.substring(4))));
        } else {
            return SourceOrigin(WTF::URL(makeString("builtin://"_s, sourceURL)));
        }
    }
    return SourceOrigin(WTF::URL::fileURLWithFileSystemPath(sourceURL));
}

extern "C" void ByteRangeMapping__generate(const BunString* sourceURL, const BunString* code, int sourceID, bool alreadyBundled);
extern "C" void ByteRangeMapping__addSourceID(const BunString* sourceURL, const BunString* code, int sourceID);

void addCodeCoverageSourceID(JSC::VM& vm, JSC::SourceProvider& provider)
{
    if (!vm.controlFlowProfiler())
        return;
    BunString sourceURL = Bun::toString(provider.sourceURL());
    WTF::String sourceString = provider.source().toStringWithoutCopying();
    BunString source = Bun::toString(sourceString);
    ByteRangeMapping__addSourceID(&sourceURL, &source, provider.asID());
}

extern "C" bool BunTest__shouldGenerateCodeCoverage(const BunString* sourceURL);
extern "C" void Bun__addSourceProviderSourceMap(void* bun_vm, SourceProvider* opaque_source_provider, const BunString* specifier);
extern "C" void Bun__removeSourceProviderSourceMap(void* bun_vm, SourceProvider* opaque_source_provider, const BunString* specifier);

Ref<SourceProvider> SourceProvider::create(
    Zig::GlobalObject* globalObject,
    ResolvedSource& resolvedSource,
    JSC::SourceProviderSourceType sourceType,
    bool isBuiltin)
{
    // Use BunTranspiledModule when module_info is present.
    // This allows JSC to skip parsing during the analyze phase (uses pre-computed imports/exports).
    // Bytecode cache (if present) is used separately during the evaluate phase.
    if (resolvedSource.module_info != nullptr || resolvedSource.is_prelinked_module) {
        ASSERT(!resolvedSource.isCommonJSModule);
        sourceType = JSC::SourceProviderSourceType::BunTranspiledModule;
    }

    auto string = resolvedSource.source_code.transferToWTFString();
    auto sourceURLString = resolvedSource.source_url.transferToWTFString();

    bool isCodeCoverageEnabled = !!globalObject->vm().controlFlowProfiler();

    bool shouldGenerateCodeCoverage = false;
    if (isCodeCoverageEnabled && !isBuiltin) {
        BunString sourceURLBunString = Bun::toString(sourceURLString);
        shouldGenerateCodeCoverage = BunTest__shouldGenerateCodeCoverage(&sourceURLBunString);
    }

    const auto getSourceOrigin = [&]() -> SourceOrigin {
        auto originPath = resolvedSource.origin_path.transferToWTFString();
        if (!originPath.isEmpty())
            return SourceOrigin(WTF::URL::fileURLWithFileSystemPath(originPath));
        return toSourceOrigin(sourceURLString, isBuiltin);
    };

    const auto getProvider = [&]() -> Ref<SourceProvider> {
        auto origin = getSourceOrigin();
        if (auto bytecode = resolvedSource.bytecode_cache.take()) {
            auto provider = adoptRef(*new SourceProvider(
                globalObject->bunVM(),
                resolvedSource,
                string.isNull() ? Ref { *StringImpl::empty() } : Ref { *string.impl() },
                JSC::SourceTaintedOrigin::Untainted,
                origin,
                WTF::move(sourceURLString), TextPosition(),
                sourceType));
            provider->m_hash = resolvedSource.source_code_hash;
            provider->m_cachedBytecode = WTF::move(bytecode);
            return provider;
        }

        return adoptRef(*new SourceProvider(
            globalObject->bunVM(),
            resolvedSource,
            string.isNull() ? Ref { *StringImpl::empty() } : Ref { *string.impl() },
            JSC::SourceTaintedOrigin::Untainted,
            origin,
            WTF::move(sourceURLString), TextPosition(),
            sourceType));
    };

    auto provider = getProvider();

    if (shouldGenerateCodeCoverage) {
        BunString providerURL = Bun::toString(provider->sourceURL());
        WTF::String providerSourceString = provider->source().toStringWithoutCopying();
        BunString providerSource = Bun::toString(providerSourceString);
        ByteRangeMapping__generate(&providerURL, &providerSource, provider->asID(), provider->m_alreadyBundled);
    }

    if (provider->m_alreadyBundled) {
        BunString str = Bun::toString(provider->sourceURL());
        Bun__addSourceProviderSourceMap(globalObject->bunVM(), provider.ptr(), &str);
    }

    return provider;
}

StringView SourceProvider::source() const
{
    return StringView(m_source.get());
}

SourceProvider::~SourceProvider()
{
    if (m_alreadyBundled) {
        BunString str = Bun::toString(sourceURL());
        Bun__removeSourceProviderSourceMap(m_bunVM, this, &str);
    }
}

extern "C" void CachedBytecode__deref(JSC::CachedBytecode* cachedBytecode)
{
    cachedBytecode->deref();
}

JSC::VM& vmForBytecodeCache();
static thread_local JSC::VM* s_vmForBytecodeCache = nullptr;
// The builtins parse with private @names; this VM has no JSVMClientData to register Bun's, so it owns them directly.
static thread_local std::unique_ptr<WebCore::BunBuiltinNames> s_builtinNamesForBytecodeCache;

JSC::VM& vmForBytecodeCache()
{
    if (!s_vmForBytecodeCache) {
        const auto heapSize = JSC::HeapType::Small;
        Bun::willCreateVM();
        auto vmPtr = JSC::VM::tryCreate(heapSize);
        vmPtr->refSuppressingSaferCPPChecking();
        s_vmForBytecodeCache = vmPtr.get();
        vmPtr->heap.acquireAccess();
    }
    return *s_vmForBytecodeCache;
}

void ensureBuiltinNamesForBytecodeCache(JSC::VM& vm)
{
    ASSERT(&vm == s_vmForBytecodeCache);
    if (!s_builtinNamesForBytecodeCache)
        s_builtinNamesForBytecodeCache = WebCore::BunBuiltinNames::createStandalone(vm);
}

extern "C" void Bun__destroyBytecodeCacheVM()
{
    JSC::VM* vm = std::exchange(s_vmForBytecodeCache, nullptr);
    if (!vm)
        return;
    JSC::JSLockHolder locker(*vm);
    s_builtinNamesForBytecodeCache = nullptr;
    vm->derefSuppressingSaferCPPChecking();
}

extern "C" JSC::EncoderStringTable* Bun__EncoderStringTable__create()
{
    return new JSC::EncoderStringTable();
}

extern "C" void Bun__EncoderStringTable__destroy(JSC::EncoderStringTable* table)
{
    delete table;
}

extern "C" void Bun__EncoderStringTable__serialize(JSC::EncoderStringTable* table, const uint64_t* hotStringHashes, size_t hotStringHashCount, void* ctx, void (*append)(void* ctx, FfiSlice<uint8_t> bytes))
{
    Vector<uint8_t> bytes = table->serialize(std::span { hotStringHashes, hotStringHashCount });
    append(ctx, { bytes.span().data(), bytes.size() });
}

extern "C" void JSC__Heap__setInitialAllocationBudget(JSC::VM* vm, size_t bytes)
{
    vm->heap.setInitialAllocationBudget(bytes);
}

extern "C" void Bun__DecoderStringTable__install(JSC::VM* vm, const uint8_t* bytes, size_t len)
{
    ASSERT(vm->clientData);
    static_cast<WebCore::JSVMClientData*>(vm->clientData)->setDecoderStringTable(std::span<const uint8_t>(bytes, len));
}

extern "C" uint32_t Bun__EncoderStringTable__slotForLatin1(JSC::EncoderStringTable* table, const Latin1Character* chars, size_t length)
{
    std::span span { chars, length };
    // slotFor keeps a string only when it takes an ordinal (4+ characters); shorter ones are packed into the slot.
    Ref<StringImpl> string = length <= 3 ? StringImpl::createWithoutCopying(span) : StringImpl::create(span);
    return table->slotFor(string.get());
}

extern "C" uint32_t Bun__EncoderStringTable__slotForUTF16(JSC::EncoderStringTable* table, const char16_t* chars, size_t length)
{
    return table->slotFor(StringImpl::create8BitIfPossible(std::span { chars, length }).get());
}

// bun_jsc::cached_bytecode::RawModuleCodeFeatures: what the JSModuleRecord of a module has to say of the module's code
// for that code to run. The code reads `import.meta` from a variable that only a record with ImportMetaFeature fills, and
// a body with a top-level await is a generator that only a record with hasTLA() resumes.
struct ModuleCodeFeatures {
    bool known;
    bool usesImportMeta;
    bool hasTopLevelAwait;
};

// Parses `inputSourceCode` and generates the unlinked code of all of it (nested functions down to `depth`). Null on a
// parse error. The caller holds the bytecode VM's lock. `moduleFeatures` is set once the module's own code is
// generated, so also when this returns null because a function inside it failed.
static JSC::UnlinkedCodeBlock* generateUnlinkedCodeForBytecodeCache(JSC::VM& vm, const BunString* sourceProviderURL, const BunString* inputSourceCode, bool isModule, uint32_t depth, bool optimize, JSC::SourceCode& sourceCode, JSC::SourceCodeKey& key, ModuleCodeFeatures* moduleFeatures = nullptr)
{
    sourceCode = JSC::makeSource(inputSourceCode->toWTFString(), toSourceOrigin(sourceProviderURL->toWTFString(), false), JSC::SourceTaintedOrigin::Untainted);
    EvalContextType evalContextType = EvalContextType::None;
    JSC::OptimizeBytecode optimizeBytecode = optimize ? JSC::OptimizeBytecode::Yes : JSC::OptimizeBytecode::No;
    ParserError parserError;
    JSC::UnlinkedCodeBlock* unlinkedCodeBlock;
    if (isModule) {
        JSC::UnlinkedModuleProgramCodeBlock* moduleCodeBlock = JSC::recursivelyGenerateUnlinkedCodeBlockForModuleProgram(vm, sourceCode, StrictModeLexicallyScopedFeature, JSParserScriptMode::Module, {}, parserError, evalContextType, depth, optimizeBytecode);
        if (moduleCodeBlock && moduleFeatures)
            *moduleFeatures = { true, !!(moduleCodeBlock->codeFeatures() & JSC::ImportMetaFeature), moduleCodeBlock->isAsync() };
        unlinkedCodeBlock = moduleCodeBlock;
    } else
        unlinkedCodeBlock = JSC::recursivelyGenerateUnlinkedCodeBlockForProgram(vm, sourceCode, NoLexicallyScopedFeatures, JSParserScriptMode::Classic, {}, parserError, evalContextType, depth, optimizeBytecode);
    if (parserError.isValid() || !unlinkedCodeBlock)
        return nullptr;
    key = isModule ? JSC::sourceCodeKeyForSerializedModule(vm, sourceCode) : JSC::sourceCodeKeyForSerializedProgram(vm, sourceCode);
    dataLogLnIf(JSC::Options::verboseDiskCache(), "[Bytecode Build] ", isModule ? "generateModule" : "generateCJS", " url=", sourceProviderURL->toWTFString(), " origin=", sourceCode.provider()->sourceOrigin().url().string(), " sourceSize=", sourceCode.length(), " keyHash=", key.hash());
    return unlinkedCodeBlock;
}

static bool generateCachedByteCodeFromSourceCode(const BunString* sourceProviderURL, const BunString* inputSourceCode, bool isModule, uint32_t depth, bool optimize, const uint8_t** outputByteCode, size_t* outputByteCodeSize, JSC::CachedBytecode** cachedBytecodePtr, JSC::EncoderStringTable* externalStrings, ModuleCodeFeatures* moduleFeatures = nullptr)
{
    JSC::VM& vm = vmForBytecodeCache();
    JSC::JSLockHolder locker(vm);
    JSC::SourceCode sourceCode;
    JSC::SourceCodeKey key;
    JSC::UnlinkedCodeBlock* unlinkedCodeBlock = generateUnlinkedCodeForBytecodeCache(vm, sourceProviderURL, inputSourceCode, isModule, depth, optimize, sourceCode, key, moduleFeatures);
    if (!unlinkedCodeBlock)
        return false;
    if (!externalStrings && Bun::hasStringTooLongForBytecodeCache(vm, sourceCode))
        return false;

    RefPtr<JSC::CachedBytecode> cachedBytecode = JSC::encodeCodeBlock(vm, key, unlinkedCodeBlock, externalStrings, JSC::BytecodeCacheUpdatable::No);
    if (!cachedBytecode)
        return false;

    *outputByteCode = cachedBytecode->span().data();
    *outputByteCodeSize = cachedBytecode->span().size();
    *cachedBytecodePtr = cachedBytecode.leakRef();

    return true;
}

// `moduleFeatures` may be null.
extern "C" bool generateCachedModuleByteCodeFromSourceCode(const BunString* sourceProviderURL, const BunString* inputSourceCode, uint32_t depth, bool optimize, const uint8_t** outputByteCode, size_t* outputByteCodeSize, JSC::CachedBytecode** cachedBytecodePtr, JSC::EncoderStringTable* externalStrings, ModuleCodeFeatures* moduleFeatures)
{
    return generateCachedByteCodeFromSourceCode(sourceProviderURL, inputSourceCode, true, depth, optimize, outputByteCode, outputByteCodeSize, cachedBytecodePtr, externalStrings, moduleFeatures);
}

// For a module that the executable gets a record of and no bytecode: the parse JavaScriptCore makes its own record of
// a module from (fallbackParse in BunAnalyzeTranspiledModule.cpp), which builds no tree for statements.
extern "C" void Bun__moduleCodeFeatures(const BunString* sourceProviderURL, const BunString* inputSourceCode, ModuleCodeFeatures* moduleFeatures)
{
    JSC::VM& vm = vmForBytecodeCache();
    JSC::JSLockHolder locker(vm);
    JSC::SourceCode sourceCode = JSC::makeSource(inputSourceCode->toWTFString(), toSourceOrigin(sourceProviderURL->toWTFString(), false), JSC::SourceTaintedOrigin::Untainted);
    JSC::ParserError parserError;
    std::unique_ptr<JSC::ModuleProgramNode> moduleProgramNode = JSC::parseRootNode<JSC::ModuleProgramNode>(vm, sourceCode, JSC::ImplementationVisibility::Public, JSC::JSParserBuiltinMode::NotBuiltin, StrictModeLexicallyScopedFeature, JSC::JSParserScriptMode::Module, JSC::SourceParseMode::ModuleAnalyzeMode, parserError);
    // Nothing parses this text again, so the parser's cache for it only holds on to the text.
    vm.sourceProviderCacheMap.remove(sourceCode.provider());
    if (moduleProgramNode && !parserError.isValid())
        *moduleFeatures = { true, !!(moduleProgramNode->features() & JSC::ImportMetaFeature), moduleProgramNode->usesAwait() };
}

extern "C" bool generateCachedCommonJSProgramByteCodeFromSourceCode(const BunString* sourceProviderURL, const BunString* inputSourceCode, uint32_t depth, bool optimize, const uint8_t** outputByteCode, size_t* outputByteCodeSize, JSC::CachedBytecode** cachedBytecodePtr, JSC::EncoderStringTable* externalStrings)
{
    return generateCachedByteCodeFromSourceCode(sourceProviderURL, inputSourceCode, false, depth, optimize, outputByteCode, outputByteCodeSize, cachedBytecodePtr, externalStrings);
}

// `bun build --compile --bytecode` with a payload order file (--bytecode-order): one payload for the whole link.
// Created, fed and finished on the bundler's bytecode thread (it uses that thread's bytecode VM).
extern "C" JSC::BytecodeLinkEncoder* Bun__BytecodeLinkEncoder__create(JSC::EncoderStringTable* externalStrings, const uint64_t* hotFunctions, size_t hotFunctionCount, const uint64_t* knownFunctions, size_t knownFunctionCount, const uint64_t* evaluatedModules, size_t evaluatedModuleCount, const uint64_t* notEvaluatedModules, size_t notEvaluatedModuleCount)
{
    JSC::VM& vm = vmForBytecodeCache();
    JSC::JSLockHolder locker(vm);
    JSC::BytecodeLinkEncoder::Hints hints;
    hints.hotFunctions.append(std::span { hotFunctions, hotFunctionCount });
    hints.knownFunctions.append(std::span { knownFunctions, knownFunctionCount });
    hints.evaluatedModules.append(std::span { evaluatedModules, evaluatedModuleCount });
    hints.notEvaluatedModules.append(std::span { notEvaluatedModules, notEvaluatedModuleCount });
    return new JSC::BytecodeLinkEncoder(vm, externalStrings, WTF::move(hints));
}

// An encoder roots cells of the bytecode VM it was created on: it is used and destroyed on that thread, before
// Bun__destroyBytecodeCacheVM.
JSC::VM& vmOfBytecodeLinkEncoder(JSC::BytecodeLinkEncoder& encoder)
{
    RELEASE_ASSERT(&encoder.vm() == s_vmForBytecodeCache);
    return encoder.vm();
}

extern "C" void Bun__BytecodeLinkEncoder__destroy(JSC::BytecodeLinkEncoder* encoder)
{
    JSC::JSLockHolder locker(vmOfBytecodeLinkEncoder(*encoder));
    delete encoder;
}

extern "C" bool Bun__BytecodeLinkEncoder__addModule(JSC::BytecodeLinkEncoder* encoder, const BunString* sourceProviderURL, const BunString* inputSourceCode, bool isModule, uint32_t depth, bool optimize, const Bun::BytecodeOrderNamesRef& names, ModuleCodeFeatures* moduleFeatures)
{
    JSC::VM& vm = vmOfBytecodeLinkEncoder(*encoder);
    JSC::JSLockHolder locker(vm);
    JSC::SourceCode sourceCode;
    JSC::SourceCodeKey key;
    JSC::UnlinkedCodeBlock* unlinkedCodeBlock = generateUnlinkedCodeForBytecodeCache(vm, sourceProviderURL, inputSourceCode, isModule, depth, optimize, sourceCode, key, moduleFeatures);
    if (!unlinkedCodeBlock)
        return false;
    encoder->addModule(key, unlinkedCodeBlock, sourceCode, names.view());
    return true;
}

// `entryOffsets` has room for one number per successful add* call; `regionEnds` for
// JSC::BytecodeLinkEncoder::numberOfRegions.
static_assert(JSC::BytecodeLinkEncoder::numberOfRegions == 6, "bun_resolver::LINKED_BYTECODE_REGION_COUNT");
extern "C" bool Bun__BytecodeLinkEncoder__finish(JSC::BytecodeLinkEncoder* encoder, const uint8_t** outputByteCode, size_t* outputByteCodeSize, JSC::CachedBytecode** cachedBytecodePtr, uint32_t* entryOffsets, size_t entryOffsetCount, uint32_t* regionEnds, uint32_t* namedHotFunctions, uint32_t* placedHotFunctions, uint32_t* functionsWithoutName)
{
    JSC::JSLockHolder locker(vmOfBytecodeLinkEncoder(*encoder));
    auto result = encoder->finish();
    if (!result.payload || result.entryOffsets.size() != entryOffsetCount)
        return false;
    memcpySpan(std::span { entryOffsets, entryOffsetCount }, result.entryOffsets.span());
    memcpySpan(std::span { regionEnds, JSC::BytecodeLinkEncoder::numberOfRegions }, std::span<const uint32_t> { result.regionEnds });
    *namedHotFunctions = result.namedHotFunctions;
    *placedHotFunctions = result.placedHotFunctions;
    *functionsWithoutName = result.functionsWithoutName;
    *outputByteCode = result.payload->span().data();
    *outputByteCodeSize = result.payload->span().size();
    *cachedBytecodePtr = result.payload.leakRef();
    return true;
}

// BUN_BYTECODE_ORDER_OUT: record what this VM reads out of the executable's bytecode payload from here on.
extern "C" void Bun__BytecodeOrder__enableRecording(JSC::VM* vm)
{
    JSC::JSLockHolder locker(*vm);
    auto& recorder = vm->persistentBytecodePayloads().enableOrderRecording();
    if (vm->clientData) {
        if (auto* strings = vm->clientData->decoderStringTable())
            strings->enableFirstUseRecording(recorder);
    }
}

// The executable's bytecode was laid out by an order file: count what this VM decodes out of it by region.
extern "C" void Bun__BytecodeOrder__setLinkedPayload(JSC::VM* vm, const uint8_t* payload, size_t payloadSize, const uint32_t* regionEnds, size_t regionCount)
{
    std::array<uint32_t, JSC::BytecodeLinkRegions::Count> ends;
    RELEASE_ASSERT(regionCount == ends.size());
    std::copy_n(regionEnds, ends.size(), ends.begin());
    vm->persistentBytecodePayloads().setLinkedPayload({ payload, payloadSize }, ends);
}

// BUN_BYTECODE_ORDER_OUT, when the process exits: what every VM of the process recorded (JSC::bytecodeOrderRecording),
// for bun_bundler::bytecode_order::write to name. `take` is called once; what it is given is gone when it returns.
extern "C" void Bun__BytecodeOrder__takeRecording(void* ctx, void (*take)(void* ctx, FfiSlice<JSC::RecordedOrderSource> sources, FfiSlice<JSC::RecordedOrderFunction> functions, FfiSlice<unsigned> evaluatedSources, FfiSlice<unsigned> rejectedSources, FfiSlice<uint64_t> strings))
{
    static_assert(sizeof(JSC::RecordedOrderSource) == 16 && offsetof(JSC::RecordedOrderSource, entryOffset) == 8, "bun_bundler::bytecode_order::RecordedSource");
    static_assert(sizeof(JSC::RecordedOrderFunction) == 12 && offsetof(JSC::RecordedOrderFunction, key) == 4 && offsetof(JSC::OrderFunctionKey, kind) == 4, "bun_bundler::bytecode_order::RecordedFunction");
    auto recording = JSC::bytecodeOrderRecording();
    take(ctx, { recording.sources.span().data(), recording.sources.size() }, { recording.functions.span().data(), recording.functions.size() }, { recording.evaluatedSources.span().data(), recording.evaluatedSources.size() }, { recording.rejectedSources.span().data(), recording.rejectedSources.size() }, { recording.strings.span().data(), recording.strings.size() });
}

// BUN_BYTECODE_DIGEST_OUT: JSC::digestOfAllCachedCode for one module of the executable.
extern "C" bool Bun__BytecodeOrder__digestModule(JSC::VM* vm, const BunString* source, const BunString* originPath, bool isModule, uint8_t* bytecode, size_t bytecodeSize, uint32_t entryOffset, uint64_t* digest, uint32_t* codeBlocks)
{
    JSC::JSLockHolder locker(*vm);
    JSC::SourceCode sourceCode = JSC::makeSource(source->toWTFString(), toSourceOrigin(originPath->toWTFString(), false), JSC::SourceTaintedOrigin::Untainted);
    auto result = JSC::digestOfAllCachedCode(*vm, sourceCode, isModule, Bun::embeddedBytecode({ bytecode, bytecodeSize }, entryOffset));
    if (!result)
        return false;
    *digest = result->digest;
    *codeBlocks = result->codeBlocks;
    return true;
}

unsigned SourceProvider::hash() const
{
    if (m_hash) {
        return m_hash;
    }

    return m_source->hash();
}

extern "C" BunString ZigSourceProvider__getSourceSlice(SourceProvider* provider)
{
    return Bun::toStringView(provider->source());
}

}; // namespace Zig

namespace Bun {

bool hasStringTooLongForBytecodeCache(JSC::VM& vm, const JSC::SourceCode& source)
{
    constexpr unsigned limit = 1u << 27;
    if (static_cast<unsigned>(source.length()) < limit)
        return false;
    auto& provider = *source.provider();
    if (provider.sourceURLDirective().length() >= limit || provider.sourceMappingURLDirective().length() >= limit)
        return true;
    // Every other string in the unlinked code is a parser identifier, so it's in the atom table.
    for (auto& atom : vm.atomStringTable()->table()) {
        if (atom->length() >= limit)
            return true;
    }
    return false;
}

// bun:internal-for-testing: whether the source of a function knows where its lines start. Before anything asked for a
// position in it, that means they came with its code: from the parse, or out of the bytecode.
JSC_DEFINE_HOST_FUNCTION(jsSourceHasLineStarts, (JSC::JSGlobalObject*, JSC::CallFrame* callFrame))
{
    auto* function = dynamicDowncast<JSC::JSFunction>(callFrame->argument(0));
    if (!function || function->isHostFunction())
        return JSValue::encode(jsUndefined());
    return JSValue::encode(jsBoolean(function->jsExecutable()->source().provider()->lineStartTableIsBuilt()));
}

} // namespace Bun

// What StringImpl::hash() returns for an 8-bit string with these bytes; `bun build --compile` records it per module.
extern "C" uint32_t Bun__WTFStringHashLatin1(const Latin1Character* characters, size_t length)
{
    return StringHasher::computeHashAndMaskTop8Bits(std::span { characters, length });
}

extern "C" uint32_t Bun__WTFStringHashUTF16(const char16_t* characters, size_t length)
{
    return StringHasher::computeHashAndMaskTop8Bits(std::span { characters, length });
}
