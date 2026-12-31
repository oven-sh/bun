/*
 * Copyright (C) 2026 Apple Inc. All rights reserved.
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
 * THIS SOFTWARE IS PROVIDED BY APPLE INC. AND ITS CONTRIBUTORS ``AS IS''
 * AND ANY EXPRESS OR IMPLIED WARRANTIES, INCLUDING, BUT NOT LIMITED TO,
 * THE IMPLIED WARRANTIES OF MERCHANTABILITY AND FITNESS FOR A PARTICULAR
 * PURPOSE ARE DISCLAIMED. IN NO EVENT SHALL APPLE INC. OR ITS CONTRIBUTORS
 * BE LIABLE FOR ANY DIRECT, INDIRECT, INCIDENTAL, SPECIAL, EXEMPLARY, OR
 * CONSEQUENTIAL DAMAGES (INCLUDING, BUT NOT LIMITED TO, PROCUREMENT OF
 * SUBSTITUTE GOODS OR SERVICES; LOSS OF USE, DATA, OR PROFITS; OR BUSINESS
 * INTERRUPTION) HOWEVER CAUSED AND ON ANY THEORY OF LIABILITY, WHETHER IN
 * CONTRACT, STRICT LIABILITY, OR TORT (INCLUDING NEGLIGENCE OR OTHERWISE)
 * ARISING IN ANY WAY OUT OF THE USE OF THIS SOFTWARE, EVEN IF ADVISED OF
 * THE POSSIBILITY OF SUCH DAMAGE.
 */

#include "config.h"
#include "JSAsyncFunctionGenerator.h"

#include "AOTRemovableFeature.h"
#include "BytecodeGeneratorification.h"
#include "BytecodeStructs.h"
#include "CodeBlock.h"
#include "FunctionCodeBlock.h"
#include "JSCInlines.h"
#include "JSInternalFieldObjectImplInlines.h"
#include "VMTrapsInlines.h"

namespace JSC {

const ClassInfo JSAsyncFunctionGenerator::s_info = { "AsyncFunctionGenerator"_s, &Base::s_info, nullptr, nullptr, CREATE_METHOD_TABLE(JSAsyncFunctionGenerator) };

JSAsyncFunctionGenerator* JSAsyncFunctionGenerator::create(VM& vm, Structure* structure, unsigned numberOfFrameSlots)
{
    JSAsyncFunctionGenerator* generator = new (NotNull, allocateCell<JSAsyncFunctionGenerator>(vm, allocationSize(numberOfFrameSlots))) JSAsyncFunctionGenerator(vm, structure, numberOfFrameSlots);
    generator->finishCreation(vm);
    return generator;
}

JSAsyncFunctionGenerator* JSAsyncFunctionGenerator::createWithInitialValues(VM& vm, Structure* structure, unsigned numberOfFrameSlots)
{
    return create(vm, structure, numberOfFrameSlots);
}

Structure* JSAsyncFunctionGenerator::createStructure(VM& vm, JSGlobalObject* globalObject, JSValue prototype)
{
    return Structure::create(vm, globalObject, prototype, TypeInfo(JSAsyncFunctionGeneratorType, StructureFlags), info());
}

JSAsyncFunctionGenerator::JSAsyncFunctionGenerator(VM& vm, Structure* structure, unsigned numberOfFrameSlots)
    : Base(vm, structure, numberOfFrameSlots)
{
}

void JSAsyncFunctionGenerator::finishCreation(VM& vm)
{
    Base::finishCreation(vm);
    auto values = initialValues();
    ASSERT(values.size() == numberOfInternalFields);
    for (unsigned index = 0; index < values.size(); ++index)
        internalField(index).set(vm, this, values[index]);
}

std::optional<BytecodeIndex> JSAsyncFunctionGenerator::resumeBytecodeIndex(CodeBlock& codeBlock) const
{
    int32_t suspendedState = state();
    if (suspendedState <= 0)
        return std::nullopt;

    // Generatorification inserts the resume switch immediately after op_enter.
    const auto& instructions = codeBlock.instructions();
    auto enter = instructions.at(0);
    if (!enter->is<OpEnter>())
        return std::nullopt;
    auto resumeSwitch = enter.next();
    if (!resumeSwitch.isValid() || !resumeSwitch->is<OpSwitchImm>())
        return std::nullopt;
    const auto& jumpTable = codeBlock.unlinkedSwitchJumpTable(resumeSwitch->as<OpSwitchImm>().m_tableIndex);
    int32_t offset = jumpTable.offsetForValue(suspendedState);
    if (offset <= 0)
        return std::nullopt;

    // This is where the resumed await checks its resume mode and rethrows a rejection.
    // The try range is split at suspension, so look up handlers on the resume side.
    auto resume = instructions.at(resumeSwitch.offset() + offset);
    return resume->is<OpRestoreGeneratorLocals>() ? resume.next().index() : resume.index();
}

template<typename Visitor>
void JSAsyncFunctionGenerator::visitChildrenImpl(JSCell* cell, Visitor& visitor)
{
    auto* thisObject = uncheckedDowncast<JSAsyncFunctionGenerator>(cell);
    ASSERT_GC_OBJECT_INHERITS(thisObject, info());
    Base::visitChildren(thisObject, visitor);
}

DEFINE_VISIT_CHILDREN(JSAsyncFunctionGenerator);

JSC_DEFINE_HOST_FUNCTION(resizeAsyncFunctionGenerator, (JSGlobalObject* globalObject, CallFrame* callFrame))
{
    JSC_REMOVABLE_HOST_FUNCTION_DEFINITION(Interpreter, resizeAsyncFunctionGenerator);
    VM& vm = globalObject->vm();
    auto scope = DECLARE_THROW_SCOPE(vm);

    auto* generator = uncheckedDowncast<JSAsyncFunctionGenerator>(callFrame->uncheckedArgument(0));
    auto* body = uncheckedDowncast<JSFunction>(generator->next());

    auto& numberOfFrameSlots = body->jsExecutable()->cachedNumberOfGeneratorFrameSlots();
    if (!numberOfFrameSlots) {
        DeferTraps deferTraps(vm);
        CodeBlock* codeBlock = nullptr;
        body->jsExecutable()->prepareForExecution<FunctionExecutable>(vm, body, body->scope(), CodeSpecializationKind::CodeForCall, codeBlock);
        RETURN_IF_EXCEPTION_WITH_TRAPS_DEFERRED(scope, { });
        numberOfFrameSlots = numberOfGeneratorFrameSlots(codeBlock->unlinkedCodeBlock());
    }

    auto* result = JSAsyncFunctionGenerator::create(vm, generator->structure(), *numberOfFrameSlots);
    for (unsigned index = 0; index < JSAsyncFunctionGenerator::numberOfInternalFields; ++index)
        result->internalField(index).set(vm, result, generator->internalField(index).get());
    return JSValue::encode(result);
}

} // namespace JSC
