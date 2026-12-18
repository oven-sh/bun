#include "headers.h"
#include "root.h"

#pragma once

namespace JSC {
class Structure;
class Identifier;
class SourceCode;
class SourceCodeKey;
class SourceProvider;
} // namespace JSC

#include <JavaScriptCore/CachedBytecode.h>
#include <JavaScriptCore/CoverageCounters.h>
#include <JavaScriptCore/JSGlobalObject.h>
#include <JavaScriptCore/JSTypeInfo.h>
#include <JavaScriptCore/SourceCode.h>
#include <JavaScriptCore/SourceProvider.h>
#include <JavaScriptCore/Structure.h>

namespace Bun {

// Puts the text in the report of `bun test --coverage` once anything is counted.
class CountedText {
    WTF_DEPRECATED_MAKE_FAST_ALLOCATED(CountedText);

public:
    explicit CountedText(std::unique_ptr<bun_CountedText>&&);
    void start();
    const JSC::CoverageCounters& counters() const LIFETIME_BOUND { return m_counters; }

private:
    const std::unique_ptr<bun_CountedText> m_text;
    JSC::CoverageCounters m_counters;
};

// A module can run without getting to a place.
inline void countStartOfModule(const JSC::SourceCode& code)
{
    if (auto* counters = code.provider()->coverageCounters()) [[unlikely]] {
        // No other thread writes it. The one that reports can be reading it.
        auto& count = counters->counts.back();
        WTF::atomicStore<MemoryOrder::Relaxed>(&count, count + 1);
    }
}

} // namespace Bun

namespace Zig {

class GlobalObject;
class SourceProvider;

// To be called before the text of an ES module is used. That of a .cjs or .cts file never runs if the file has run as CommonJS, so it takes the
// place of the other text in stack traces only here.
void willRunModuleText(GlobalObject*, SourceProvider&);
JSC::SourceOrigin toSourceOrigin(const String& sourceURL, bool isBuiltin);
class SourceProvider final : public JSC::SourceProvider {
    WTF_DEPRECATED_MAKE_FAST_ALLOCATED(SourceProvider);
    using Base = JSC::SourceProvider;
    using SourceOrigin = JSC::SourceOrigin;

public:
    static Ref<SourceProvider> create(
        Zig::GlobalObject*,
        ResolvedSource& resolvedSource,
        JSC::SourceProviderSourceType sourceType = JSC::SourceProviderSourceType::Module,
        bool isBuiltIn = false);
    ~SourceProvider();
    unsigned hash() const override;
    StringView source() const override;

    RefPtr<JSC::CachedBytecode> cachedBytecode() const final
    {
        return m_cachedBytecode.copyRef();
    };

    const JSC::CoverageCounters* coverageCounters() const final
    {
        return m_countedText ? &m_countedText->counters() : nullptr;
    }

    std::unique_ptr<bun_ModuleInfoDeserialized> m_moduleInfo;
    uint32_t m_tag { 0 };
    bool m_alreadyBundled { false };
    bool m_dependsOnMoreThanSource { false };
    // See willRunModuleText().
    bool m_mayNeverRun { false };
    // Set by IsolatedModuleCache::insert() and compared by lookup().
    uint64_t m_madeFromHash { 0 };

private:
    SourceProvider(void* bunVM, ResolvedSource& resolvedSource, Ref<WTF::StringImpl>&& sourceImpl,
        JSC::SourceTaintedOrigin taintedness,
        const SourceOrigin& sourceOrigin, WTF::String&& sourceURL,
        const TextPosition& startPosition, JSC::SourceProviderSourceType sourceType)
        : Base(sourceOrigin, WTF::move(sourceURL), String(), taintedness, startPosition, sourceType, resolvedSource.is_static ? JSC::SourceProvenance::Static : JSC::SourceProvenance::GeneratedAtRuntime)
        , m_moduleInfo(WTF::move(resolvedSource.module_info))
        , m_tag(resolvedSource.tag)
        , m_alreadyBundled(resolvedSource.already_bundled)
        , m_dependsOnMoreThanSource(resolvedSource.depends_on_more_than_source)
        , m_bunVM(bunVM)
        , m_source(WTF::move(sourceImpl))
        , m_countedText(resolvedSource.coverage ? makeUnique<Bun::CountedText>(WTF::move(resolvedSource.coverage)) : nullptr)
    {
    }

    // Stored directly (not via the creating global) so the destructor stays
    // valid when the provider outlives its global under --isolate caching.
    void* m_bunVM;
    RefPtr<JSC::CachedBytecode> m_cachedBytecode;
    Ref<WTF::StringImpl> m_source;
    const std::unique_ptr<Bun::CountedText> m_countedText;
    unsigned m_hash = 0;
};

} // namespace Zig

namespace Bun {

// JSC's bytecode encoder aborts on a string of 2^27 or more characters unless it encodes against a string table.
// Call this after `source`'s unlinked code is generated.
bool hasStringTooLongForBytecodeCache(JSC::VM&, const JSC::SourceCode& source);

// Bytecode that is a section of the executable: not owned, and there for the life of the process. `entryOffset` is where
// the module's cache entry starts in `bytes` when they are the one payload of a link.
inline Ref<JSC::CachedBytecode> embeddedBytecode(std::span<uint8_t> bytes, uint32_t entryOffset)
{
    Ref<JSC::CachedBytecode> bytecode = JSC::CachedBytecode::create(bytes, nullptr, {});
    bytecode->setPayloadIsPersistent();
    bytecode->setEntryOffset(entryOffset);
    return bytecode;
}

// bun_bundler::bytecode_order::CodeNamesRef. `functions` is sorted by (start, kind), each once; none for a text without names.
struct BytecodeOrderNamesRef {
    uint64_t module;
    const JSC::BytecodeOrderNames::Function* functions;
    size_t functionCount;

    JSC::BytecodeOrderNames view() const
    {
        static_assert(sizeof(JSC::BytecodeOrderNames::Function) == 16 && offsetof(JSC::BytecodeOrderNames::Function, key) == 0 && offsetof(JSC::OrderFunctionKey, kind) == 4 && offsetof(JSC::BytecodeOrderNames::Function, name) == 8, "FunctionIdentity");
        static_assert(!static_cast<uint8_t>(JSC::OrderFunctionKind::Function) && static_cast<uint8_t>(JSC::OrderFunctionKind::InnerBody) == 1 && static_cast<uint8_t>(JSC::OrderFunctionKind::ClassFields) == 2 && static_cast<uint8_t>(JSC::OrderFunctionKind::DefaultConstructor) == 3, "FunctionKind");
        std::span span { functions, functionCount };
        ASSERT(std::ranges::is_sorted(span, {}, &JSC::BytecodeOrderNames::Function::key));
        ASSERT(std::ranges::adjacent_find(span, {}, &JSC::BytecodeOrderNames::Function::key) == span.end());
        return { module, span };
    }
};

JSC_DECLARE_HOST_FUNCTION(jsSourceHasLineStarts);
JSC_DECLARE_HOST_FUNCTION(jsCheckCoverageCounters);

} // namespace Bun
