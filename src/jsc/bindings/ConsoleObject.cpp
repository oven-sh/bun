#include "root.h"

#include "JavaScriptCore/ArgList.h"
#include "headers.h"
#include "BunJSThreads.h"
#include "ConsoleObject.h"
#include "NodeDiagnosticsChannel.h"
#include "ZigGlobalObject.h"

#include <JavaScriptCore/ConsoleClient.h>
#include <JavaScriptCore/ConsoleMessage.h>
#include <JavaScriptCore/JSString.h>
#include <JavaScriptCore/ScriptArguments.h>
#include <wtf/text/WTFString.h>

#include <JavaScriptCore/JSGlobalObjectInspectorController.h>
#include <JavaScriptCore/JSGlobalObjectDebuggable.h>
#include <JavaScriptCore/ConsoleClient.h>

#include "GCDefferalContext.h"
#include <JavaScriptCore/InspectorScriptProfilerAgent.h>
#include <JavaScriptCore/InspectorDebuggerAgent.h>
#include <JavaScriptCore/InspectorConsoleAgent.h>

namespace Bun {
using namespace JSC;
using namespace Inspector;

using ScriptArguments = Inspector::ScriptArguments;
using MessageType = JSC::MessageType;
using MessageLevel = JSC::MessageLevel;
using JSGlobalObject = JSC::JSGlobalObject;

using String = WTF::String;

// The inspector's agents belong to the thread that made the realm.
static bool reportsToInspector(JSGlobalObject* globalObject)
{
    return globalObject->inspectable() && !JSC::getVM(globalObject).isThreadVM();
}

void ConsoleObject::messageWithTypeAndLevel(MessageType type, MessageLevel level,
    JSC::JSGlobalObject* globalObject,
    Ref<ScriptArguments>&& arguments)
{
    auto& vm = JSC::getVM(globalObject);
    auto scope = DECLARE_THROW_SCOPE(vm);
    if (reportsToInspector(globalObject)) {
        if (auto client = globalObject->inspectorController().consoleClient()) {
            client->messageWithTypeAndLevel(type, level, globalObject, arguments.copyRef());
            RETURN_IF_EXCEPTION(scope, );
        }
    }
    auto args = arguments.ptr();
    JSC::EncodedJSValue jsArgs[255];

    auto count = std::min(args->argumentCount(), (size_t)255);
    for (size_t i = 0; i < count; i++) {
        auto val = args->argumentAt(i);
        jsArgs[i] = JSC::JSValue::encode(val);
    }

    if (type == MessageType::Table && count >= 2 && !args->argumentAt(1).isUndefined() && !Bun::isJSArrayEvenIfRestricted(args->argumentAt(1))) [[unlikely]] {
        JSC::throwTypeError(globalObject, scope, "The \"properties\" argument must be an instance of Array."_s);
        return;
    }

    MarkedArgumentBuffer printed;
    bool isReplaced = publishConsoleCall(defaultGlobalObject(globalObject), type, level, *args, printed, std::size(jsArgs));
    // publishConsoleCall() has checked `printed` for overflow unless it left with an exception.
    RETURN_IF_EXCEPTION(scope, printed.overflowCheckNotNeeded());
    if (isReplaced) [[unlikely]] {
        count = printed.size();
        for (size_t i = 0; i < count; i++)
            jsArgs[i] = JSC::JSValue::encode(printed.at(i));
    }

    RELEASE_AND_RETURN(scope, Bun__ConsoleObject__messageWithTypeAndLevel(static_cast<uint32_t>(type), static_cast<uint32_t>(level), globalObject, jsArgs, count));
}

extern "C" SYSV_ABI void Bun__ConsoleObject__printOneText(uint32_t level, JSC::JSGlobalObject*, JSC::EncodedJSValue);

static JSC::EncodedJSValue printValues(JSC::JSGlobalObject* globalObject, const JSC::EncodedJSValue* values, size_t count, MessageLevel level)
{
    auto& vm = JSC::getVM(globalObject);
    auto scope = DECLARE_THROW_SCOPE(vm);
    auto client = globalObject->consoleClient();
    if (!client)
        return JSValue::encode(jsUndefined());
    if (count != 1 || !JSValue::decode(values[0]).isString() || globalObject->inspectable() || !globalObject->inherits<Zig::GlobalObject>()) {
        Vector<JSC::Strong<JSC::Unknown>> arguments;
        arguments.reserveInitialCapacity(count);
        for (size_t index = 0; index < count; ++index)
            arguments.append({ vm, JSValue::decode(values[index]) });
        client->logWithLevel(globalObject, ScriptArguments::create(globalObject, WTF::move(arguments)), level);
    } else
        Bun__ConsoleObject__printOneText(static_cast<uint32_t>(level), globalObject, values[0]);
    RETURN_IF_EXCEPTION(scope, {});
    return JSValue::encode(jsUndefined());
}

// AOT-compiled code calls these directly for `console.log(..)` and its kin (`directEntry` in the table of built-ins).
extern "C" SYSV_ABI JSC::EncodedJSValue Bun__ConsoleObject__logValues(JSC::JSGlobalObject* globalObject, const JSC::EncodedJSValue* values, size_t count) { return printValues(globalObject, values, count, MessageLevel::Log); }
extern "C" SYSV_ABI JSC::EncodedJSValue Bun__ConsoleObject__infoValues(JSC::JSGlobalObject* globalObject, const JSC::EncodedJSValue* values, size_t count) { return printValues(globalObject, values, count, MessageLevel::Info); }
extern "C" SYSV_ABI JSC::EncodedJSValue Bun__ConsoleObject__debugValues(JSC::JSGlobalObject* globalObject, const JSC::EncodedJSValue* values, size_t count) { return printValues(globalObject, values, count, MessageLevel::Debug); }
extern "C" SYSV_ABI JSC::EncodedJSValue Bun__ConsoleObject__warnValues(JSC::JSGlobalObject* globalObject, const JSC::EncodedJSValue* values, size_t count) { return printValues(globalObject, values, count, MessageLevel::Warning); }
extern "C" SYSV_ABI JSC::EncodedJSValue Bun__ConsoleObject__errorValues(JSC::JSGlobalObject* globalObject, const JSC::EncodedJSValue* values, size_t count) { return printValues(globalObject, values, count, MessageLevel::Error); }

void ConsoleObject::count(JSGlobalObject* globalObject, const String& label)
{
    auto input = Bun::toString(label);
    Bun__ConsoleObject__count(globalObject, &input);
}

void ConsoleObject::countReset(JSGlobalObject* globalObject, const String& label)
{
    auto input = Bun::toString(label);
    Bun__ConsoleObject__countReset(globalObject, &input);
}

void ConsoleObject::takeHeapSnapshot(JSC::JSGlobalObject* globalObject, const String&)
{
    Bun__ConsoleObject__takeHeapSnapshot(globalObject);
}
void ConsoleObject::time(JSGlobalObject*, const String& label)
{
    auto input = Bun::toString(label);
    Bun__ConsoleObject__time(&input);
}
void ConsoleObject::timeLog(JSGlobalObject* globalObject, const String& label,
    Ref<ScriptArguments>&& arguments)
{
    auto input = Bun::toString(label);

    auto args = arguments.ptr();
    JSC::EncodedJSValue jsArgs[255];
    auto count = std::min(args->argumentCount(), (size_t)255);
    for (size_t i = 0; i < count; i++) {
        auto val = args->argumentAt(i);
        jsArgs[i] = JSC::JSValue::encode(val);
    }

    Bun__ConsoleObject__timeLog(globalObject, &input, jsArgs, count);
}
void ConsoleObject::timeEnd(JSGlobalObject* globalObject, const String& label)
{
    auto input = Bun::toString(label);
    Bun__ConsoleObject__timeEnd(globalObject, &input);
}
void ConsoleObject::timeStamp(JSGlobalObject*, Ref<ScriptArguments>&&) {}
void ConsoleObject::record(JSGlobalObject*, Ref<ScriptArguments>&&) {}
void ConsoleObject::recordEnd(JSGlobalObject*, Ref<ScriptArguments>&&) {}
void ConsoleObject::screenshot(JSGlobalObject*, Ref<ScriptArguments>&&)
{
}

void ConsoleObject::profile(JSC::JSGlobalObject* globalObject, const String& title)
{
    if (reportsToInspector(globalObject)) {
        if (auto client = globalObject->inspectorController().consoleClient()) {
            client->profile(globalObject, title);
        }
    }
}

void ConsoleObject::profileEnd(JSC::JSGlobalObject* globalObject, const String& title)
{
    if (reportsToInspector(globalObject)) {
        if (auto client = globalObject->inspectorController().consoleClient()) {
            client->profileEnd(globalObject, title);
        }
    }
}

}
