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
#include "AbstractModuleSourceConstructor.h"

#include "AbstractModuleSourcePrototype.h"
#include "JSCInlines.h"

namespace JSC {

static JSC_DECLARE_HOST_FUNCTION(constructAbstractModuleSource);

const ClassInfo AbstractModuleSourceConstructor::s_info = { "Function"_s, &Base::s_info, nullptr, nullptr, CREATE_METHOD_TABLE(AbstractModuleSourceConstructor) };

AbstractModuleSourceConstructor::AbstractModuleSourceConstructor(VM& vm, Structure* structure)
    : Base(vm, structure, constructAbstractModuleSource, constructAbstractModuleSource)
{
}

AbstractModuleSourceConstructor* AbstractModuleSourceConstructor::create(VM& vm, Structure* structure, AbstractModuleSourcePrototype* prototype)
{
    auto* constructor = new (NotNull, allocateCell<AbstractModuleSourceConstructor>(vm)) AbstractModuleSourceConstructor(vm, structure);
    constructor->finishCreation(vm, prototype);
    return constructor;
}

Structure* AbstractModuleSourceConstructor::createStructure(VM& vm, JSGlobalObject* globalObject, JSValue prototype)
{
    return Structure::create(vm, globalObject, prototype, TypeInfo(InternalFunctionType, StructureFlags), info());
}

void AbstractModuleSourceConstructor::finishCreation(VM& vm, AbstractModuleSourcePrototype* prototype)
{
    Base::finishCreation(vm, 0, "AbstractModuleSource"_s, PropertyAdditionMode::WithoutStructureTransition);
    putDirectWithoutTransition(vm, Identifiers::prototypeAtom(), prototype, PropertyAttribute::DontEnum | PropertyAttribute::DontDelete | PropertyAttribute::ReadOnly);
}

// https://tc39.es/proposal-source-phase-imports/#sec-%abstractmodulesource%
JSC_DEFINE_HOST_FUNCTION(constructAbstractModuleSource, (JSGlobalObject* globalObject, CallFrame*))
{
    VM& vm = globalObject->vm();
    auto scope = DECLARE_THROW_SCOPE(vm);
    return throwVMTypeError(globalObject, scope, "%AbstractModuleSource% should not be called directly"_s);
}

} // namespace JSC
