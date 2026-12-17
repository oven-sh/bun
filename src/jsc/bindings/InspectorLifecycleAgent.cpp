#include "InspectorLifecycleAgent.h"
#include "BunModuleRegistry.h"
#include "ZigGlobalObject.h"
#include <JavaScriptCore/InspectorFrontendRouter.h>
#include <JavaScriptCore/InspectorBackendDispatcher.h>
#include <JavaScriptCore/JSGlobalObject.h>
#include <JavaScriptCore/JSModuleLoader.h>
#include <JavaScriptCore/ModuleRegistryEntry.h>
#include <wtf/text/WTFString.h>
#include <JavaScriptCore/ScriptCallStackFactory.h>
#include <JavaScriptCore/ScriptArguments.h>
#include <JavaScriptCore/ConsoleMessage.h>
#include <JavaScriptCore/InspectorConsoleAgent.h>
#include <JavaScriptCore/JSGlobalObjectDebuggable.h>
#include <JavaScriptCore/JSGlobalObjectInspectorController.h>
#include "ConsoleObject.h"
#include <wtf/TZoneMallocInlines.h>
#include <JavaScriptCore/JSMap.h>
#include <JavaScriptCore/IteratorOperations.h>
#include <JavaScriptCore/JSMapIterator.h>
#include <JavaScriptCore/IterationKind.h>
#include <JavaScriptCore/TopExceptionScope.h>
#include "BunProcess.h"
#include "StringSizeLimit.h"
#include "headers.h"

namespace Inspector {

WTF_MAKE_TZONE_ALLOCATED_IMPL(InspectorLifecycleAgent);

// Rust bindings implementation
extern "C" {

void Bun__LifecycleAgentEnable(Inspector::InspectorLifecycleAgent* agent);
void Bun__LifecycleAgentDisable(Inspector::InspectorLifecycleAgent* agent);

void Bun__LifecycleAgentReportError(Inspector::InspectorLifecycleAgent* agent, ZigException* exception)
{
    ASSERT(exception);
    ASSERT(agent);

    agent->reportError(*exception);
}
}

InspectorLifecycleAgent::InspectorLifecycleAgent(JSC::JSGlobalObject& globalObject)
    : InspectorAgentBase("LifecycleReporter"_s)
    , m_globalObject(globalObject)
    , m_backendDispatcher(LifecycleReporterBackendDispatcher::create(m_globalObject.inspectorController().backendDispatcher(), this))
    , m_frontendDispatcher(makeUnique<LifecycleReporterFrontendDispatcher>(const_cast<FrontendRouter&>(m_globalObject.inspectorController().frontendRouter())))
{
}

InspectorLifecycleAgent::~InspectorLifecycleAgent()
{
    if (m_enabled) {
        Bun__LifecycleAgentDisable(this);
    }
}

void InspectorLifecycleAgent::didCreateFrontendAndBackend()
{
}

void InspectorLifecycleAgent::willDestroyFrontendAndBackend(DisconnectReason)
{
    (void)disable();
}

Protocol::ErrorStringOr<void> InspectorLifecycleAgent::enable()
{
    if (m_enabled)
        return {};

    m_enabled = true;
    Bun__LifecycleAgentEnable(this);
    return {};
}

Protocol::ErrorStringOr<void> InspectorLifecycleAgent::disable()
{
    if (!m_enabled)
        return {};

    m_enabled = false;
    Bun__LifecycleAgentDisable(this);
    return {};
}

void InspectorLifecycleAgent::reportError(ZigException& exception)
{
    if (!m_enabled)
        return;

    // The event is sent as one JSON string, and WTF reserves six characters for each one that it quotes.
    constexpr size_t quotedCharacterLength = 6;
    constexpr unsigned truncatedLength = 64 * 1024;
    // Every string can be added at the truncated length, and the rest of the event is shorter than one more.
    size_t reservedLength = (exception.stack.source_lines_len + exception.stack.frames_len + 3) * truncatedLength * quotedCharacterLength;
    auto toStringThatFits = [&](const Bun::OwnedString& owned) {
        String string = owned.toWTFString();
        if (Bun::exceedsStringLimit(reservedLength + string.length() * quotedCharacterLength))
            return string.left(truncatedLength);
        reservedLength += string.length() * quotedCharacterLength;
        return string;
    };

    String message = toStringThatFits(exception.message);
    String name = toStringThatFits(exception.name);

    Ref<JSON::ArrayOf<String>> urls = JSON::ArrayOf<String>::create();
    Ref<JSON::ArrayOf<int>> lineColumns = JSON::ArrayOf<int>::create();
    Ref<JSON::ArrayOf<String>> sourceLines = JSON::ArrayOf<String>::create();

    for (size_t i = 0; i < exception.stack.source_lines_len; i++) {
        sourceLines->addItem(toStringThatFits(exception.stack.source_lines_ptr[i]));
    }

    for (size_t i = 0; i < exception.stack.frames_len; i++) {
        ZigStackFrame* frame = &exception.stack.frames_ptr[i];
        lineColumns->addItem(frame->position.line_zero_based + 1);
        lineColumns->addItem(frame->position.column_zero_based + 1);
        urls->addItem(toStringThatFits(frame->source_url));
    }

    // error(const String& message, const String& name, Ref<JSON::ArrayOf<String>>&& urls, Ref<JSON::ArrayOf<int>>&& lineColumns, Ref<JSON::ArrayOf<String>>&& sourceLines);
    m_frontendDispatcher->error(WTF::move(message), WTF::move(name), WTF::move(urls), WTF::move(lineColumns), WTF::move(sourceLines));
}

Protocol::ErrorStringOr<void> InspectorLifecycleAgent::preventExit()
{
    m_preventingExit = true;
    return {};
}

Protocol::ErrorStringOr<void> InspectorLifecycleAgent::stopPreventingExit()
{
    m_preventingExit = false;
    return {};
}

using ModuleGraph = std::tuple<Ref<JSON::ArrayOf<String>> /* esm */, Ref<JSON::ArrayOf<String>> /* cjs */, String /* cwd */, String /* main */, Ref<JSON::ArrayOf<String>> /* argv */>;

Protocol::ErrorStringOr<ModuleGraph> InspectorLifecycleAgent::getModuleGraph()
{
    auto& vm = m_globalObject.vm();
    // The caller is the generated protocol dispatcher, which never does JSC
    // exception checks, so exceptions must not escape this function: report
    // them as a protocol error and clear them (keeping only termination).
    auto scope = DECLARE_TOP_EXCEPTION_SCOPE(vm);
    auto fail = [&](WTF::ASCIILiteral message) {
        (void)scope.tryClearException();
        return makeUnexpected(ErrorString { message });
    };

    auto* global = defaultGlobalObject(&m_globalObject);
    auto* cjsMap = global->requireMap();

    Ref<JSON::ArrayOf<String>> esm = JSON::ArrayOf<String>::create();
    {
        Vector<String> keys;
        Bun::forEachModuleRegistrySpecifier(global->moduleLoader(), [&](UniquedStringImpl* specifier, JSC::ModuleRegistryEntry*) {
            keys.append(String { specifier });
        });
        // ModuleMap is hash-ordered; sort so the inspector output is stable.
        std::sort(keys.begin(), keys.end(), WTF::codePointCompareLessThan);
        for (auto& k : keys)
            esm->addItem(k);
    }

    Ref<JSON::ArrayOf<String>> cjs = JSON::ArrayOf<String>::create();
    {
        auto iter2 = JSC::JSMapIterator::create(vm, global->mapIteratorStructure(), cjsMap, JSC::IterationKind::Keys);
        RETURN_IF_EXCEPTION(scope, fail("Failed to create iterator"_s));
        JSC::JSValue value;
        while (iter2->next(global, value)) {
            RETURN_IF_EXCEPTION(scope, fail("Failed to iterate over cjs map"_s));
            cjs->addItem(value.toWTFString(global));
            RETURN_IF_EXCEPTION(scope, fail("Failed to add item to cjs array"_s));
        }
        RETURN_IF_EXCEPTION(scope, fail("Failed to iterate over cjs map"_s));
    }

    auto* process = global->processObject();

    Ref<JSON::ArrayOf<String>> argv = JSON::ArrayOf<String>::create();
    {
        // process.argv is writable, so this can be any value.
        auto argvValue = process->getArgv(global);
        RETURN_IF_EXCEPTION(scope, fail("Failed to get argv"_s));
        if (auto* array = dynamicDowncast<JSC::JSArray>(argvValue)) {
            for (size_t i = 0, length = array->length(); i < length; i++) {
                auto value = array->getIndex(global, i);
                RETURN_IF_EXCEPTION(scope, fail("Failed to get value at index"_s));
                auto string = value.toWTFString(global);
                RETURN_IF_EXCEPTION(scope, fail("Failed to convert value to string"_s));
                argv->addItem(string);
            }
        }
    }

    String main;
    {
        auto& builtinNames = Bun::builtinNames(vm);
        auto value = global->bunObject()->get(global, builtinNames.mainPublicName());
        RETURN_IF_EXCEPTION(scope, fail("Failed to get main"_s));
        main = value.toWTFString(global);
        RETURN_IF_EXCEPTION(scope, fail("Failed to convert value to string"_s));
    }

    String cwd;
    {
        auto cwdValue = JSC::JSValue::decode(Bun__Process__getCwd(&m_globalObject));
        RETURN_IF_EXCEPTION(scope, fail("Failed to get cwd"_s));
        cwd = cwdValue.toWTFString(global);
        RETURN_IF_EXCEPTION(scope, fail("Failed to convert value to string"_s));
    }

    return ModuleGraph { WTF::move(esm), WTF::move(cjs), WTF::move(cwd), WTF::move(main), WTF::move(argv) };
}

}
