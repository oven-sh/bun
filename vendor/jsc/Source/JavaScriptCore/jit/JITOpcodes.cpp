/*
 * Copyright (C) 2009-2022 Apple Inc. All rights reserved.
 * Copyright (C) 2010 Patrick Gansterer <paroga@paroga.com>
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
#if ENABLE(JIT)
#include "JIT.h"

#include "BaselineJITRegisters.h"
#include "BasicBlockLocation.h"
#include "BinarySwitch.h"
#include "BytecodeGenerator.h"
#include "Exception.h"
#include "JITInlines.h"
#include "JITThunks.h"
#include "JSCast.h"
#include "JSFunction.h"
#include "JSLexicalEnvironment.h"
#include "JSPropertyNameEnumerator.h"
#include "JumpTable.h"
#include "LinkBuffer.h"
#include "SuperSampler.h"
#include "ThunkGenerators.h"
#include "TypeLocation.h"
#include "TypeProfilerLog.h"
#include "VirtualRegister.h"

namespace JSC {

void JIT::emit_op_mov(const JSInstruction* currentInstruction)
{
    auto bytecode = currentInstruction->as<OpMov>();
    VirtualRegister dst = bytecode.m_dst;
    VirtualRegister src = bytecode.m_src;

    // The empty value (a TDZ initialization) encodes as zero, which every 64-bit target stores without a register.
    if (src.isConstant() && m_profiledCodeBlock->isConstantOwnedByUnlinkedCodeBlock(src) && !JSValue::encode(m_unlinkedCodeBlock->getConstant(src))) {
        storeTrustedValue(JSValue(), addressFor(dst));
        return;
    }

    emitGetVirtualRegister(src, regT0);
    emitPutVirtualRegister(dst, regT0);
}

void JIT::emit_op_jmp(const JSInstruction* currentInstruction)
{
    auto bytecode = currentInstruction->as<OpJmp>();
    unsigned target = jumpTarget(currentInstruction, bytecode.m_targetLabel);
    addJump(jump(), target);
}


void JIT::emit_op_new_object(const JSInstruction* currentInstruction)
{
    auto bytecode = currentInstruction->as<OpNewObject>();

    RegisterID resultReg = regT0;
    RegisterID allocatorReg = regT1;
    RegisterID scratchReg = regT2;
    RegisterID structureReg = regT3;

    static_assert(ObjectAllocationProfile::offsetOfStructure() == ObjectAllocationProfile::offsetOfAllocator() + sizeof(void*));
    loadPairPtrFromMetadata(bytecode, OpNewObject::Metadata::offsetOfObjectAllocationProfile() + ObjectAllocationProfile::offsetOfAllocator(), allocatorReg, structureReg);

    JumpList slowCases;
    auto butterfly = TrustedImmPtr(nullptr);
    emitAllocateJSObject(resultReg, JITAllocator::variable(), allocatorReg, structureReg, butterfly, scratchReg, slowCases, SlowAllocationResult::UndefinedBehavior);
    load8(Address(structureReg, Structure::inlineCapacityOffset()), scratchReg);
    emitInitializeInlineStorage(resultReg, scratchReg);
    mutatorFence(*m_vm);
    emitPutVirtualRegister(bytecode.m_dst, resultReg);

    addSlowCase(slowCases);
}

void JIT::emitSlow_op_new_object(const JSInstruction* currentInstruction, Vector<SlowCaseEntry>::iterator& iter)
{
    linkAllSlowCases(iter);

    RegisterID structureReg = regT3;

    auto bytecode = currentInstruction->as<OpNewObject>();
    VirtualRegister dst = bytecode.m_dst;
    callOperationNoExceptionCheck(operationNewObject, TrustedImmPtr(&vm()), structureReg);
    emitPutVirtualRegister(dst, returnValueGPR);
}

void JIT::emit_op_is_empty(const JSInstruction* currentInstruction)
{
    auto bytecode = currentInstruction->as<OpIsEmpty>();
    VirtualRegister dst = bytecode.m_dst;
    VirtualRegister value = bytecode.m_operand;

    emitGetVirtualRegister(value, regT0);
    isEmpty(regT0, regT0);

    boxBoolean(regT0, regT0);
    emitPutVirtualRegister(dst, regT0);
}

void JIT::emit_op_typeof_is_undefined(const JSInstruction* currentInstruction)
{
    auto bytecode = currentInstruction->as<OpTypeofIsUndefined>();
    VirtualRegister dst = bytecode.m_dst;
    VirtualRegister value = bytecode.m_operand;
    
    emitGetVirtualRegister(value, regT0);
    Jump isCell = branchIfCell(regT0);

    isUndefined(regT0, regT0);
    Jump done = jump();
    
    isCell.link(this);
    Jump isMasqueradesAsUndefined = branchTest8(NonZero, Address(regT0, JSCell::typeInfoFlagsOffset()), TrustedImm32(MasqueradesAsUndefined));
    move(TrustedImm32(0), regT0);
    Jump notMasqueradesAsUndefined = jump();

    isMasqueradesAsUndefined.link(this);
    emitLoadStructure(regT0, regT1);
    loadGlobalObject(regT0);
    loadPtr(Address(regT1, Structure::realmOffset()), regT1);
    comparePtr(Equal, regT0, regT1, regT0);

    notMasqueradesAsUndefined.link(this);
    done.link(this);
    boxBoolean(regT0, regT0);
    emitPutVirtualRegister(dst, regT0);
}

void JIT::emit_op_typeof_is_object(const JSInstruction* currentInstruction)
{
    auto bytecode = currentInstruction->as<OpTypeofIsObject>();
    VirtualRegister dst = bytecode.m_dst;
    VirtualRegister value = bytecode.m_operand;

    emitGetVirtualRegister(value, regT0);
    addSlowCase(emitTypeofIsObject(regT0, regT1));
    emitPutVirtualRegister(dst, regT1);
}

void JIT::emit_op_typeof_is_function(const JSInstruction* currentInstruction)
{
    auto bytecode = currentInstruction->as<OpTypeofIsFunction>();
    VirtualRegister dst = bytecode.m_dst;
    VirtualRegister value = bytecode.m_operand;

    emitGetVirtualRegister(value, regT0);
    addSlowCase(emitTypeofIsFunction(regT0, regT1));
    emitPutVirtualRegister(dst, regT1);
}

void JIT::emit_op_is_undefined_or_null(const JSInstruction* currentInstruction)
{
    auto bytecode = currentInstruction->as<OpIsUndefinedOrNull>();
    VirtualRegister dst = bytecode.m_dst;
    VirtualRegister value = bytecode.m_operand;

    emitGetVirtualRegister(value, regT0);

    emitTurnUndefinedIntoNull(regT0);
    isNull(regT0, regT0);

    boxBoolean(regT0, regT0);
    emitPutVirtualRegister(dst, regT0);
}


void JIT::emit_op_is_boolean(const JSInstruction* currentInstruction)
{
    auto bytecode = currentInstruction->as<OpIsBoolean>();
    VirtualRegister dst = bytecode.m_dst;
    VirtualRegister value = bytecode.m_operand;

    emitGetVirtualRegister(value, regT0);
    xor64(TrustedImm32(JSValue::ValueFalse), regT0);
    test64(Zero, regT0, TrustedImm32(static_cast<int32_t>(~1)), regT0);

    boxBoolean(regT0, regT0);
    emitPutVirtualRegister(dst, regT0);
}

void JIT::emit_op_is_number(const JSInstruction* currentInstruction)
{
    auto bytecode = currentInstruction->as<OpIsNumber>();
    VirtualRegister dst = bytecode.m_dst;
    VirtualRegister value = bytecode.m_operand;

    emitGetVirtualRegister(value, regT0);
    testIsNumber(regT0, regT0);

    boxBoolean(regT0, regT0);
    emitPutVirtualRegister(dst, regT0);
}

void JIT::emit_op_is_cell_with_type(const JSInstruction* currentInstruction)
{
    auto bytecode = currentInstruction->as<OpIsCellWithType>();
    VirtualRegister dst = bytecode.m_dst;
    VirtualRegister value = bytecode.m_operand;
    int type = bytecode.m_type;

    emitGetVirtualRegister(value, regT2);

    move(TrustedImm32(0), regT0);
    Jump isNotCell = branchIfNotCell(regT2);
    compare8(Equal, Address(regT2, JSCell::typeInfoTypeOffset()), TrustedImm32(type), regT0);
    isNotCell.link(this);

    boxBoolean(regT0, regT0);
    emitPutVirtualRegister(dst, regT0);
}

void JIT::emit_op_is_object(const JSInstruction* currentInstruction)
{
    auto bytecode = currentInstruction->as<OpIsObject>();
    VirtualRegister dst = bytecode.m_dst;
    VirtualRegister value = bytecode.m_operand;

    emitGetVirtualRegister(value, regT2);

    move(TrustedImm32(0), regT0);
    Jump isNotCell = branchIfNotCell(regT2);
    compare8(AboveOrEqual, Address(regT2, JSCell::typeInfoTypeOffset()), TrustedImm32(ObjectType), regT0);
    isNotCell.link(this);

    boxBoolean(regT0, regT0);
    emitPutVirtualRegister(dst, regT0);
}

void JIT::emit_op_has_structure_with_flags(const JSInstruction* currentInstruction)
{
    auto bytecode = currentInstruction->as<OpHasStructureWithFlags>();
    VirtualRegister dst = bytecode.m_dst;
    VirtualRegister object = bytecode.m_operand;
    unsigned flags = bytecode.m_flags;

    emitGetVirtualRegister(object, regT0);
    emitLoadStructure(regT0, regT2);

    test32(NonZero, Address(regT2, Structure::bitFieldOffset()), TrustedImm32(flags), regT0);
    boxBoolean(regT0, regT0);
    emitPutVirtualRegister(dst, regT0);
}

void JIT::emit_op_to_primitive(const JSInstruction* currentInstruction)
{
    auto bytecode = currentInstruction->as<OpToPrimitive>();
    VirtualRegister dst = bytecode.m_dst;
    VirtualRegister src = bytecode.m_src;

    emitGetVirtualRegister(src, regT0);
    
    Jump isImm = branchIfNotCell(regT0);
    addSlowCase(branchIfObject(regT0));
    isImm.link(this);

    if (dst != src)
        emitPutVirtualRegister(dst, regT0);
}

void JIT::emit_op_to_property_key(const JSInstruction* currentInstruction)
{
    auto bytecode = currentInstruction->as<OpToPropertyKey>();
    VirtualRegister dst = bytecode.m_dst;
    VirtualRegister src = bytecode.m_src;

    emitGetVirtualRegister(src, regT0);

    addSlowCase(branchIfNotCell(regT0));
    Jump done = branchIfSymbol(regT0);
    addSlowCase(branchIfNotString(regT0));

    done.link(this);
    if (src != dst)
        emitPutVirtualRegister(dst, regT0);
}

void JIT::emit_op_to_property_key_or_number(const JSInstruction* currentInstruction)
{
    auto bytecode = currentInstruction->as<OpToPropertyKeyOrNumber>();
    VirtualRegister dst = bytecode.m_dst;
    VirtualRegister src = bytecode.m_src;

    emitGetVirtualRegister(src, regT0);

    JumpList done;

    done.append(branchIfNumber(regT0));
    addSlowCase(branchIfNotCell(regT0));
    done.append(branchIfSymbol(regT0));
    addSlowCase(branchIfNotString(regT0));

    done.link(this);
    if (src != dst)
        emitPutVirtualRegister(dst, regT0);
}

void JIT::emit_op_set_function_name(const JSInstruction* currentInstruction)
{
    auto bytecode = currentInstruction->as<OpSetFunctionName>();

    using SlowOperation = decltype(operationSetFunctionName);
    constexpr GPRReg globalObjectGPR = preferredArgumentGPR<SlowOperation, 0>();
    constexpr GPRReg functionGPR = preferredArgumentGPR<SlowOperation, 1>();
    constexpr GPRReg nameGPR = preferredArgumentGPR<SlowOperation, 2>();

    emitGetVirtualRegisters({ { bytecode.m_function, functionGPR }, { bytecode.m_name, nameGPR } });
    loadGlobalObject(globalObjectGPR);
    callOperation(operationSetFunctionName, globalObjectGPR, functionGPR, nameGPR);
}

void JIT::emit_op_not(const JSInstruction* currentInstruction)
{
    auto bytecode = currentInstruction->as<OpNot>();
    emitGetVirtualRegister(bytecode.m_operand, regT0);

    addSlowCase(branchIfNotBoolean(regT0, regT2));
    xorPtr(TrustedImm32(1), regT0);

    emitPutVirtualRegister(bytecode.m_dst, regT0);
}

void JIT::emit_op_jfalse(const JSInstruction* currentInstruction)
{
    auto bytecode = currentInstruction->as<OpJfalse>();
    unsigned target = jumpTarget(currentInstruction, bytecode.m_targetLabel);

    using BaselineJITRegisters::JFalse::valueGPR;
    using BaselineJITRegisters::JFalse::scratch1GPR;

    emitGetVirtualRegister(bytecode.m_condition, valueGPR);

    JumpList fallThrough;
    // Quick fast path.
    auto isNotBoolean = branchIfNotBoolean(valueGPR, scratch1GPR);
    addJump(branchTest64(Zero, valueGPR, TrustedImm32(0x1)), target);
    fallThrough.append(jump());

    isNotBoolean.link(this);
    auto isNotInt32 = branchIfNotInt32(valueGPR);
    addJump(branchTest32(Zero, valueGPR), target);
    fallThrough.append(jump());

    isNotInt32.link(this);
    addJump(branchIfOther(valueGPR, scratch1GPR), target);

    nearCallThunk(CodeLocationLabel { vm().getCTIStub(valueIsFalseyGenerator).retaggedCode<NoPtrTag>() });
    addJump(branchTest32(NonZero, regT0), target);
    fallThrough.link(this);
}

MacroAssemblerCodeRef<JITThunkPtrTag> JIT::valueIsFalseyGenerator(VM& vm)
{
    // The thunk generated by this function can only work with the LLInt / Baseline JIT because
    // it makes assumptions about the right globalObject being available from CallFrame::codeBlock().
    // DFG/FTL may inline functions belonging to other globalObjects, which may not match
    // CallFrame::codeBlock().
    CCallHelpers jit;

    using BaselineJITRegisters::JFalse::valueGPR; // Incoming
    constexpr GPRReg scratch1GPR = regT1;
    constexpr GPRReg scratch2GPR = regT3;
    constexpr GPRReg globalObjectGPR = regT4;
    static_assert(noOverlap(valueGPR, scratch1GPR, scratch2GPR, globalObjectGPR));

    constexpr bool shouldCheckMasqueradesAsUndefined = true;

    jit.tagReturnAddress();

    jit.move(TrustedImm32(1), regT0);
    auto isFalsey = jit.branchIfFalsey(vm, valueGPR, scratch1GPR, scratch2GPR, fpRegT0, fpRegT1, shouldCheckMasqueradesAsUndefined, CCallHelpers::LazyBaselineGlobalObject);
    jit.move(TrustedImm32(0), regT0);
    isFalsey.link(&jit);
    jit.ret();

    LinkBuffer patchBuffer(jit, GLOBAL_THUNK_ID, LinkBuffer::Profile::ExtraCTIThunk);
    return FINALIZE_THUNK(patchBuffer, JITThunkPtrTag, "valueIsFalsey"_s, "Baseline: valueIsFalsey");
}

void JIT::emit_op_jeq_null(const JSInstruction* currentInstruction)
{
    auto bytecode = currentInstruction->as<OpJeqNull>();
    VirtualRegister src = bytecode.m_value;
    unsigned target = jumpTarget(currentInstruction, bytecode.m_targetLabel);

    emitGetVirtualRegister(src, regT0);
    Jump isImmediate = branchIfNotCell(regT0);

    // First, handle JSCell cases - check MasqueradesAsUndefined bit on the structure.
    Jump isNotMasqueradesAsUndefined = branchTest8(Zero, Address(regT0, JSCell::typeInfoFlagsOffset()), TrustedImm32(MasqueradesAsUndefined));
    emitLoadStructure(regT0, regT2);
    loadGlobalObject(regT0);
    addJump(branchPtr(Equal, Address(regT2, Structure::realmOffset()), regT0), target);
    Jump masqueradesGlobalObjectIsForeign = jump();

    // Now handle the immediate cases - undefined & null
    isImmediate.link(this);
    emitTurnUndefinedIntoNull(regT0);
    addJump(branchIfNull(regT0), target);

    isNotMasqueradesAsUndefined.link(this);
    masqueradesGlobalObjectIsForeign.link(this);
}

void JIT::emit_op_jneq_null(const JSInstruction* currentInstruction)
{
    auto bytecode = currentInstruction->as<OpJneqNull>();
    VirtualRegister src = bytecode.m_value;
    unsigned target = jumpTarget(currentInstruction, bytecode.m_targetLabel);

    emitGetVirtualRegister(src, regT0);
    Jump isImmediate = branchIfNotCell(regT0);

    // First, handle JSCell cases - check MasqueradesAsUndefined bit on the structure.
    addJump(branchTest8(Zero, Address(regT0, JSCell::typeInfoFlagsOffset()), TrustedImm32(MasqueradesAsUndefined)), target);
    emitLoadStructure(regT0, regT2);
    loadGlobalObject(regT0);
    addJump(branchPtr(NotEqual, Address(regT2, Structure::realmOffset()), regT0), target);
    Jump wasNotImmediate = jump();

    // Now handle the immediate cases - undefined & null
    isImmediate.link(this);
    emitTurnUndefinedIntoNull(regT0);
    addJump(branchIfNotNull(regT0), target);

    wasNotImmediate.link(this);
}

void JIT::emit_op_jundefined_or_null(const JSInstruction* currentInstruction)
{
    auto bytecode = currentInstruction->as<OpJundefinedOrNull>();
    VirtualRegister value = bytecode.m_value;
    unsigned target = jumpTarget(currentInstruction, bytecode.m_targetLabel);

    emitGetVirtualRegister(value, regT0);

    emitTurnUndefinedIntoNull(regT0);
    addJump(branchIfNull(regT0), target);
}

void JIT::emit_op_jnundefined_or_null(const JSInstruction* currentInstruction)
{
    auto bytecode = currentInstruction->as<OpJnundefinedOrNull>();
    VirtualRegister value = bytecode.m_value;
    unsigned target = jumpTarget(currentInstruction, bytecode.m_targetLabel);

    emitGetVirtualRegister(value, regT0);

    emitTurnUndefinedIntoNull(regT0);
    addJump(branchIfNotNull(regT0), target);
}

void JIT::emit_op_jeq_ptr(const JSInstruction* currentInstruction)
{
    auto bytecode = currentInstruction->as<OpJeqPtr>();
    VirtualRegister src = bytecode.m_value;
    unsigned target = jumpTarget(currentInstruction, bytecode.m_targetLabel);

    emitGetVirtualRegister(src, regT0);
    loadCodeBlockConstant(bytecode.m_specialPointer, regT2);
    addJump(branchPtr(Equal, regT0, regT2), target);
}

void JIT::emit_op_jneq_ptr(const JSInstruction* currentInstruction)
{
    auto bytecode = currentInstruction->as<OpJneqPtr>();
    VirtualRegister src = bytecode.m_value;
    unsigned target = jumpTarget(currentInstruction, bytecode.m_targetLabel);
    
    emitGetVirtualRegister(src, regT0);
    loadCodeBlockConstant(bytecode.m_specialPointer, regT2);
    CCallHelpers::Jump equal = branchPtr(Equal, regT0, regT2);
    store8ToMetadata(TrustedImm32(1), bytecode, OpJneqPtr::Metadata::offsetOfHasJumped());
    addJump(jump(), target);
    equal.link(this);
}

template<typename Op>
void JIT::compileOpEq(const JSInstruction* currentInstruction)
{
    constexpr bool isEq = std::is_same_v<Op, OpEq>;
    auto bytecode = currentInstruction->as<Op>();
    if (auto equality = booleanLiteralEquality(bytecode.m_lhs, bytecode.m_rhs)) {
        emitGetVirtualRegister(equality->operand, regT0);
        addSlowCase(branchIfNotBoolean(regT0, regT2));
        if (equality->literal != isEq)
            xor64(TrustedImm32(1), regT0);
        emitPutVirtualRegister(bytecode.m_dst, regT0);
        return;
    }
    emitGetVirtualRegisters({ { bytecode.m_lhs, regT0 }, { bytecode.m_rhs, regT1 } });
    emitJumpSlowCaseIfNotInt(regT0, regT1, regT2);
    compare32(isEq ? Equal : NotEqual, regT1, regT0, regT0);
    boxBoolean(regT0, regT0);
    emitPutVirtualRegister(bytecode.m_dst, regT0);
}

void JIT::emit_op_eq(const JSInstruction* currentInstruction)
{
    compileOpEq<OpEq>(currentInstruction);
}

void JIT::emit_op_neq(const JSInstruction* currentInstruction)
{
    compileOpEq<OpNeq>(currentInstruction);
}

template<typename Op>
void JIT::compileOpEqJump(const JSInstruction* currentInstruction)
{
    constexpr bool isEq = std::is_same_v<Op, OpJeq>;
    auto bytecode = currentInstruction->as<Op>();
    unsigned target = jumpTarget(currentInstruction, bytecode.m_targetLabel);
    if (auto equality = booleanLiteralEquality(bytecode.m_lhs, bytecode.m_rhs)) {
        int32_t jumpValue = static_cast<int32_t>(equality->literal == isEq ? JSValue::ValueTrue : JSValue::ValueFalse);
        emitGetVirtualRegister(equality->operand, regT0);
        addJump(branch64(Equal, regT0, TrustedImm32(jumpValue)), target);
        addSlowCase(branch64(NotEqual, regT0, TrustedImm32(jumpValue ^ 1)));
        return;
    }
    emitGetVirtualRegisters({ { bytecode.m_lhs, regT0 }, { bytecode.m_rhs, regT1 } });
    emitJumpSlowCaseIfNotInt(regT0, regT1, regT2);
    addJump(branch32(isEq ? Equal : NotEqual, regT0, regT1), target);
}

void JIT::emit_op_jeq(const JSInstruction* currentInstruction)
{
    compileOpEqJump<OpJeq>(currentInstruction);
}

void JIT::emit_op_jneq(const JSInstruction* currentInstruction)
{
    compileOpEqJump<OpJneq>(currentInstruction);
}

void JIT::emit_op_jtrue(const JSInstruction* currentInstruction)
{
    auto bytecode = currentInstruction->as<OpJtrue>();
    unsigned target = jumpTarget(currentInstruction, bytecode.m_targetLabel);

    using BaselineJITRegisters::JTrue::valueGPR;
    using BaselineJITRegisters::JTrue::scratch1GPR;

    emitGetVirtualRegister(bytecode.m_condition, valueGPR);

    JumpList fallThrough;
    // Quick fast path.
    auto isNotBoolean = branchIfNotBoolean(valueGPR, scratch1GPR);
    addJump(branchTest64(NonZero, valueGPR, TrustedImm32(0x1)), target);
    fallThrough.append(jump());

    isNotBoolean.link(this);
    auto isNotInt32 = branchIfNotInt32(valueGPR);
    addJump(branchTest32(NonZero, valueGPR), target);
    fallThrough.append(jump());

    isNotInt32.link(this);
    fallThrough.append(branchIfOther(valueGPR, scratch1GPR));

    nearCallThunk(CodeLocationLabel { vm().getCTIStub(valueIsTruthyGenerator).retaggedCode<NoPtrTag>() });
    addJump(branchTest32(NonZero, regT0), target);
    fallThrough.link(this);
}

MacroAssemblerCodeRef<JITThunkPtrTag> JIT::valueIsTruthyGenerator(VM& vm)
{
    // The thunk generated by this function can only work with the LLInt / Baseline JIT because
    // it makes assumptions about the right globalObject being available from CallFrame::codeBlock().
    // DFG/FTL may inline functions belonging to other globalObjects, which may not match
    // CallFrame::codeBlock().
    CCallHelpers jit;

    using BaselineJITRegisters::JTrue::valueGPR; // Incoming
    constexpr GPRReg scratch1GPR = regT1;
    constexpr GPRReg scratch2GPR = regT3;
    constexpr GPRReg globalObjectGPR = regT4;
    static_assert(noOverlap(valueGPR, scratch1GPR, scratch2GPR, globalObjectGPR));

    constexpr bool shouldCheckMasqueradesAsUndefined = true;

    jit.tagReturnAddress();

    jit.move(TrustedImm32(1), regT0);
    auto isTruthy = jit.branchIfTruthy(vm, valueGPR, scratch1GPR, scratch2GPR, fpRegT0, fpRegT1, shouldCheckMasqueradesAsUndefined, CCallHelpers::LazyBaselineGlobalObject);
    jit.move(TrustedImm32(0), regT0);
    isTruthy.link(&jit);
    jit.ret();

    LinkBuffer patchBuffer(jit, GLOBAL_THUNK_ID, LinkBuffer::Profile::ExtraCTIThunk);
    return FINALIZE_THUNK(patchBuffer, JITThunkPtrTag, "valueIsTruthy"_s, "Baseline: valueIsTruthy");
}

void JIT::emit_op_throw(const JSInstruction* currentInstruction)
{
    auto bytecode = currentInstruction->as<OpThrow>();
    uint32_t bytecodeOffset = m_bytecodeIndex.offset();

    using BaselineJITRegisters::Throw::thrownValueGPR;
    using BaselineJITRegisters::Throw::bytecodeOffsetGPR;

    emitGetVirtualRegister(bytecode.m_value, thrownValueGPR);
    move(TrustedImm32(bytecodeOffset), bytecodeOffsetGPR);
    jumpThunk(CodeLocationLabel { vm().getCTIStub(op_throw_handlerGenerator).retaggedCode<NoPtrTag>() });
}

MacroAssemblerCodeRef<JITThunkPtrTag> JIT::op_throw_handlerGenerator(VM& vm)
{
    CCallHelpers jit;

    using BaselineJITRegisters::Throw::globalObjectGPR;
    using BaselineJITRegisters::Throw::thrownValueGPR; // Incoming
    using BaselineJITRegisters::Throw::bytecodeOffsetGPR; // Incoming

#if NUMBER_OF_CALLEE_SAVES_REGISTERS > 0
    {
        constexpr GPRReg scratchGPR = globalObjectGPR;
        static_assert(noOverlap(scratchGPR, thrownValueGPR, bytecodeOffsetGPR), "Should not clobber incoming parameters");
        jit.loadPtr(&vm.topEntryFrame, scratchGPR);
        jit.copyCalleeSavesToEntryFrameCalleeSavesBuffer(scratchGPR);
    }
#endif

    // Call slow operation
    jit.store32(bytecodeOffsetGPR, highWordFor(CallFrameSlot::argumentCountIncludingThis));
    jit.prepareCallOperation(vm);
    loadGlobalObject(jit, globalObjectGPR);
    jit.setupArguments<decltype(operationThrow)>(globalObjectGPR, thrownValueGPR);
    Call operation = jit.call(OperationPtrTag);

    jit.jumpToExceptionHandler(vm);

    LinkBuffer patchBuffer(jit, GLOBAL_THUNK_ID, LinkBuffer::Profile::ExtraCTIThunk);
    patchBuffer.link<OperationPtrTag>(operation, operationThrow);
    return FINALIZE_THUNK(patchBuffer, JITThunkPtrTag, "op_throw_handler"_s, "Baseline: op_throw_handler");
}

template<typename Op>
void JIT::compileOpStrictEq(const JSInstruction* currentInstruction)
{
    auto bytecode = currentInstruction->as<Op>();
    VirtualRegister dst = bytecode.m_dst;
    VirtualRegister src1 = bytecode.m_lhs;
    VirtualRegister src2 = bytecode.m_rhs;

    auto tryGetBitwiseComparableConstant = [&](VirtualRegister src) -> JSValue {
        if (!src.isConstant())
            return { };
        if (!m_profiledCodeBlock->isConstantOwnedByUnlinkedCodeBlock(src))
            return { };
        JSValue value = m_unlinkedCodeBlock->getConstant(src);
        if (value.isUndefinedOrNull())
            return value;
        if (value.isBoolean())
            return value;
        return { };
    };

    auto emitBitwiseComparableConstantFastPath = [&](GPRReg operandGPR, JSValue value) {
        if constexpr (std::is_same_v<Op, OpStricteq>)
            compare64(Equal, operandGPR, TrustedImm64(JSValue::encode(value)), regT2);
        else {
            static_assert(std::is_same_v<Op, OpNstricteq>);
            compare64(NotEqual, operandGPR, TrustedImm64(JSValue::encode(value)), regT2);
        }
        boxBoolean(regT2, regT2);
        emitPutVirtualRegister(dst, regT2);
    };

    if (JSValue value = tryGetBitwiseComparableConstant(src1)) {
        emitGetVirtualRegister(src2, regT1);
        emitBitwiseComparableConstantFastPath(regT1, value);
        return;
    }

    if (JSValue value = tryGetBitwiseComparableConstant(src2)) {
        emitGetVirtualRegister(src1, regT0);
        emitBitwiseComparableConstantFastPath(regT0, value);
        return;
    }

    emitGetVirtualRegisters({ { src1, regT0 }, { src2, regT1 } });

    auto tryGetAtomStringConstant = [&](VirtualRegister src) -> JSString* {
        if (!src.isConstant())
            return nullptr;
        if (!m_profiledCodeBlock->isConstantOwnedByUnlinkedCodeBlock(src))
            return nullptr;
        JSValue value = m_unlinkedCodeBlock->getConstant(src);
        if (!value.isString())
            return nullptr;
        JSString* string = asString(value);
        auto* impl = string->tryGetValueImpl();
        if (!impl)
            return nullptr;
        if (!impl->isAtom())
            return nullptr;
        return string;
    };

    auto emitStringConstantFastPath = [&](GPRReg stringGPR, GPRReg knownStringGPR, JSString* string) {
        JumpList fallThrough;
        JumpList equals;
        moveTrustedValue(jsBoolean(!std::is_same_v<Op, OpStricteq>), regT2);

        equals.append(branch64(Equal, stringGPR, knownStringGPR));
        fallThrough.append(branchIfNotCell(stringGPR));

        fallThrough.append(branchIfNotString(stringGPR));
        loadPtr(Address(stringGPR, JSString::offsetOfValue()), regT5);
        addSlowCase(branchIfNotAtomStringImpl(stringGPR, regT5));
        fallThrough.append(branchPtr(NotEqual, regT5, TrustedImmPtr(string->tryGetValueImpl())));

        equals.link(this);
        moveTrustedValue(jsBoolean(std::is_same_v<Op, OpStricteq>), regT2);

        fallThrough.link(this);
        emitPutVirtualRegister(dst, regT2);
    };

    if (auto* string = tryGetAtomStringConstant(src1)) {
        emitStringConstantFastPath(regT1, regT0, string);
        return;
    }

    if (auto* string = tryGetAtomStringConstant(src2)) {
        emitStringConstantFastPath(regT0, regT1, string);
        return;
    }

    // Cells are slow only when they actually need value-based equality (Strings, HeapBigInts).
    // For other cell pairs we can answer with a pointer compare directly.
    or64(regT1, regT0, regT2);
    Jump includesNonCell = branchIfNotCell(regT2);

    // Now both are cells. Cell comparison is complicated only when they are Strings / HeapBigInts.
    // If either cell is something else, the pointer compare answers correctly. Check the first cell and if it's already a high
    // type we can skip the second check entirely.
    JumpList comparePointers;
    comparePointers.append(branch8(Above, Address(regT0, JSCell::typeInfoTypeOffset()), TrustedImm32(LastValueCompareCellType)));
    comparePointers.append(branch8(Above, Address(regT1, JSCell::typeInfoTypeOffset()), TrustedImm32(LastValueCompareCellType)));
    addSlowCase(jump());

    // Jump slow if either is a double. First test if it's an integer, which is fine, and then test
    // if it's a double.
    includesNonCell.link(this);
    Jump leftOK = branchIfInt32(regT0);
    addSlowCase(branchIfNumber(regT0));
    leftOK.link(this);
    Jump rightOK = branchIfInt32(regT1);
    addSlowCase(branchIfNumber(regT1));
    rightOK.link(this);
    comparePointers.link(this);
    if constexpr (std::is_same_v<Op, OpStricteq>)
        compare64(Equal, regT1, regT0, regT0);
    else
        compare64(NotEqual, regT1, regT0, regT0);
    boxBoolean(regT0, regT0);

    emitPutVirtualRegister(dst, regT0);
}

void JIT::emit_op_stricteq(const JSInstruction* currentInstruction)
{
    compileOpStrictEq<OpStricteq>(currentInstruction);
}

void JIT::emit_op_nstricteq(const JSInstruction* currentInstruction)
{
    compileOpStrictEq<OpNstricteq>(currentInstruction);
}

template<typename Op>
void JIT::compileOpStrictEqJump(const JSInstruction* currentInstruction)
{
    auto bytecode = currentInstruction->as<Op>();
    int target = jumpTarget(currentInstruction, bytecode.m_targetLabel);
    VirtualRegister src1 = bytecode.m_lhs;
    VirtualRegister src2 = bytecode.m_rhs;

    auto tryGetBitwiseComparableConstant = [&](VirtualRegister src) -> JSValue {
        if (!src.isConstant())
            return { };
        if (!m_profiledCodeBlock->isConstantOwnedByUnlinkedCodeBlock(src))
            return { };
        JSValue value = m_unlinkedCodeBlock->getConstant(src);
        if (value.isUndefinedOrNull())
            return value;
        if (value.isBoolean())
            return value;
        return { };
    };

    auto emitBitwiseComparableConstantFastPath = [&](GPRReg operandGPR, JSValue value) {
        if constexpr (std::is_same_v<Op, OpJstricteq>)
            addJump(branch64(Equal, operandGPR, TrustedImm64(JSValue::encode(value))), target);
        else {
            static_assert(std::is_same_v<Op, OpJnstricteq>);
            addJump(branch64(NotEqual, operandGPR, TrustedImm64(JSValue::encode(value))), target);
        }
    };

    if (JSValue value = tryGetBitwiseComparableConstant(src1)) {
        emitGetVirtualRegister(src2, regT1);
        emitBitwiseComparableConstantFastPath(regT1, value);
        return;
    }

    if (JSValue value = tryGetBitwiseComparableConstant(src2)) {
        emitGetVirtualRegister(src1, regT0);
        emitBitwiseComparableConstantFastPath(regT0, value);
        return;
    }

    emitGetVirtualRegisters({ { src1, regT0 }, { src2, regT1 } });

    auto tryGetAtomStringConstant = [&](VirtualRegister src) -> JSString* {
        if (!src.isConstant())
            return nullptr;
        if (!m_profiledCodeBlock->isConstantOwnedByUnlinkedCodeBlock(src))
            return nullptr;
        JSValue value = m_unlinkedCodeBlock->getConstant(src);
        if (!value.isString())
            return nullptr;
        JSString* string = asString(value);
        auto* impl = string->tryGetValueImpl();
        if (!impl)
            return nullptr;
        if (!impl->isAtom())
            return nullptr;
        return string;
    };

    auto emitStringConstantFastPath = [&](GPRReg stringGPR, GPRReg knownStringGPR, JSString* string) {
        JumpList fallThrough;
        if constexpr (std::is_same_v<Op, OpJstricteq>) {
            addJump(branch64(Equal, stringGPR, knownStringGPR), target);
            fallThrough.append(branchIfNotCell(stringGPR));

            fallThrough.append(branchIfNotString(stringGPR));
            loadPtr(Address(stringGPR, JSString::offsetOfValue()), regT2);
            addSlowCase(branchIfNotAtomStringImpl(stringGPR, regT2));
            addJump(branchPtr(Equal, regT2, TrustedImmPtr(string->tryGetValueImpl())), target);
        } else {
            fallThrough.append(branch64(Equal, stringGPR, knownStringGPR));
            addJump(branchIfNotCell(stringGPR), target);

            addJump(branchIfNotString(stringGPR), target);
            loadPtr(Address(stringGPR, JSString::offsetOfValue()), regT2);
            addSlowCase(branchIfNotAtomStringImpl(stringGPR, regT2));
            addJump(branchPtr(NotEqual, regT2, TrustedImmPtr(string->tryGetValueImpl())), target);
        }
        fallThrough.link(this);
    };

    if (auto* string = tryGetAtomStringConstant(src1)) {
        emitStringConstantFastPath(regT1, regT0, string);
        return;
    }

    if (auto* string = tryGetAtomStringConstant(src2)) {
        emitStringConstantFastPath(regT0, regT1, string);
        return;
    }

    JumpList taken;
    JumpList notTaken;

    // Cells are slow only when they actually need value-based equality (Strings, HeapBigInts).
    // For other cell pairs we can answer with a pointer compare directly.
    or64(regT1, regT0, regT2);
    Jump includesNonCell = branchIfNotCell(regT2);

    // Now both are cells. Identical pointers mean the same cell, which is strictly equal
    // (cells never carry the NaN bit pattern that breaks pointer-based equality for doubles).
    if constexpr (std::same_as<Op, OpJstricteq>)
        taken.append(branch64(Equal, regT1, regT0));
    else
        notTaken.append(branch64(Equal, regT1, regT0));

    // Pointers differ. Cell comparison is complicated only when they are Strings / HeapBigInts.
    // If either cell is something else, the pointer compare answers correctly.
    if constexpr (std::same_as<Op, OpJstricteq>) {
        notTaken.append(branch8(Above, Address(regT0, JSCell::typeInfoTypeOffset()), TrustedImm32(LastValueCompareCellType)));
        notTaken.append(branch8(Above, Address(regT1, JSCell::typeInfoTypeOffset()), TrustedImm32(LastValueCompareCellType)));
    } else {
        taken.append(branch8(Above, Address(regT0, JSCell::typeInfoTypeOffset()), TrustedImm32(LastValueCompareCellType)));
        taken.append(branch8(Above, Address(regT1, JSCell::typeInfoTypeOffset()), TrustedImm32(LastValueCompareCellType)));
    }
    addSlowCase(jump());

    // Jump slow if either is a double. First test if it's an integer, which is fine, and then test
    // if it's a double. We must filter doubles before doing the bitwise identity check below,
    // since NaN === NaN must be false even when both sides have identical encoded bits.
    includesNonCell.link(this);
    Jump leftOK = branchIfInt32(regT0);
    addSlowCase(branchIfNumber(regT0));
    leftOK.link(this);
    Jump rightOK = branchIfInt32(regT1);
    addSlowCase(branchIfNumber(regT1));
    rightOK.link(this);

    // No doubles. At least one operand is a non-cell, so identical encoded bits imply strict equality.
    if constexpr (std::same_as<Op, OpJstricteq>)
        addJump(branch64(Equal, regT1, regT0), target);
    else
        addJump(branch64(NotEqual, regT1, regT0), target);

    notTaken.link(this);
    addJump(taken, target);
}

void JIT::emit_op_jstricteq(const JSInstruction* currentInstruction)
{
    compileOpStrictEqJump<OpJstricteq>(currentInstruction);
}

void JIT::emit_op_jnstricteq(const JSInstruction* currentInstruction)
{
    compileOpStrictEqJump<OpJnstricteq>(currentInstruction);
}

void JIT::emitSlow_op_jstricteq(const JSInstruction* currentInstruction, Vector<SlowCaseEntry>::iterator& iter)
{
    linkAllSlowCases(iter);

    auto bytecode = currentInstruction->as<OpJstricteq>();
    unsigned target = jumpTarget(currentInstruction, bytecode.m_targetLabel);
    callOperation(operationCompareStrictEq, GlobalObjectArgument { }, regT0, regT1);
    emitJumpSlowToHot(branchTest32(NonZero, returnValueGPR), target);
}

void JIT::emitSlow_op_jnstricteq(const JSInstruction* currentInstruction, Vector<SlowCaseEntry>::iterator& iter)
{
    linkAllSlowCases(iter);

    auto bytecode = currentInstruction->as<OpJnstricteq>();
    unsigned target = jumpTarget(currentInstruction, bytecode.m_targetLabel);
    callOperation(operationCompareStrictEq, GlobalObjectArgument { }, regT0, regT1);
    emitJumpSlowToHot(branchTest32(Zero, returnValueGPR), target);
}

void JIT::emit_op_to_number(const JSInstruction* currentInstruction)
{
    auto bytecode = currentInstruction->as<OpToNumber>();
    VirtualRegister dstVReg = bytecode.m_dst;
    VirtualRegister srcVReg = bytecode.m_operand;
    UnaryArithProfile* arithProfile = &m_unlinkedCodeBlock->unaryArithProfile(bytecode.m_profileIndex);

    emitGetVirtualRegister(srcVReg, regT0);

    auto isInt32 = branchIfInt32(regT0);
    addSlowCase(branchIfNotNumber(regT0));
    if (arithProfile && shouldEmitProfiling())
        arithProfile->emitUnconditionalSet(*this, UnaryArithProfile::observedNumberBits());
    isInt32.link(this);
    if (srcVReg != dstVReg)
        emitPutVirtualRegister(dstVReg, regT0);
    else
        noteVirtualRegisterIsInRegister(dstVReg, regT0);
}

void JIT::emit_op_to_numeric(const JSInstruction* currentInstruction)
{
    auto bytecode = currentInstruction->as<OpToNumeric>();
    VirtualRegister dstVReg = bytecode.m_dst;
    VirtualRegister srcVReg = bytecode.m_operand;
    UnaryArithProfile* arithProfile = &m_unlinkedCodeBlock->unaryArithProfile(bytecode.m_profileIndex);

    emitGetVirtualRegister(srcVReg, regT0);

    auto isInt32 = branchIfInt32(regT0);

    Jump isNotCell = branchIfNotCell(regT0);
    addSlowCase(branchIfNotHeapBigInt(regT0));
    if (arithProfile && shouldEmitProfiling())
        move(TrustedImm32(UnaryArithProfile::observedNonNumberBits()), regT5);
    Jump isBigInt = jump();

    isNotCell.link(this);
    addSlowCase(branchIfNotNumber(regT0));
    if (arithProfile && shouldEmitProfiling())
        move(TrustedImm32(UnaryArithProfile::observedNumberBits()), regT5);
    isBigInt.link(this);

    if (arithProfile && shouldEmitProfiling())
        arithProfile->emitUnconditionalSet(*this, regT5);

    isInt32.link(this);
    if (srcVReg != dstVReg)
        emitPutVirtualRegister(dstVReg, regT0);
    else
        noteVirtualRegisterIsInRegister(dstVReg, regT0);
}

void JIT::emit_op_to_string(const JSInstruction* currentInstruction)
{
    auto bytecode = currentInstruction->as<OpToString>();
    VirtualRegister dstVReg = bytecode.m_dst;
    VirtualRegister srcVReg = bytecode.m_operand;

    emitGetVirtualRegister(srcVReg, regT0);

    addSlowCase(branchIfNotCell(regT0));
    addSlowCase(branchIfNotString(regT0));

    if (srcVReg != dstVReg)
        emitPutVirtualRegister(dstVReg, regT0);
    else
        noteVirtualRegisterIsInRegister(dstVReg, regT0);
}

void JIT::emit_op_to_object(const JSInstruction* currentInstruction)
{
    auto bytecode = currentInstruction->as<OpToObject>();
    VirtualRegister dstVReg = bytecode.m_dst;
    VirtualRegister srcVReg = bytecode.m_operand;

    emitGetVirtualRegister(srcVReg, regT0);

    addSlowCase(branchIfNotCell(regT0));
    addSlowCase(branchIfNotObject(regT0));

    emitValueProfilingSite(bytecode, regT0);
    if (srcVReg != dstVReg)
        emitPutVirtualRegister(dstVReg, regT0);
    else
        noteVirtualRegisterIsInRegister(dstVReg, regT0);
}

void JIT::emit_op_catch(const JSInstruction* currentInstruction)
{
    auto bytecode = currentInstruction->as<OpCatch>();

    restoreCalleeSavesFromEntryFrameCalleeSavesBuffer(vm().topEntryFrame);

    move(TrustedImmPtr(m_vm), regT3);
    loadPtr(Address(regT3, VM::callFrameForCatchOffset()), callFrameRegister);
    storePtr(TrustedImmPtr(nullptr), Address(regT3, VM::callFrameForCatchOffset()));

    addPtr(TrustedImm32(stackPointerOffsetFor(m_unlinkedCodeBlock) * sizeof(Register)), callFrameRegister, stackPointerRegister);

    // When the LLInt throws an exception, there is a chance that we've already tiered up
    // the same CodeBlock to baseline, and we'll catch the exception in the baseline JIT (because
    // we updated the exception handlers to point here). Because the LLInt uses a different value
    // inside GPRInfo::jitDataRegister, the callee saves we restore above may not contain the correct register.
    // So we replenish it here.
    {
        loadPtr(addressFor(CallFrameSlot::codeBlock), regT0);
        loadPtr(Address(regT0, CodeBlock::offsetOfJITData()), GPRInfo::jitDataRegister);
    }

    callOperationNoExceptionCheck(operationRetrieveAndClearExceptionIfCatchable, TrustedImmPtr(&vm()));
    Jump isCatchableException = branchTest32(NonZero, returnValueGPR);
    jumpToExceptionHandler(vm());
    isCatchableException.link(this);

    move(returnValueGPR, regT0);
    emitPutVirtualRegister(bytecode.m_exception, regT0);

    loadValue(Address(regT0, Exception::valueOffset()), regT0);
    emitPutVirtualRegister(bytecode.m_thrownValue, regT0);

#if ENABLE(DFG_JIT)
    // FIXME: consider inline caching the process of doing OSR entry, including
    // argument type proofs, storing locals to the buffer, etc
    // https://bugs.webkit.org/show_bug.cgi?id=175598

    callOperationNoExceptionCheck(operationTryOSREnterAtCatchAndValueProfile, TrustedImmPtr(&vm()), m_bytecodeIndex.asBits());
    auto skipOSREntry = branchTestPtr(Zero, returnValueGPR);
    emitPutToCallFrameHeader(returnValueGPR2, CallFrameSlot::codeBlock);
    emitRestoreCalleeSaves();
    farJump(returnValueGPR, ExceptionHandlerPtrTag);
    skipOSREntry.link(this);
#endif // ENABLE(DFG_JIT)
}

void JIT::emit_op_identity_with_profile(const JSInstruction*)
{
    // We don't need to do anything here...
}

void JIT::emit_op_get_parent_scope(const JSInstruction* currentInstruction)
{
    auto bytecode = currentInstruction->as<OpGetParentScope>();
    VirtualRegister currentScope = bytecode.m_scope;
    emitGetVirtualRegister(currentScope, regT0);
    loadPtr(Address(regT0, JSScope::offsetOfNext()), regT0);
    emitPutVirtualRegister(bytecode.m_dst, regT0);
}

void JIT::emit_op_switch_imm(const JSInstruction* currentInstruction)
{
    auto bytecode = currentInstruction->as<OpSwitchImm>();
    size_t tableIndex = bytecode.m_tableIndex;
    VirtualRegister scrutinee = bytecode.m_scrutinee;

    const UnlinkedSimpleJumpTable& unlinkedTable = m_unlinkedCodeBlock->unlinkedSwitchJumpTable(tableIndex);
    int32_t defaultOffset = unlinkedTable.defaultOffset();
    SimpleJumpTable& linkedTable = m_switchJumpTables[tableIndex];
    m_switches.append(SwitchRecord(tableIndex, m_bytecodeIndex, defaultOffset, SwitchRecord::Immediate));

    emitGetVirtualRegister(scrutinee, regT0);
    auto notInt32 = branchIfNotInt32(regT0);

    auto dispatch = label();
    if (unlinkedTable.isList()) {
        Vector<int64_t, 16> cases(ReserveCapacityTag { }, unlinkedTable.m_branchOffsets.size() / 2);
        Vector<int64_t, 16> jumps(ReserveCapacityTag { }, unlinkedTable.m_branchOffsets.size() / 2);

        for (unsigned i = 0; i < unlinkedTable.m_branchOffsets.size(); i += 2) {
            int32_t value = unlinkedTable.m_branchOffsets[i];
            int32_t target = unlinkedTable.m_branchOffsets[i + 1];
            cases.append(value);
            jumps.append(target);
        }

        BinarySwitch binarySwitch(regT0, cases.span(), BinarySwitch::Int32);
        while (binarySwitch.advance(*this))
            addJump(jump(), jumps[binarySwitch.caseIndex()]);
        addJump(binarySwitch.fallThrough(), defaultOffset);
    } else {
        linkedTable.ensureCTITable(unlinkedTable);
        sub32(Imm32(unlinkedTable.m_min), regT0);
        addJump(branch32(AboveOrEqual, regT0, Imm32(linkedTable.m_ctiOffsets.size())), defaultOffset);
        move(TrustedImmPtr(linkedTable.m_ctiOffsets.mutableSpan().data()), regT2);
        loadPtr(BaseIndex(regT2, regT0, ScalePtr), regT2);
        farJump(regT2, JSSwitchPtrTag);
    }

    notInt32.link(this);
    JumpList failureCases;
    failureCases.append(branchIfNotNumber(regT0));
    unboxDoubleWithoutAssertions(regT0, regT2, fpRegT0);
    branchConvertDoubleToInt32(fpRegT0, regT0, failureCases, fpRegT1, /* shouldCheckNegativeZero */ false);
    jump().linkTo(dispatch, this);
    addJump(failureCases, defaultOffset);
}

void JIT::emit_op_switch_char(const JSInstruction* currentInstruction)
{
    auto bytecode = currentInstruction->as<OpSwitchChar>();
    size_t tableIndex = bytecode.m_tableIndex;
    VirtualRegister scrutinee = bytecode.m_scrutinee;

    const UnlinkedSimpleJumpTable& unlinkedTable = m_unlinkedCodeBlock->unlinkedSwitchJumpTable(tableIndex);
    int32_t defaultOffset = unlinkedTable.defaultOffset();
    SimpleJumpTable& linkedTable = m_switchJumpTables[tableIndex];
    m_switches.append(SwitchRecord(tableIndex, m_bytecodeIndex, defaultOffset, SwitchRecord::Character));

    auto dispatch = label();
    emitGetVirtualRegister(scrutinee, regT0);
    addJump(branchIfNotCell(regT0), defaultOffset);
    addJump(branchIfNotString(regT0), defaultOffset);

    loadPtr(Address(regT0, JSString::offsetOfValue()), regT4);
    auto isRope = branchIfRopeStringImpl(regT4);
    addJump(branch32(NotEqual, Address(regT4, StringImpl::lengthMemoryOffset()), TrustedImm32(1)), defaultOffset);
    loadPtr(Address(regT4, StringImpl::dataOffset()), regT5);
    auto is8Bit = branchTest64(NonZero, Address(regT4, StringImpl::stateOffset()), TrustedImm32(StringImpl::flagIs8Bit()));
    load16(Address(regT5), regT5);
    auto loaded = jump();
    is8Bit.link(this);
    load8(Address(regT5), regT5);
    loaded.link(this);

    if (unlinkedTable.isList()) {
        Vector<int64_t, 16> cases(ReserveCapacityTag { }, unlinkedTable.m_branchOffsets.size() / 2);
        Vector<int64_t, 16> jumps(ReserveCapacityTag { }, unlinkedTable.m_branchOffsets.size() / 2);
        for (unsigned i = 0; i < unlinkedTable.m_branchOffsets.size(); i += 2) {
            int32_t value = unlinkedTable.m_branchOffsets[i];
            int32_t target = unlinkedTable.m_branchOffsets[i + 1];
            cases.append(value);
            jumps.append(target);
        }

        BinarySwitch binarySwitch(regT5, cases.span(), BinarySwitch::Int32);
        while (binarySwitch.advance(*this))
            addJump(jump(), jumps[binarySwitch.caseIndex()]);
        addJump(binarySwitch.fallThrough(), defaultOffset);
    } else {
        linkedTable.ensureCTITable(unlinkedTable);
        sub32(Imm32(unlinkedTable.m_min), regT5);
        addJump(branch32(AboveOrEqual, regT5, Imm32(linkedTable.m_ctiOffsets.size())), defaultOffset);
        move(TrustedImmPtr(linkedTable.m_ctiOffsets.mutableSpan().data()), regT2);
        loadPtr(BaseIndex(regT2, regT5, ScalePtr), regT2);
        farJump(regT2, JSSwitchPtrTag);
    }

    isRope.link(this);
    addJump(branch32(NotEqual, Address(regT0, JSRopeString::offsetOfLength()), TrustedImm32(1)), defaultOffset);
    callOperation(operationResolveRope, GlobalObjectArgument { }, regT0);
    jump().linkTo(dispatch, this);
}

void JIT::emit_op_switch_string(const JSInstruction* currentInstruction)
{
    auto bytecode = currentInstruction->as<OpSwitchString>();
    size_t tableIndex = bytecode.m_tableIndex;
    VirtualRegister scrutinee = bytecode.m_scrutinee;

    // create jump table for switch destinations, track this switch statement.
    const UnlinkedStringJumpTable& unlinkedTable = m_unlinkedCodeBlock->unlinkedStringSwitchJumpTable(tableIndex);
    int32_t defaultOffset = unlinkedTable.defaultOffset();
    StringJumpTable& linkedTable = m_stringSwitchJumpTables[tableIndex];
    m_switches.append(SwitchRecord(tableIndex, m_bytecodeIndex, defaultOffset, SwitchRecord::String));
    linkedTable.ensureCTITable(unlinkedTable);

    using BaselineJITRegisters::SwitchString::globalObjectGPR;
    using BaselineJITRegisters::SwitchString::scrutineeGPR;
    using BaselineJITRegisters::SwitchString::scratch1GPR;

    emitGetVirtualRegister(scrutinee, scrutineeGPR);

    // Fast path: if the scrutinee is an atom, dispatch inline using pointer comparison.
    // Switch keys are always atoms as asserted in BytecodeGenerator::endSwitch, and also here.
    unsigned caseCount = unlinkedTable.m_offsetTable.size();
    if (caseCount && caseCount <= Options::maximumInlineStringSwitchCaseCount()) {
        Vector<int64_t, 16> caseKeys(ReserveCapacityTag { }, caseCount);
        Vector<int32_t, 16> caseTargets(ReserveCapacityTag { }, caseCount);
        for (auto& entry : unlinkedTable.m_offsetTable) {
            ASSERT(entry.key->isAtom());
            caseKeys.append(static_cast<int64_t>(std::bit_cast<intptr_t>(entry.key.get())));
            caseTargets.append(entry.value.m_branchOffset);
        }

        JumpList slowCases;
        slowCases.append(branchIfNotCell(scrutineeGPR));
        slowCases.append(branchIfNotString(scrutineeGPR));
        slowCases.append(loadCacheableIdentifierImpl(scrutineeGPR, scratch1GPR, /* propertyIsString */ true, /* propertyIsSymbol */ false));

        BinarySwitch binarySwitch(scratch1GPR, caseKeys.span(), BinarySwitch::IntPtr);
        while (binarySwitch.advance(*this))
            addJump(jump(), caseTargets[binarySwitch.caseIndex()]);
        addJump(binarySwitch.fallThrough(), defaultOffset);

        slowCases.link(this);
    }

    loadGlobalObject(globalObjectGPR);
    callOperation(operationSwitchStringWithUnknownKeyType, globalObjectGPR, scrutineeGPR, tableIndex);
    farJump(returnValueGPR, JSSwitchPtrTag);
}

void JIT::emit_op_eq_null(const JSInstruction* currentInstruction)
{
    auto bytecode = currentInstruction->as<OpEqNull>();
    VirtualRegister dst = bytecode.m_dst;
    VirtualRegister src1 = bytecode.m_operand;

    emitGetVirtualRegister(src1, regT0);
    Jump isImmediate = branchIfNotCell(regT0);

    Jump isMasqueradesAsUndefined = branchTest8(NonZero, Address(regT0, JSCell::typeInfoFlagsOffset()), TrustedImm32(MasqueradesAsUndefined));
    move(TrustedImm32(0), regT0);
    Jump wasNotMasqueradesAsUndefined = jump();

    isMasqueradesAsUndefined.link(this);
    emitLoadStructure(regT0, regT2);
    loadGlobalObject(regT0);
    loadPtr(Address(regT2, Structure::realmOffset()), regT2);
    comparePtr(Equal, regT0, regT2, regT0);
    Jump wasNotImmediate = jump();

    isImmediate.link(this);

    emitTurnUndefinedIntoNull(regT0);
    isNull(regT0, regT0);

    wasNotImmediate.link(this);
    wasNotMasqueradesAsUndefined.link(this);

    boxBoolean(regT0, regT0);
    emitPutVirtualRegister(dst, regT0);
}

void JIT::emit_op_neq_null(const JSInstruction* currentInstruction)
{
    auto bytecode = currentInstruction->as<OpNeqNull>();
    VirtualRegister dst = bytecode.m_dst;
    VirtualRegister src1 = bytecode.m_operand;

    emitGetVirtualRegister(src1, regT0);
    Jump isImmediate = branchIfNotCell(regT0);

    Jump isMasqueradesAsUndefined = branchTest8(NonZero, Address(regT0, JSCell::typeInfoFlagsOffset()), TrustedImm32(MasqueradesAsUndefined));
    move(TrustedImm32(1), regT0);
    Jump wasNotMasqueradesAsUndefined = jump();

    isMasqueradesAsUndefined.link(this);
    emitLoadStructure(regT0, regT2);
    loadGlobalObject(regT0);
    loadPtr(Address(regT2, Structure::realmOffset()), regT2);
    comparePtr(NotEqual, regT0, regT2, regT0);
    Jump wasNotImmediate = jump();

    isImmediate.link(this);

    emitTurnUndefinedIntoNull(regT0);
    isNotNull(regT0, regT0);

    wasNotImmediate.link(this);
    wasNotMasqueradesAsUndefined.link(this);

    boxBoolean(regT0, regT0);
    emitPutVirtualRegister(dst, regT0);
}

void JIT::emitGetScope(VirtualRegister destination)
{
    emitGetFromCallFrameHeaderPtr(CallFrameSlot::callee, regT0);
    loadPtr(Address(regT0, JSCallee::offsetOfScopeChain()), regT0);
    emitPutVirtualRegister(destination, regT0);
}

void JIT::emitCheckTraps()
{
    addSlowCase(branchTest32(NonZero, AbsoluteAddress(m_vm->traps().trapBitsAddress()), TrustedImm32(VMTraps::AsyncEvents)));
}

void JIT::emit_op_enter(const JSInstruction*)
{
    // Even though CTI doesn't use them, we initialize our constant
    // registers to zap stale pointers, to avoid unnecessarily prolonging
    // object lifetime and increasing GC pressure.

    ASSERT(m_bytecodeIndex.offset() == 0);
    size_t count = m_unlinkedCodeBlock->numVars();
    uint32_t localsToInit = count - CodeBlock::llintBaselineCalleeSaveSpaceAsVirtualRegisters();
    RELEASE_ASSERT(localsToInit < count);

    using BaselineJITRegisters::Enter::scratch1GPR;
    using BaselineJITRegisters::Enter::scratch2GPR;
    using BaselineJITRegisters::Enter::scratch3GPR;

    if (m_profiledCodeBlock->couldBeTainted())
        store8(TrustedImm32(1), vm().addressOfMightBeExecutingTaintedCode());

    size_t startLocal = CodeBlock::llintBaselineCalleeSaveSpaceAsVirtualRegisters();
    int startOffset = virtualRegisterForLocal(startLocal).offset();
    ASSERT(startOffset <= 0);
    int32_t base = (startOffset + 1) - localsToInit;

    if (localsToInit == 1 && virtualRegisterForLocal(startLocal) == m_profiledCodeBlock->scopeRegister()) {
        // This happens frequently. Only one var is used and it is |scope|. Since emitGetScope will fill it,
        // we do not need to fill it to undefined.
        localsToInit = 0;
    }

    if (localsToInit) {
        moveTrustedValue(jsUndefined(), scratch3GPR);
#if CPU(ARM64)
        unsigned index = 0;
        if (localsToInit & 0x1) {
            storeValue(scratch3GPR, Address(GPRInfo::callFrameRegister, (base + index) * sizeof(Register)));
            ++index;
        }
        if (localsToInit <= 10) {
            for (; index < localsToInit; index += 2)
                storePair64(scratch3GPR, scratch3GPR, Address(GPRInfo::callFrameRegister, (base + index) * sizeof(Register)));
        } else {
            addPtr(TrustedImm32((base + localsToInit) * sizeof(Register)), GPRInfo::callFrameRegister, scratch1GPR);
            addPtr(TrustedImm32((base + index) * sizeof(Register)), GPRInfo::callFrameRegister, scratch2GPR);
            auto initLoop = label();
            storePair64(scratch3GPR, scratch3GPR, PostIndexAddress(scratch2GPR, sizeof(Register) * 2));
            branchPtr(LessThan, scratch2GPR, scratch1GPR).linkTo(initLoop, this);
        }
#else
        addPtr(TrustedImm32((base + localsToInit) * sizeof(Register)), GPRInfo::callFrameRegister, scratch1GPR);
        addPtr(TrustedImm32(base * sizeof(Register)), GPRInfo::callFrameRegister, scratch2GPR);
        auto initLoop = label();
        storeValue(scratch3GPR, Address(scratch2GPR));
        addPtr(TrustedImm32(sizeof(Register)), scratch2GPR);
        branchPtr(LessThan, scratch2GPR, scratch1GPR).linkTo(initLoop, this);
#endif
    }

    emitGetScope(m_profiledCodeBlock->scopeRegister());

    loadPtr(addressFor(CallFrameSlot::codeBlock), argumentGPR1);
    loadPtr(Address(argumentGPR1, CodeBlock::offsetOfVM()), argumentGPR3);

    addSlowCase(branchTest32(NonZero, Address(argumentGPR3, VM::offsetOfTrapsBits()), TrustedImm32(VMTraps::AsyncEvents))); // Fast check-traps.
    addSlowCase(branchIfBarriered(argumentGPR3, argumentGPR1, argumentGPR2));
#if ENABLE(DFG_JIT)
    if (Options::useDFGJIT()) {
        if (canBeOptimized()) {
            load32(Address(GPRInfo::jitDataRegister, BaselineJITData::offsetOfJITExecuteCounter()), argumentGPR2);
            addSlowCase(branchAdd32(PositiveOrZero, TrustedImm32(Options::executionCounterIncrementForEntry()), argumentGPR2));
            store32(argumentGPR2, Address(GPRInfo::jitDataRegister, BaselineJITData::offsetOfJITExecuteCounter()));
        }
    }
#endif
}

MacroAssemblerCodeRef<JITThunkPtrTag> JIT::op_enter_handlerGenerator(VM& vm)
{
    CCallHelpers jit;

    jit.emitCTIThunkPrologue();

    auto noTrap = jit.branchTest32(Zero, AbsoluteAddress(vm.traps().trapBitsAddress()), TrustedImm32(VMTraps::AsyncEvents));
    {
        // Call slow operation
        jit.store32(TrustedImm32(0), highWordFor(CallFrameSlot::argumentCountIncludingThis));
        jit.prepareCallOperation(vm);
        loadGlobalObject(jit, argumentGPR1);
        jit.setupArguments<decltype(operationHandleTraps)>(argumentGPR1);
        jit.callOperation<OperationPtrTag>(operationHandleTraps);
        jit.emitNonPatchableExceptionCheck(vm).linkThunk(CodeLocationLabel { vm.getCTIStub(CommonJITThunkID::HandleException).retaggedCode<NoPtrTag>() }, &jit);
    }
    noTrap.link(&jit);

    // emitWriteBarrier(m_codeBlock).
    jit.loadPtr(addressFor(CallFrameSlot::codeBlock), argumentGPR1);
    auto ownerIsRememberedOrInEden = jit.barrierBranch(vm, argumentGPR1, argumentGPR2);
    {
        // op_enter is always at bytecodeOffset 0.
        jit.store32(TrustedImm32(0), highWordFor(CallFrameSlot::argumentCountIncludingThis));
        jit.prepareCallOperation(vm);

        jit.setupArguments<decltype(operationWriteBarrierSlowPath)>(TrustedImmPtr(&vm), argumentGPR1);
        jit.callOperation<OperationPtrTag>(operationWriteBarrierSlowPath);
    }
    ownerIsRememberedOrInEden.link(&jit);

#if ENABLE(DFG_JIT)
    if (Options::useDFGJIT()) {
        // emitEnterOptimizationCheck().
        JumpList skipOptimize;

        skipOptimize.append(jit.branchAdd32(Signed, TrustedImm32(Options::executionCounterIncrementForEntry()), Address(GPRInfo::jitDataRegister, BaselineJITData::offsetOfJITExecuteCounter())));

        jit.copyLLIntBaselineCalleeSavesFromFrameOrRegisterToEntryFrameCalleeSavesBuffer(vm.topEntryFrame);
        jit.prepareCallOperation(vm);

        constexpr GPRReg vmPointerArgGPR { GPRInfo::argumentGPR0 };
        constexpr GPRReg bytecodeIndexBitsArgGPR { GPRInfo::argumentGPR1 };

        jit.move(TrustedImmPtr(&vm), vmPointerArgGPR);
        jit.move(TrustedImm32(0), bytecodeIndexBitsArgGPR);

        jit.callOperation<OperationPtrTag>(operationOptimize);

        skipOptimize.append(jit.branchTestPtr(Zero, returnValueGPR));
        jit.farJump(returnValueGPR, GPRInfo::callFrameRegister);

        skipOptimize.link(&jit);
    }
#endif // ENABLE(DFG_JIT)

    jit.emitCTIThunkEpilogue();
    jit.ret();

    LinkBuffer patchBuffer(jit, GLOBAL_THUNK_ID, LinkBuffer::Profile::ExtraCTIThunk);
    return FINALIZE_THUNK(patchBuffer, JITThunkPtrTag, "op_enter_handler"_s, "Baseline: op_enter_handler");
}

void JIT::emit_op_get_scope(const JSInstruction* currentInstruction)
{
    auto bytecode = currentInstruction->as<OpGetScope>();
    emitGetScope(bytecode.m_dst);
}

void JIT::emit_op_to_this(const JSInstruction* currentInstruction)
{
    auto bytecode = currentInstruction->as<OpToThis>();
    VirtualRegister srcDst = bytecode.m_srcDst;

    emitGetVirtualRegister(srcDst, regT0);

    emitJumpSlowCaseIfNotJSCell(regT0, srcDst);

    load32FromMetadata(bytecode, OpToThis::Metadata::offsetOfCachedStructureID(), regT2);
    Jump done = branch32(Equal, Address(regT0, JSCell::structureIDOffset()), regT2);
    load32FromMetadata(bytecode, OpToThis::Metadata::offsetOfToThisStatus(), regT2);
    addSlowCase(branch32(NotEqual, regT2, TrustedImm32(ToThisConflicted)));
    addSlowCase(branchIfNotObject(regT0));
    addSlowCase(branchIfType(regT0, JSTypeRange { JSType(FirstScopeType), JSType(LastScopeType) }));
    emitValueProfilingSite(bytecode, regT0);
    done.link(this);
    noteVirtualRegisterIsInRegister(srcDst, regT0);
}

void JIT::emit_op_create_this(const JSInstruction* currentInstruction)
{
    auto bytecode = currentInstruction->as<OpCreateThis>();
    VirtualRegister callee = bytecode.m_callee;
    RegisterID calleeReg = regT0;
    RegisterID rareDataReg = regT4;
    RegisterID resultReg = regT0;
    RegisterID allocatorReg = regT1;
    RegisterID structureReg = regT2;
    RegisterID cachedFunctionReg = regT4;
    RegisterID scratchReg = regT3;

    emitGetVirtualRegister(callee, calleeReg);
    addSlowCase(branchIfNotFunction(calleeReg));
    loadPtr(Address(calleeReg, JSFunction::offsetOfExecutableOrRareData()), rareDataReg);
    addSlowCase(branchTestPtr(Zero, rareDataReg, TrustedImm32(JSFunction::rareDataTag)));
    loadPtr(Address(rareDataReg, FunctionRareData::offsetOfObjectAllocationProfile() + ObjectAllocationProfileWithPrototype::offsetOfAllocator() - JSFunction::rareDataTag), allocatorReg);
    loadPtr(Address(rareDataReg, FunctionRareData::offsetOfObjectAllocationProfile() + ObjectAllocationProfileWithPrototype::offsetOfStructure() - JSFunction::rareDataTag), structureReg);

    loadPtrFromMetadata(bytecode, OpCreateThis::Metadata::offsetOfCachedCallee(), cachedFunctionReg);
    Jump hasSeenMultipleCallees = branchPtr(Equal, cachedFunctionReg, TrustedImmPtr(JSCell::seenMultipleCalleeObjects()));
    addSlowCase(branchPtr(NotEqual, calleeReg, cachedFunctionReg));
    hasSeenMultipleCallees.link(this);

    JumpList slowCases;
    auto butterfly = TrustedImmPtr(nullptr);
    emitAllocateJSObject(resultReg, JITAllocator::variable(), allocatorReg, structureReg, butterfly, scratchReg, slowCases, SlowAllocationResult::UndefinedBehavior);
    load8(Address(structureReg, Structure::inlineCapacityOffset()), scratchReg);
    emitInitializeInlineStorage(resultReg, scratchReg);
    Jump hasMonoProto = branchTest64(NonZero, Address(structureReg, Structure::prototypeOffset()));
    emitGetVirtualRegister(callee, scratchReg);
    loadPtr(Address(scratchReg, JSFunction::offsetOfExecutableOrRareData()), scratchReg);
    loadPtr(Address(scratchReg, FunctionRareData::offsetOfObjectAllocationProfile() + ObjectAllocationProfileWithPrototype::offsetOfPrototype() - JSFunction::rareDataTag), scratchReg);
    store64(scratchReg, Address(resultReg, offsetRelativeToBase(knownPolyProtoOffset)));
    hasMonoProto.link(this);
    mutatorFence(*m_vm);
    addSlowCase(slowCases);
    emitPutVirtualRegister(bytecode.m_dst, resultReg);
}

void JIT::emit_op_check_tdz(const JSInstruction* currentInstruction)
{
    auto bytecode = currentInstruction->as<OpCheckTdz>();
    emitGetVirtualRegister(bytecode.m_targetVirtualRegister, regT0);
    addSlowCase(branchIfEmpty(regT0));
    noteVirtualRegisterIsInRegister(bytecode.m_targetVirtualRegister, regT0);
}

// Slow cases

template<typename Op>
void JIT::compileOpEqSlowCase(const JSInstruction* currentInstruction, Vector<SlowCaseEntry>::iterator& iter)
{
    constexpr bool isEq = std::is_same_v<Op, OpEq>;
    linkAllSlowCases(iter);

    auto bytecode = currentInstruction->as<Op>();
    if (auto equality = booleanLiteralEquality(bytecode.m_lhs, bytecode.m_rhs))
        moveTrustedValue(jsBoolean(equality->literal), regT1);
    else {
        JumpList notBothBoolean;
        notBothBoolean.append(branchIfNotBoolean(regT0, regT2));
        notBothBoolean.append(branchIfNotBoolean(regT1, regT2));
        compare64(isEq ? Equal : NotEqual, regT0, regT1, regT0);
        boxBoolean(regT0, regT0);
        emitPutVirtualRegister(bytecode.m_dst, regT0);
        emitJumpSlowToHot(jump(), currentInstruction->size());
        notBothBoolean.link(this);
    }

    callOperation(operationCompareEq, GlobalObjectArgument { }, regT0, regT1);
    if constexpr (!isEq)
        xor32(TrustedImm32(0x1), returnValueGPR);
    boxBoolean(returnValueGPR, returnValueGPR);
    emitPutVirtualRegister(bytecode.m_dst, returnValueGPR);
}

void JIT::emitSlow_op_eq(const JSInstruction* currentInstruction, Vector<SlowCaseEntry>::iterator& iter)
{
    compileOpEqSlowCase<OpEq>(currentInstruction, iter);
}

void JIT::emitSlow_op_neq(const JSInstruction* currentInstruction, Vector<SlowCaseEntry>::iterator& iter)
{
    compileOpEqSlowCase<OpNeq>(currentInstruction, iter);
}

template<typename Op>
void JIT::compileOpEqJumpSlowCase(const JSInstruction* currentInstruction, Vector<SlowCaseEntry>::iterator& iter)
{
    constexpr bool isEq = std::is_same_v<Op, OpJeq>;
    linkAllSlowCases(iter);

    auto bytecode = currentInstruction->as<Op>();
    unsigned target = jumpTarget(currentInstruction, bytecode.m_targetLabel);
    if (auto equality = booleanLiteralEquality(bytecode.m_lhs, bytecode.m_rhs))
        moveTrustedValue(jsBoolean(equality->literal), regT1);
    else {
        JumpList notBothBoolean;
        notBothBoolean.append(branchIfNotBoolean(regT0, regT2));
        notBothBoolean.append(branchIfNotBoolean(regT1, regT2));
        emitJumpSlowToHot(branch64(isEq ? Equal : NotEqual, regT0, regT1), target);
        emitJumpSlowToHot(jump(), currentInstruction->size());
        notBothBoolean.link(this);
    }

    callOperation(operationCompareEq, GlobalObjectArgument { }, regT0, regT1);
    emitJumpSlowToHot(branchTest32(isEq ? NonZero : Zero, returnValueGPR), target);
}

void JIT::emitSlow_op_jeq(const JSInstruction* currentInstruction, Vector<SlowCaseEntry>::iterator& iter)
{
    compileOpEqJumpSlowCase<OpJeq>(currentInstruction, iter);
}

void JIT::emitSlow_op_jneq(const JSInstruction* currentInstruction, Vector<SlowCaseEntry>::iterator& iter)
{
    compileOpEqJumpSlowCase<OpJneq>(currentInstruction, iter);
}

void JIT::emit_op_debug(const JSInstruction* currentInstruction)
{
    auto bytecode = currentInstruction->as<OpDebug>();
    loadPtr(addressFor(CallFrameSlot::codeBlock), regT0);
    load32(Address(regT0, CodeBlock::offsetOfDebuggerRequests()), regT0);
    Jump noDebuggerRequests = branchTest32(Zero, regT0);
    emitGetVirtualRegister(bytecode.m_data, regT2);
    callOperation(operationDebug, TrustedImmPtr(&vm()), static_cast<int>(bytecode.m_debugHookType), regT2);
    noDebuggerRequests.link(this);
}

void JIT::emit_op_loop_hint(const JSInstruction* instruction)
{
    if (Options::returnEarlyFromInfiniteLoopsForFuzzing() && m_unlinkedCodeBlock->loopHintsAreEligibleForFuzzingEarlyReturn()) [[unlikely]] {
        uintptr_t* ptr = vm().getLoopHintExecutionCounter(instruction);
        loadPtr(ptr, regT0);
        auto skipEarlyReturn = branchPtr(Below, regT0, TrustedImmPtr(Options::earlyReturnFromInfiniteLoopsLimit()));

        loadGlobalObject(returnValueGPR);
        loadPtr(Address(returnValueGPR, JSGlobalObject::offsetOfGlobalThis()), returnValueGPR);

        checkStackPointerAlignment();
        emitRestoreCalleeSaves();
        emitFunctionEpilogue();
        ret();

        skipEarlyReturn.link(this);
        addPtr(TrustedImm32(1), regT0);
        storePtr(regT0, ptr);
    }

    // Emit the JIT optimization check: 
    if (canBeOptimized())
        addSlowCase(branchAdd32(PositiveOrZero, TrustedImm32(Options::executionCounterIncrementForLoop()), Address(GPRInfo::jitDataRegister, BaselineJITData::offsetOfJITExecuteCounter())));
}

void JIT::emitSlow_op_loop_hint(const JSInstruction* currentInstruction, Vector<SlowCaseEntry>::iterator& iter)
{
#if ENABLE(DFG_JIT)
    // Emit the slow path for the JIT optimization check:
    if (canBeOptimized()) {
        linkAllSlowCases(iter);

        copyLLIntBaselineCalleeSavesFromFrameOrRegisterToEntryFrameCalleeSavesBuffer(vm().topEntryFrame);

        callOperationNoExceptionCheck(operationOptimize, TrustedImmPtr(&vm()), m_bytecodeIndex.asBits());
        Jump noOptimizedEntry = branchTestPtr(Zero, returnValueGPR);
        if (ASSERT_ENABLED) {
            Jump ok = branchPtr(MacroAssembler::Above, returnValueGPR, TrustedImmPtr(std::bit_cast<void*>(static_cast<intptr_t>(1000))));
            abortWithReason(JITUnreasonableLoopHintJumpTarget);
            ok.link(this);
        }
        farJump(returnValueGPR, GPRInfo::callFrameRegister);
        noOptimizedEntry.link(this);

        emitJumpSlowToHot(jump(), currentInstruction->size());
    }
#else
    UNUSED_PARAM(currentInstruction);
    UNUSED_PARAM(iter);
#endif
}

void JIT::emit_op_check_traps(const JSInstruction*)
{
    emitCheckTraps();
}

void JIT::emit_op_nop(const JSInstruction*)
{
}

void JIT::emit_op_super_sampler_begin(const JSInstruction*)
{
    add32(TrustedImm32(1), AbsoluteAddress(std::bit_cast<void*>(&g_superSamplerCount)));
}

void JIT::emit_op_super_sampler_end(const JSInstruction*)
{
    sub32(TrustedImm32(1), AbsoluteAddress(std::bit_cast<void*>(&g_superSamplerCount)));
}

void JIT::emitSlow_op_enter(const JSInstruction*, Vector<SlowCaseEntry>::iterator& iter)
{
    linkAllSlowCases(iter);
    nearCallThunk(CodeLocationLabel { vm().getCTIStub(op_enter_handlerGenerator).retaggedCode<NoPtrTag>() });
}

void JIT::emitSlow_op_check_traps(const JSInstruction*, Vector<SlowCaseEntry>::iterator& iter)
{
    linkAllSlowCases(iter);

    uint32_t bytecodeOffset = m_bytecodeIndex.offset();

    using BaselineJITRegisters::CheckTraps::bytecodeOffsetGPR;

    move(TrustedImm32(bytecodeOffset), bytecodeOffsetGPR);
    nearCallThunk(CodeLocationLabel { vm().getCTIStub(op_check_traps_handlerGenerator).retaggedCode<NoPtrTag>() });
}

MacroAssemblerCodeRef<JITThunkPtrTag> JIT::op_check_traps_handlerGenerator(VM& vm)
{
    CCallHelpers jit;

    using BaselineJITRegisters::CheckTraps::bytecodeOffsetGPR; // Incoming
    constexpr GPRReg globalObjectGPR = argumentGPR0;
    static_assert(noOverlap(bytecodeOffsetGPR, globalObjectGPR));

    jit.emitCTIThunkPrologue();

    // Call slow operation
    jit.store32(bytecodeOffsetGPR, highWordFor(CallFrameSlot::argumentCountIncludingThis));
    jit.prepareCallOperation(vm);
    loadGlobalObject(jit, globalObjectGPR);
    jit.setupArguments<decltype(operationHandleTraps)>(globalObjectGPR);
    jit.callOperation<OperationPtrTag>(operationHandleTraps);

    jit.emitCTIThunkEpilogue();

    // Tail call to exception check thunk
    jit.jumpThunk(CodeLocationLabel { vm.getCTIStub(CommonJITThunkID::CheckException).retaggedCode<NoPtrTag>() });

    LinkBuffer patchBuffer(jit, GLOBAL_THUNK_ID, LinkBuffer::Profile::ExtraCTIThunk);
    return FINALIZE_THUNK(patchBuffer, JITThunkPtrTag, "op_check_traps_handler"_s, "Baseline: op_check_traps_handler");
}

void JIT::emit_op_new_reg_exp(const JSInstruction* currentInstruction)
{
    auto bytecode = currentInstruction->as<OpNewRegExp>();
    VirtualRegister dst = bytecode.m_dst;
    VirtualRegister regexp = bytecode.m_regexp;
    GPRReg globalGPR = argumentGPR0;
    loadGlobalObject(globalGPR);
    callOperation(operationNewRegExp, globalGPR, TrustedImmPtr(uncheckedDowncast<RegExp>(m_unlinkedCodeBlock->getConstant(regexp))));
    emitPutVirtualRegister(dst, returnValueGPR);
}

void JIT::emit_op_new_reg_exp_shared(const JSInstruction* currentInstruction)
{
    auto bytecode = currentInstruction->as<OpNewRegExpShared>();
    loadGlobalObject(argumentGPR0);
    materializePointerIntoMetadata(bytecode, OpNewRegExpShared::Metadata::offsetOfCachedObject(), argumentGPR2);
    callOperation(operationNewRegExpShared, argumentGPR0, TrustedImmPtr(uncheckedDowncast<RegExp>(m_unlinkedCodeBlock->getConstant(bytecode.m_regexp))), argumentGPR2, TrustedImm32(bytecode.m_forTest));
    emitPutVirtualRegister(bytecode.m_dst, returnValueGPR);
}

template<typename Op>
void JIT::emitNewFuncCommon(const JSInstruction* currentInstruction)
{
    auto bytecode = currentInstruction->as<Op>();
    VirtualRegister dst = bytecode.m_dst;
    auto* unlinkedExecutable = m_unlinkedCodeBlock->functionDecl(bytecode.m_functionDecl);

    loadGlobalObject(argumentGPR0);
    emitGetVirtualRegister(bytecode.m_scope, argumentGPR1);
    auto constant = addToConstantPool(JITConstantPool::Type::FunctionDecl, std::bit_cast<void*>(static_cast<uintptr_t>(bytecode.m_functionDecl)));
    loadConstant(constant, argumentGPR2);

    OpcodeID opcodeID = Op::opcodeID;
    auto function = operationNewFunction;
    if (opcodeID == op_new_func)
        function = selectNewFunctionOperation(unlinkedExecutable);
    else if (opcodeID == op_new_generator_func)
        function = operationNewGeneratorFunction;
    else if (opcodeID == op_new_async_func)
        function = operationNewAsyncFunction;
    else {
        ASSERT(opcodeID == op_new_async_generator_func);
        function = operationNewAsyncGeneratorFunction;
    }
    callOperationNoExceptionCheck(function, dst, argumentGPR0, argumentGPR1, argumentGPR2);
}

void JIT::emit_op_new_func(const JSInstruction* currentInstruction)
{
    emitNewFuncCommon<OpNewFunc>(currentInstruction);
}

void JIT::emit_op_new_generator_func(const JSInstruction* currentInstruction)
{
    emitNewFuncCommon<OpNewGeneratorFunc>(currentInstruction);
}

void JIT::emit_op_new_async_generator_func(const JSInstruction* currentInstruction)
{
    emitNewFuncCommon<OpNewAsyncGeneratorFunc>(currentInstruction);
}

void JIT::emit_op_new_async_func(const JSInstruction* currentInstruction)
{
    emitNewFuncCommon<OpNewAsyncFunc>(currentInstruction);
}

template<typename Op>
void JIT::emitNewFuncExprCommon(const JSInstruction* currentInstruction)
{
    auto bytecode = currentInstruction->as<Op>();
    VirtualRegister dst = bytecode.m_dst;
    auto* unlinkedExecutable = m_unlinkedCodeBlock->functionExpr(bytecode.m_functionDecl);

    loadGlobalObject(argumentGPR0);
    emitGetVirtualRegister(bytecode.m_scope, argumentGPR1);
    auto constant = addToConstantPool(JITConstantPool::Type::FunctionExpr, std::bit_cast<void*>(static_cast<uintptr_t>(bytecode.m_functionDecl)));
    loadConstant(constant, argumentGPR2);

    OpcodeID opcodeID = Op::opcodeID;
    if (opcodeID == op_new_func_exp && isGeneratorOrAsyncFunctionBodyParseMode(unlinkedExecutable->parseMode())) {
        emitGetFromCallFrameHeaderPtr(CallFrameSlot::callee, argumentGPR3);
        callOperationNoExceptionCheck(operationNewGeneratorBodyFunction, dst, argumentGPR0, argumentGPR1, argumentGPR2, argumentGPR3);
        return;
    }

    auto function = operationNewFunction;
    if (opcodeID == op_new_func_exp)
        function = selectNewFunctionOperation(unlinkedExecutable);
    else if (opcodeID == op_new_generator_func_exp)
        function = operationNewGeneratorFunction;
    else if (opcodeID == op_new_async_func_exp)
        function = operationNewAsyncFunction;
    else {
        ASSERT(opcodeID == op_new_async_generator_func_exp);
        function = operationNewAsyncGeneratorFunction;
    }
    callOperationNoExceptionCheck(function, dst, argumentGPR0, argumentGPR1, argumentGPR2);
}

void JIT::emit_op_new_func_exp(const JSInstruction* currentInstruction)
{
    emitNewFuncExprCommon<OpNewFuncExp>(currentInstruction);
}

void JIT::emit_op_new_generator_func_exp(const JSInstruction* currentInstruction)
{
    emitNewFuncExprCommon<OpNewGeneratorFuncExp>(currentInstruction);
}

void JIT::emit_op_new_async_func_exp(const JSInstruction* currentInstruction)
{
    emitNewFuncExprCommon<OpNewAsyncFuncExp>(currentInstruction);
}

void JIT::emit_op_new_async_generator_func_exp(const JSInstruction* currentInstruction)
{
    emitNewFuncExprCommon<OpNewAsyncGeneratorFuncExp>(currentInstruction);
}

void JIT::emit_op_new_array(const JSInstruction* currentInstruction)
{
    auto bytecode = currentInstruction->as<OpNewArray>();
    VirtualRegister dst = bytecode.m_dst;
    VirtualRegister valuesStart = bytecode.m_argv;
    int size = bytecode.m_argc;
    addPtr(TrustedImm32(valuesStart.offset() * sizeof(Register)), callFrameRegister, argumentGPR2);
    materializePointerIntoMetadata(bytecode, OpNewArray::Metadata::offsetOfArrayAllocationProfile(), argumentGPR1);
    loadGlobalObject(argumentGPR0);
    callOperation(operationNewArrayWithProfile, dst, argumentGPR0, argumentGPR1, argumentGPR2, size);
}

void JIT::emit_op_new_array_with_size(const JSInstruction* currentInstruction)
{
    auto bytecode = currentInstruction->as<OpNewArrayWithSize>();
    VirtualRegister dst = bytecode.m_dst;
    VirtualRegister sizeIndex = bytecode.m_length;

    using Operation = decltype(operationNewArrayWithSizeAndProfile);
    constexpr GPRReg globalObjectGPR = preferredArgumentGPR<Operation, 0>();
    constexpr GPRReg profileGPR = preferredArgumentGPR<Operation, 1>();
    constexpr GPRReg sizeGPR = preferredArgumentGPR<Operation, 2>();

    materializePointerIntoMetadata(bytecode, OpNewArrayWithSize::Metadata::offsetOfArrayAllocationProfile(), profileGPR);
    emitGetVirtualRegister(sizeIndex, sizeGPR);
    loadGlobalObject(globalObjectGPR);
    callOperation(operationNewArrayWithSizeAndProfile, dst, globalObjectGPR, profileGPR, sizeGPR);
}

void JIT::emit_op_create_lexical_environment(const JSInstruction* currentInstruction)
{
    auto bytecode = currentInstruction->as<OpCreateLexicalEnvironment>();
    VirtualRegister dst = bytecode.m_dst;
    VirtualRegister scope = bytecode.m_scope;
    VirtualRegister symbolTable = bytecode.m_symbolTable;
    VirtualRegister initialValue = bytecode.m_initialValue;

    ASSERT(initialValue.isConstant());
    ASSERT(m_profiledCodeBlock->isConstantOwnedByUnlinkedCodeBlock(initialValue));
    JSValue value = m_unlinkedCodeBlock->getConstant(initialValue);

    emitGetVirtualRegisters({ { scope, argumentGPR1 }, { symbolTable, argumentGPR2 } });
    loadGlobalObject(argumentGPR0);
    callOperationNoExceptionCheck(value == jsUndefined() ? operationCreateLexicalEnvironmentUndefined : operationCreateLexicalEnvironmentTDZ, dst, argumentGPR0, argumentGPR1, argumentGPR2);
}

void JIT::emit_op_save_generator_locals(const JSInstruction* currentInstruction)
{
    auto bytecode = currentInstruction->as<OpSaveGeneratorLocals>();
    constexpr GPRReg frameGPR = regT2;
    constexpr GPRReg valueGPR = regT0;
    static_assert(noOverlap(frameGPR, valueGPR));
    CodeType codeType = m_unlinkedCodeBlock->codeType();

    emitGetVirtualRegister(bytecode.m_frame, frameGPR);
    if (codeType != ModuleCode && bytecode.m_numberOfSlots)
        jitAssertGeneratorFrameSlotInBounds(frameGPR, bytecode.m_firstSlot + bytecode.m_numberOfSlots - 1);
    forEachLiveGeneratorLocal(m_unlinkedCodeBlock, bytecode, [&](VirtualRegister local, unsigned slot) {
        emitGetVirtualRegister(local, valueGPR);
        storeValue(valueGPR, Address(frameGPR, offsetOfGeneratorFrameSlot(codeType, slot)));
    });
    forEachClearedGeneratorSlot(m_unlinkedCodeBlock, bytecode, [&](unsigned slot) {
        storeTrustedValue(jsUndefined(), Address(frameGPR, offsetOfGeneratorFrameSlot(codeType, slot)));
    });
    emitWriteBarrier(frameGPR);
}

void JIT::emit_op_restore_generator_locals(const JSInstruction* currentInstruction)
{
    auto bytecode = currentInstruction->as<OpRestoreGeneratorLocals>();
    constexpr GPRReg frameGPR = regT2;
    constexpr GPRReg valueGPR = regT0;
    static_assert(noOverlap(frameGPR, valueGPR));
    CodeType codeType = m_unlinkedCodeBlock->codeType();

    emitGetVirtualRegister(bytecode.m_frame, frameGPR);
    unsigned liveLocals = m_unlinkedCodeBlock->bitVector(bytecode.m_liveLocals).bitCount();
    if (codeType != ModuleCode && liveLocals)
        jitAssertGeneratorFrameSlotInBounds(frameGPR, bytecode.m_firstSlot + liveLocals - 1);
    unsigned valueProfile = bytecode.m_valueProfile;
    forEachLiveGeneratorLocal(m_unlinkedCodeBlock, bytecode, [&](VirtualRegister local, unsigned slot) {
        loadValue(Address(frameGPR, offsetOfGeneratorFrameSlot(codeType, slot)), valueGPR);
        emitPutVirtualRegister(local, valueGPR);
        emitValueProfilingSite(valueProfile++, valueGPR);
    });
}

void JIT::emit_op_create_direct_arguments(const JSInstruction* currentInstruction)
{
    auto bytecode = currentInstruction->as<OpCreateDirectArguments>();
    VirtualRegister dst = bytecode.m_dst;

    loadGlobalObject(argumentGPR0);
    callOperationNoExceptionCheck(operationCreateDirectArgumentsBaseline, dst, argumentGPR0);
}

void JIT::emit_op_create_scoped_arguments(const JSInstruction* currentInstruction)
{
    auto bytecode = currentInstruction->as<OpCreateScopedArguments>();
    VirtualRegister dst = bytecode.m_dst;
    VirtualRegister scope = bytecode.m_scope;

    loadGlobalObject(argumentGPR0);
    emitGetVirtualRegister(scope, argumentGPR1);
    callOperationNoExceptionCheck(operationCreateScopedArgumentsBaseline, dst, argumentGPR0, argumentGPR1);
}

void JIT::emit_op_create_cloned_arguments(const JSInstruction* currentInstruction)
{
    auto bytecode = currentInstruction->as<OpCreateClonedArguments>();
    VirtualRegister dst = bytecode.m_dst;

    loadGlobalObject(argumentGPR0);
    callOperation(operationCreateClonedArgumentsBaseline, dst, argumentGPR0);
}

void JIT::emit_op_profile_type(const JSInstruction* currentInstruction)
{
    m_isShareable = false;

    auto bytecode = currentInstruction->as<OpProfileType>();
    auto& metadata = bytecode.metadata(m_profiledCodeBlock);
    TypeLocation* cachedTypeLocation = metadata.m_typeLocation;
    VirtualRegister valueToProfile = bytecode.m_targetVirtualRegister;

    emitGetVirtualRegister(valueToProfile, regT0);

    JumpList jumpToEnd;

    jumpToEnd.append(branchIfEmpty(regT0));

    // Compile in a predictive type check, if possible, to see if we can skip writing to the log.
    // These typechecks are inlined to match those of the 64-bit JSValue type checks.
    if (cachedTypeLocation->m_lastSeenType == TypeUndefined)
        jumpToEnd.append(branchIfUndefined(regT0));
    else if (cachedTypeLocation->m_lastSeenType == TypeNull)
        jumpToEnd.append(branchIfNull(regT0));
    else if (cachedTypeLocation->m_lastSeenType == TypeBoolean)
        jumpToEnd.append(branchIfBoolean(regT0, regT2));
    else if (cachedTypeLocation->m_lastSeenType == TypeAnyInt)
        jumpToEnd.append(branchIfInt32(regT0));
    else if (cachedTypeLocation->m_lastSeenType == TypeNumber)
        jumpToEnd.append(branchIfNumber(regT0));
    else if (cachedTypeLocation->m_lastSeenType == TypeString) {
        Jump isNotCell = branchIfNotCell(regT0);
        jumpToEnd.append(branchIfString(regT0));
        isNotCell.link(this);
    }

    // Load the type profiling log into T2.
    TypeProfilerLog* cachedTypeProfilerLog = m_vm->typeProfilerLog();
    move(TrustedImmPtr(cachedTypeProfilerLog), regT2);
    // Load the next log entry into T3.
    loadPtr(Address(regT2, TypeProfilerLog::currentLogEntryOffset()), regT3);

    // Store the JSValue onto the log entry.
    storeValue(regT0, Address(regT3, TypeProfilerLog::LogEntry::valueOffset()));

    // Store the structureID of the cell if regT0 is a cell, otherwise, store 0 on the log entry.
    Jump notCell = branchIfNotCell(regT0);
    load32(Address(regT0, JSCell::structureIDOffset()), regT0);
    store32(regT0, Address(regT3, TypeProfilerLog::LogEntry::structureIDOffset()));
    Jump skipIsCell = jump();
    notCell.link(this);
    store32(TrustedImm32(0), Address(regT3, TypeProfilerLog::LogEntry::structureIDOffset()));
    skipIsCell.link(this);

    // Store the typeLocation on the log entry.
    move(TrustedImmPtr(cachedTypeLocation), regT0);
    storePtr(regT0, Address(regT3, TypeProfilerLog::LogEntry::locationOffset()));

    // Increment the current log entry.
    addPtr(TrustedImm32(sizeof(TypeProfilerLog::LogEntry)), regT3);
    storePtr(regT3, Address(regT2, TypeProfilerLog::currentLogEntryOffset()));
    Jump skipClearLog = branchPtr(NotEqual, regT3, TrustedImmPtr(cachedTypeProfilerLog->logEndPtr()));
    // Clear the log if we're at the end of the log.
    callOperationNoExceptionCheck(operationProcessTypeProfilerLog, TrustedImmPtr(&vm()));
    skipClearLog.link(this);

    jumpToEnd.link(this);
}

void JIT::emit_op_log_shadow_chicken_prologue(const JSInstruction* currentInstruction)
{
    RELEASE_ASSERT(vm().shadowChicken());
    updateTopCallFrame();
    static_assert(noOverlap(regT0, nonArgGPR0, regT2), "we will have problems if this is true.");
    auto bytecode = currentInstruction->as<OpLogShadowChickenPrologue>();
    GPRReg shadowPacketReg = regT0;
    GPRReg scratch1Reg = nonArgGPR0; // This must be a non-argument register.
    GPRReg scratch2Reg = regT2;
    ensureShadowChickenPacket(vm(), shadowPacketReg, scratch1Reg, scratch2Reg);
    emitGetVirtualRegister(bytecode.m_scope, regT3);
    logShadowChickenProloguePacket(shadowPacketReg, scratch1Reg, regT3);
}

void JIT::emit_op_log_shadow_chicken_tail(const JSInstruction* currentInstruction)
{
    RELEASE_ASSERT(vm().shadowChicken());
    updateTopCallFrame();
    static_assert(noOverlap(regT0, nonArgGPR0, regT2), "we will have problems if this is true.");
    static_assert(noOverlap(regT0, regT1, regT2, regT4), "we will have problems if this is true.");
    auto bytecode = currentInstruction->as<OpLogShadowChickenTail>();
    GPRReg shadowPacketReg = regT0;
    {
        GPRReg scratch1Reg = nonArgGPR0; // This must be a non-argument register.
        GPRReg scratch2Reg = regT2;
        ensureShadowChickenPacket(vm(), shadowPacketReg, scratch1Reg, scratch2Reg);
    }
    emitGetVirtualRegister(bytecode.m_thisValue, regT2);
    emitGetVirtualRegister(bytecode.m_scope, regT4);
    loadPtr(addressFor(CallFrameSlot::codeBlock), regT1);
    logShadowChickenTailPacket(shadowPacketReg, regT2, regT4, regT1, CallSiteIndex(m_bytecodeIndex));
}

void JIT::emit_op_profile_control_flow(const JSInstruction* currentInstruction)
{
    m_isShareable = false;

    auto bytecode = currentInstruction->as<OpProfileControlFlow>();
    auto& metadata = bytecode.metadata(m_profiledCodeBlock);
    BasicBlockLocation* basicBlockLocation = metadata.m_basicBlockLocation;
    basicBlockLocation->emitExecuteCode(*this);
}

void JIT::emit_op_argument_count(const JSInstruction* currentInstruction)
{
    auto bytecode = currentInstruction->as<OpArgumentCount>();
    VirtualRegister dst = bytecode.m_dst;
    load32(lowWordFor(CallFrameSlot::argumentCountIncludingThis), regT0);
    sub32(TrustedImm32(1), regT0);
    boxInt32(regT0, regT0);
    emitPutVirtualRegister(dst, regT0);
}

void JIT::emit_op_get_argument(const JSInstruction* currentInstruction)
{
    auto bytecode = currentInstruction->as<OpGetArgument>();
    VirtualRegister dst = bytecode.m_dst;
    int index = bytecode.m_index;

    load32(lowWordFor(CallFrameSlot::argumentCountIncludingThis), regT2);
    Jump argumentOutOfBounds = branch32(LessThanOrEqual, regT2, TrustedImm32(index));
    loadValue(addressFor(VirtualRegister(CallFrameSlot::thisArgument + index)), regT0);
    Jump done = jump();

    argumentOutOfBounds.link(this);
    moveValue(jsUndefined(), regT0);

    done.link(this);
    emitValueProfilingSite(bytecode, regT0);
    emitPutVirtualRegister(dst, regT0);
}

void JIT::emit_op_get_prototype_of(const JSInstruction* currentInstruction)
{
    auto bytecode = currentInstruction->as<OpGetPrototypeOf>();

    emitGetVirtualRegister(bytecode.m_value, regT0);

    JumpList slowCases;
    slowCases.append(branchIfNotCell(regT0));
    slowCases.append(branchIfNotObject(regT0));

    emitLoadPrototype(regT0, regT2, slowCases);
    addSlowCase(slowCases);

    emitValueProfilingSite(bytecode, regT2);
    emitPutVirtualRegister(bytecode.m_dst, regT2);
}

} // namespace JSC

#endif // ENABLE(JIT)
