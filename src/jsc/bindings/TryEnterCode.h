#pragma once

#include "root.h"

#include <JavaScriptCore/ExecutableBaseInlines.h>
#include <JavaScriptCore/FunctionCodeBlock.h>
#include <JavaScriptCore/LLIntThunks.h>
#include <JavaScriptCore/VMEntryScopeInlines.h>
#include <JavaScriptCore/VMInlines.h>

namespace WebCore {

// A function that has code already is entered as callMicrotask() of JSMicrotask.cpp enters it, without a ProtoCallFrame.
template<auto vmEntry, typename... Arguments>
ALWAYS_INLINE std::optional<JSC::JSValue> tryEnterCode(JSC::JSGlobalObject* globalObject, JSC::ThrowScope& scope, JSC::JSObject* function, const JSC::CallData& callData, JSC::EncodedJSValue thisValue, Arguments... arguments)
{
    auto& vm = scope.vm();
    if (callData.type != JSC::CallData::Type::JS || globalObject->hasDebugger() || vm.disallowVMEntryCount || scope.exception())
        return std::nullopt;
    JSC::VMEntryScope entryScope(vm, callData.js.scope->realm());
    auto* executable = callData.js.functionExecutable;
    auto* codeBlock = executable->hasJITCodeForCall() ? executable->codeBlockForCall() : nullptr;
    constexpr unsigned argumentCountIncludingThis = 1 + sizeof...(arguments);
    if (!codeBlock || codeBlock->numParameters() > argumentCountIncludingThis || !vm.isSafeToRecurseSoft()) [[unlikely]]
        return std::nullopt;
    auto returned = vmEntry(executable->generatedJITCodeAddressForCall(), &vm, codeBlock, function, JSC::JSValue::decode(thisValue), nullptr, JSC::JSValue::decode(arguments)...);
    vm.didEnterVM = true;
    return JSC::JSValue::decode(returned);
}

} // namespace WebCore
