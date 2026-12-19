/*
 * Copyright (C) 2026 Anthropic PBC.
 *
 * Redistribution and use in source and binary forms, with or without
 * modification, are permitted provided that the following conditions
 * are met:
 * 1. Redistributions of source code must retain the above copyright
 *    notice, this list of conditions and the following disclaimer.
 * 2. Redistributions in binary form must reproduce the above copyright
 *    notice, this list of conditions and the following disclaimer in the
 *    documentation and/or other materials provided with the distribution.
 *
 * THIS SOFTWARE IS PROVIDED BY APPLE INC. ``AS IS'' AND ANY
 * EXPRESS OR IMPLIED WARRANTIES, INCLUDING, BUT NOT LIMITED TO, THE
 * IMPLIED WARRANTIES OF MERCHANTABILITY AND FITNESS FOR A PARTICULAR
 * PURPOSE ARE DISCLAIMED.  IN NO EVENT SHALL APPLE INC. OR
 * CONTRIBUTORS BE LIABLE FOR ANY DIRECT, INDIRECT, INCIDENTAL, SPECIAL,
 * EXEMPLARY, OR CONSEQUENTIAL DAMAGES (INCLUDING, BUT NOT LIMITED TO,
 * PROCUREMENT OF SUBSTITUTE GOODS OR SERVICES; LOSS OF USE, DATA, OR
 * PROFITS; OR BUSINESS INTERRUPTION) HOWEVER CAUSED AND ON ANY THEORY
 * OF LIABILITY, WHETHER IN CONTRACT, STRICT LIABILITY, OR TORT
 * (INCLUDING NEGLIGENCE OR OTHERWISE) ARISING IN ANY WAY OUT OF THE USE
 * OF THIS SOFTWARE, EVEN IF ADVISED OF THE POSSIBILITY OF SUCH DAMAGE.
 */

#include "config.h"
#include "AbstractModuleSourcePrototype.h"

#include "GetterSetter.h"
#include "JSCInlines.h"
#include "JSWebAssemblyModule.h"

namespace JSC {

static JSC_DECLARE_HOST_FUNCTION(abstractModuleSourceProtoGetterFuncToStringTag);

const ClassInfo AbstractModuleSourcePrototype::s_info = { "Object"_s, &Base::s_info, nullptr, nullptr, CREATE_METHOD_TABLE(AbstractModuleSourcePrototype) };

AbstractModuleSourcePrototype::AbstractModuleSourcePrototype(VM& vm, Structure* structure)
    : Base(vm, structure)
{
}

AbstractModuleSourcePrototype* AbstractModuleSourcePrototype::create(VM& vm, JSGlobalObject* globalObject, Structure* structure)
{
    auto* prototype = new (NotNull, allocateCell<AbstractModuleSourcePrototype>(vm)) AbstractModuleSourcePrototype(vm, structure);
    prototype->finishCreation(vm, globalObject);
    return prototype;
}

Structure* AbstractModuleSourcePrototype::createStructure(VM& vm, JSGlobalObject* globalObject, JSValue prototype)
{
    return Structure::create(vm, globalObject, prototype, TypeInfo(ObjectType, StructureFlags), info());
}

void AbstractModuleSourcePrototype::finishCreation(VM& vm, JSGlobalObject* globalObject)
{
    Base::finishCreation(vm);
    ASSERT(inherits(info()));

    JSFunction* toStringTagFunction = JSFunction::create(vm, globalObject, 0, "get [Symbol.toStringTag]"_s, abstractModuleSourceProtoGetterFuncToStringTag, ImplementationVisibility::Public);
    GetterSetter* toStringTagAccessor = GetterSetter::create(vm, globalObject, toStringTagFunction, nullptr);
    putDirectNonIndexAccessorWithoutTransition(vm, vm.propertyNames->toStringTagSymbol, toStringTagAccessor, PropertyAttribute::DontEnum | PropertyAttribute::ReadOnly | PropertyAttribute::Accessor);
}

// https://tc39.es/proposal-source-phase-imports/#sec-get-%abstractmodulesource%.prototype-%symbol.tostringtag%
JSC_DEFINE_HOST_FUNCTION(abstractModuleSourceProtoGetterFuncToStringTag, (JSGlobalObject* globalObject, CallFrame* callFrame))
{
#if ENABLE(WEBASSEMBLY)
    if (callFrame->thisValue().inherits<JSWebAssemblyModule>())
        return JSValue::encode(jsNontrivialString(globalObject->vm(), "WebAssembly.Module"_s));
#else
    UNUSED_PARAM(globalObject);
    UNUSED_PARAM(callFrame);
#endif
    return JSValue::encode(jsUndefined());
}

} // namespace JSC
