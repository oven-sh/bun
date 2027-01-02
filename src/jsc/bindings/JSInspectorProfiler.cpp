#include "root.h"
#include "helpers.h"
#include "BunCPUProfiler.h"
#include "JSDOMOperation.h"
#include "NodeValidator.h"
#include "BunClientData.h"
#include "InternalModuleRegistry.h"
#include "JSCommonJSModule.h"
#include "ZigGlobalObject.h"
#include "ZigSourceProvider.h"
#include "headers.h"
#include <JavaScriptCore/JSGlobalObject.h>
#include <JavaScriptCore/VM.h>
#include <JavaScriptCore/Error.h>
#include <JavaScriptCore/ControlFlowProfiler.h>
#include <JavaScriptCore/FunctionHasExecutedCache.h>
#include <JavaScriptCore/HeapIterationScope.h>
#include <JavaScriptCore/MarkedSpaceInlines.h>
#include <JavaScriptCore/ScriptExecutable.h>
#include <JavaScriptCore/SourceProvider.h>
#include <JavaScriptCore/SubspaceInlines.h>
#include <wtf/JSONValues.h>

using namespace JSC;

JSC_DECLARE_HOST_FUNCTION(jsFunction_startCPUProfiler);
JSC_DEFINE_HOST_FUNCTION(jsFunction_startCPUProfiler, (JSGlobalObject * globalObject, CallFrame*))
{
    Bun::startCPUProfiler(globalObject->vm());
    return JSValue::encode(jsUndefined());
}

JSC_DECLARE_HOST_FUNCTION(jsFunction_stopCPUProfiler);
JSC_DEFINE_HOST_FUNCTION(jsFunction_stopCPUProfiler, (JSGlobalObject * globalObject, CallFrame*))
{
    auto& vm = globalObject->vm();
    WTF::String result;
    Bun::stopCPUProfiler(vm, &result, nullptr);
    return JSValue::encode(jsString(vm, result.impl()));
}

JSC_DECLARE_HOST_FUNCTION(jsFunction_setCPUSamplingInterval);
JSC_DEFINE_HOST_FUNCTION(jsFunction_setCPUSamplingInterval, (JSGlobalObject * globalObject, CallFrame* callFrame))
{
    auto& vm = globalObject->vm();
    auto scope = DECLARE_THROW_SCOPE(vm);

    if (callFrame->argumentCount() < 1) {
        throwVMError(globalObject, scope, createNotEnoughArgumentsError(globalObject));
        return {};
    }

    int interval;
    Bun::V::validateInteger(scope, globalObject, callFrame->uncheckedArgument(0), "interval"_s, jsNumber(1), jsUndefined(), &interval);
    RETURN_IF_EXCEPTION(scope, {});

    Bun::setSamplingInterval(interval);
    return JSValue::encode(jsUndefined());
}

JSC_DECLARE_HOST_FUNCTION(jsFunction_isCPUProfilerRunning);
JSC_DEFINE_HOST_FUNCTION(jsFunction_isCPUProfilerRunning, (JSGlobalObject*, CallFrame*))
{
    return JSValue::encode(jsBoolean(Bun::isCPUProfilerRunning()));
}

// Precise code coverage via JSC's control-flow profiler. Unlike V8 (which
// deopts and instruments already-compiled code), only functions compiled from
// this point on are instrumented: JSC's own toggle recompiles everything
// (deleteAllCode when idle), which would corrupt suspended TLA module bodies.
//
// Compiled instrumented code writes through raw BasicBlockLocation pointers the
// profiler owns (op_profile_control_flow), so without that recompile the
// profiler can never be freed again once code has been compiled against it: it
// is enabled once and stays for the VM's lifetime. "stop" only lets go of the
// scripts that were kept for the report.
JSC_DECLARE_HOST_FUNCTION(jsFunction_startPreciseCoverage);
JSC_DEFINE_HOST_FUNCTION(jsFunction_startPreciseCoverage, (JSGlobalObject * globalObject, CallFrame*))
{
    auto& vm = globalObject->vm();
    if (!vm.controlFlowProfiler())
        vm.enableControlFlowProfiler();
    WebCore::clientData(vm)->preciseCoverageSessions++;
    return JSValue::encode(jsUndefined());
}

JSC_DECLARE_HOST_FUNCTION(jsFunction_stopPreciseCoverage);
JSC_DEFINE_HOST_FUNCTION(jsFunction_stopPreciseCoverage, (JSGlobalObject * globalObject, CallFrame*))
{
    auto* clientData = WebCore::clientData(globalObject->vm());
    clientData->preciseCoverageSessions--;
    if (!clientData->isCollectingCoverage())
        clientData->vmScriptsKeptForCoverage.clear();
    return JSValue::encode(jsUndefined());
}

using ProvidersByID = Vector<std::pair<SourceID, Ref<JSC::SourceProvider>>>;

__attribute__((minsize)) static ProvidersByID liveAndKeptScriptProviders(VM& vm)
{
    ProvidersByID providers;
    HashSet<SourceID> seenSourceIDs;
    {
        HeapIterationScope iterationScope(vm.heap);
        vm.heap.forEachScriptExecutableSpace([&](auto& spaceAndSet) {
            spaceAndSet.space.forEachLiveCell([&](HeapCell* cell, HeapCell::Kind) {
                auto* executable = static_cast<ScriptExecutable*>(cell);
                auto* provider = executable->source().provider();
                if (!provider)
                    return;
                if (!seenSourceIDs.add(provider->asID()).isNewEntry)
                    return;
                providers.append({ provider->asID(), Ref { *provider } });
            });
        });
    }
    for (auto& kept : WebCore::clientData(vm)->vmScriptsKeptForCoverage) {
        if (!seenSourceIDs.contains(kept.key))
            providers.append({ kept.key, kept.value });
    }
    return providers;
}

extern "C" void Bun__VM__startV8Coverage(void* bunVM);
extern "C" void Bun__logUnhandledException(JSC::EncodedJSValue exception);

JSC_DECLARE_HOST_FUNCTION(jsFunction_startV8Coverage);
JSC_DEFINE_HOST_FUNCTION_WITH_ATTRIBUTES(jsFunction_startV8Coverage, __attribute__((minsize)), (JSGlobalObject * globalObject, CallFrame*))
{
    auto& vm = globalObject->vm();
    if (!vm.controlFlowProfiler())
        vm.enableControlFlowProfiler();
    WebCore::clientData(vm)->keepsModulesForCoverage = true;
    Bun__VM__startV8Coverage(bunVM(globalObject));
    return JSValue::encode(jsUndefined());
}

extern "C" BunString CodeCoverage__takeV8Functions(JSC::VM*, int sourceID, const BunString* sourceURL, const BunString* compiled, const BunString* written, bool isTranspiled, uint32_t wrapperPrefixLength);

// `describe(url, isTranspiled, text)` answers the URL to report and the text that the offsets are for, or undefined.
// Returns the JSON of a ScriptCoverage[].
JSC_DECLARE_HOST_FUNCTION(jsFunction_collectV8Coverage);
JSC_DEFINE_HOST_FUNCTION_WITH_ATTRIBUTES(jsFunction_collectV8Coverage, __attribute__((minsize)), (JSGlobalObject * globalObject, CallFrame* callFrame))
{
    auto& vm = globalObject->vm();
    auto scope = DECLARE_THROW_SCOPE(vm);
    JSValue describe = callFrame->argument(0);
    ProvidersByID providers;
    for (auto& provider : WebCore::clientData(vm)->modulesKeptForCoverage)
        providers.append({ provider->asID(), provider });
    size_t moduleCount = providers.size();
    providers.appendVector(liveAndKeptScriptProviders(vm));

    StringBuilder result { WTF::OverflowPolicy::RecordOverflow };
    result.append('[');
    HashSet<SourceID> seenSourceIDs;
    for (size_t i = 0; i < providers.size(); i++) {
        SourceID sourceID = providers[i].first;
        auto& provider = providers[i].second.get();
        if (provider.sourceURL().isEmpty() || !seenSourceIDs.add(sourceID).isNewEntry)
            continue;
        bool isTranspiled = i < moduleCount && !static_cast<Zig::SourceProvider&>(provider).m_alreadyBundled;
        String compiled = provider.source().toStringWithoutCopying();
        // Module.prototype._compile()
        unsigned wrapperPrefixLength = !isTranspiled && compiled.startsWith(Bun::commonJSDefaultWrapperStart) ? Bun::commonJSDefaultWrapperStart.length() : 0;
        unsigned wrapperSuffixLength = wrapperPrefixLength && compiled.endsWith(Bun::commonJSDefaultWrapperEnd) ? Bun::commonJSDefaultWrapperEnd.length() + 1 : 0;

        MarkedArgumentBuffer arguments;
        arguments.append(jsString(vm, provider.sourceURL().impl()));
        arguments.append(jsBoolean(isTranspiled));
        arguments.append(jsString(vm, StringView(compiled).substring(wrapperPrefixLength, compiled.length() - wrapperPrefixLength - wrapperSuffixLength).toString().impl()));
        JSValue description = JSC::call(globalObject, describe, jsUndefined(), arguments, "describe is not a function"_s);
        RETURN_IF_EXCEPTION(scope, {});
        if (description.isUndefined())
            continue;
        std::array<String, 2> urlAndText;
        for (unsigned index = 0; index < urlAndText.size(); index++) {
            JSValue value = description.get(globalObject, index);
            RETURN_IF_EXCEPTION(scope, {});
            urlAndText[index] = value.toWTFString(globalObject);
            RETURN_IF_EXCEPTION(scope, {});
        }

        BunString sourceURL = Bun::toString(provider.sourceURL());
        BunString compiledText = Bun::toString(compiled);
        BunString originalText = Bun::toString(urlAndText[1]);
        String functions = CodeCoverage__takeV8Functions(&vm, sourceID, &sourceURL, &compiledText, &originalText, isTranspiled, wrapperPrefixLength).transferToWTFString();
        if (functions.isEmpty())
            continue;
        result.append(result.length() > 1 ? ","_s : ""_s, "{\"scriptId\":\""_s, sourceID, "\",\"url\":"_s);
        result.appendQuotedJSONString(urlAndText[0]);
        result.append(",\"functions\":["_s, functions, "]}"_s);
    }
    result.append(']');
    if (result.hasOverflowed()) [[unlikely]] {
        throwOutOfMemoryError(globalObject, scope);
        return {};
    }
    return JSValue::encode(jsString(vm, result.toString().impl()));
}

extern "C" [[ZIG_EXPORT(nothrow)]] void Bun__endV8Coverage(Zig::GlobalObject* globalObject)
{
    auto& vm = JSC::getVM(globalObject);
    auto scope = DECLARE_TOP_EXCEPTION_SCOPE(vm);
    JSValue coverage = Bun::DeclaredModuleLoad::requireForCommandLine(globalObject, Bun::InternalModuleRegistry::InternalV8Coverage);
    if (!scope.exception()) {
        JSValue endCoverage = coverage.get(globalObject, Identifier::fromString(vm, "endCoverage"_s));
        if (!scope.exception())
            JSC::call(globalObject, endCoverage, ArgList(), "endCoverage is not a function"_s);
    }
    if (auto* exception = scope.exception()) [[unlikely]] {
        // The VM is already on its way out.
        if (scope.tryClearException())
            Bun__logUnhandledException(JSC::JSValue::encode(exception));
    }
}

// Returns a JSON string describing every script the control flow profiler has
// data for: [{ url, scriptId, sourceLength, blocks: [[start, end, count]],
// functions: [[start, end, executed]] }]. The JS layer in node/inspector.ts
// reshapes this into the V8 ScriptCoverage format.
JSC_DECLARE_HOST_FUNCTION(jsFunction_collectPreciseCoverage);
JSC_DEFINE_HOST_FUNCTION_WITH_ATTRIBUTES(jsFunction_collectPreciseCoverage, __attribute__((minsize)), (JSGlobalObject * globalObject, CallFrame*))
{
    auto& vm = globalObject->vm();
    auto* profiler = vm.controlFlowProfiler();
    if (!profiler)
        return JSValue::encode(jsNull());

    // Enumerate SourceIDs by walking only the four ScriptExecutable subspaces
    // (not the whole heap). Providers whose executables were all GC'd are not
    // reported, except those of node:vm. Offsets index the transpiled source for Bun-loaded modules;
    // Bun appends an inline //# sourceMappingURL, so consumers that read the
    // script source (v8-to-istanbul) can remap.
    auto providers = liveAndKeptScriptProviders(vm);

    auto scripts = JSON::Array::create();
    for (auto& [sourceID, provider] : providers) {
        auto blocks = profiler->getBasicBlocksForSourceIDWithoutFunctionRange(sourceID, vm, JSC::ControlFlowProfiler::Gaps::With);
        auto functionRanges = vm.functionHasExecutedCache()->getFunctionRanges(sourceID);
        if (blocks.isEmpty() && functionRanges.isEmpty())
            continue;

        auto script = JSON::Object::create();
        // A `//# sourceURL` directive overrides the script's resource name,
        // like it does in V8's coverage output.
        const String& sourceURLDirective = provider->sourceURLDirective();
        script->setString("url"_s, (sourceURLDirective.isEmpty() ? provider->sourceURL() : sourceURLDirective).impl());
        script->setDouble("scriptId"_s, static_cast<double>(sourceID));
        script->setDouble("sourceLength"_s, static_cast<double>(provider->source().length()));

        // JSC's ranges include their last character; V8's end after it.
        auto blockArray = JSON::Array::create();
        for (const auto& block : blocks) {
            // V8 has no range for a part of a loop header.
            if (block.m_isInLoopHeader)
                continue;
            auto range = JSON::Array::create();
            range->pushInteger(block.m_startOffset);
            range->pushInteger(block.m_endOffset + 1);
            range->pushDouble(static_cast<double>(block.m_executionCount));
            blockArray->pushValue(WTF::move(range));
        }
        script->setValue("blocks"_s, WTF::move(blockArray));

        auto functionArray = JSON::Array::create();
        for (const auto& functionRange : functionRanges) {
            // V8 has a static block as a function, and a generator or an async function once.
            // The program has the whole-script entry.
            auto parseMode = std::get<3>(functionRange);
            if (JSC::isProgramOrModuleParseMode(parseMode) || JSC::isGeneratorOrAsyncFunctionBodyParseMode(parseMode))
                continue;
            auto range = JSON::Array::create();
            range->pushDouble(static_cast<double>(std::get<1>(functionRange)));
            range->pushDouble(static_cast<double>(std::get<2>(functionRange)) + 1);
            range->pushBoolean(std::get<0>(functionRange));
            functionArray->pushValue(WTF::move(range));
        }
        script->setValue("functions"_s, WTF::move(functionArray));

        scripts->pushValue(WTF::move(script));
    }

    return JSValue::encode(jsString(vm, scripts->toJSONString().releaseImpl()));
}
