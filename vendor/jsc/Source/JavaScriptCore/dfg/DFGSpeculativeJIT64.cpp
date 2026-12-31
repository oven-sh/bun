/*
 * Copyright (C) 2011-2024 Apple Inc. All rights reserved.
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
#include "DFGSpeculativeJIT.h"

WTF_ALLOW_UNSAFE_BUFFER_USAGE_BEGIN

#if ENABLE(DFG_JIT)

#include "AtomicsObject.h"
#include "BaselineJITRegisters.h"
#include "CallFrameShuffler.h"
#include "ClonedArguments.h"
#include "DFGAbstractInterpreterInlines.h"
#include "DFGDoesGC.h"
#include "DFGOperations.h"
#include "DFGSlowPathGenerator.h"
#include "DateInstance.h"
#include "HasOwnPropertyCache.h"
#include "IteratorOperations.h"
#include "JSArray.h"
#include "JSMap.h"
#include "JSMapIterator.h"
#include "JSPromise.h"
#include "JSSet.h"
#include "JSSetIterator.h"
#include "JSStringIterator.h"
#include "MegamorphicCache.h"
#include "SetupVarargsFrame.h"
#include "SpillRegistersMode.h"
#include "StructureArrayStorageInlines.h"
#include "StructureChain.h"
#include "SuperSampler.h"
#include "YarrJITRegisters.h"

namespace JSC::DFG {

void SpeculativeJIT::boxInt52(GPRReg sourceGPR, GPRReg targetGPR, DataFormat format)
{
    GPRReg tempGPR;
    if (sourceGPR == targetGPR)
        tempGPR = allocate();
    else
        tempGPR = targetGPR;
    
    FPRReg fpr = fprAllocate();

    if (format == DataFormatInt52)
        rshift64(TrustedImm32(JSValue::int52ShiftAmount), sourceGPR);
    else
        ASSERT(format == DataFormatStrictInt52);
    
    boxInt52(sourceGPR, targetGPR, tempGPR, fpr);
    
    if (format == DataFormatInt52 && sourceGPR != targetGPR)
        lshift64(TrustedImm32(JSValue::int52ShiftAmount), sourceGPR);
    
    if (tempGPR != targetGPR)
        unlock(tempGPR);
    
    unlock(fpr);
}

GPRReg SpeculativeJIT::fillJSValue(Edge edge)
{
    VirtualRegister virtualRegister = edge->virtualRegister();
    GenerationInfo& info = generationInfoFromVirtualRegister(virtualRegister);
    
    switch (info.registerFormat()) {
    case DataFormatNone: {
        GPRReg gpr = allocate();

        if (edge->hasConstant()) {
            JSValue jsValue = edge->asJSValue();
            moveTrustedValue(jsValue, gpr, HaveTagRegisters);
            info.fillJSValue(m_stream, gpr, DataFormatJS);
            m_gprs.retain(gpr, virtualRegister, SpillOrderConstant);
        } else {
            DataFormat spillFormat = info.spillFormat();
            m_gprs.retain(gpr, virtualRegister, SpillOrderSpilled);
            switch (spillFormat) {
            case DataFormatInt32: {
                load32(addressFor(virtualRegister), gpr);
                boxInt32(gpr, gpr);
                spillFormat = DataFormatJSInt32;
                break;
            }
                
            default:
                load64(addressFor(virtualRegister), gpr);
                DFG_ASSERT(m_graph, m_currentNode, spillFormat & DataFormatJS, spillFormat);
                break;
            }
            info.fillJSValue(m_stream, gpr, spillFormat);
        }
        return gpr;
    }

    case DataFormatInt32: {
        GPRReg gpr = info.gpr();
        // If the register has already been locked we need to take a copy.
        // If not, we'll zero extend in place, so mark on the info that this is now type DataFormatInt32, not DataFormatJSInt32.
        if (m_gprs.isLocked(gpr)) {
            GPRReg result = allocate();
            boxInt32(gpr, result);
            return result;
        }
        m_gprs.lock(gpr);
        boxInt32(gpr, gpr);
        info.fillJSValue(m_stream, gpr, DataFormatJSInt32);
        return gpr;
    }

    case DataFormatCell:
        // No retag required for a cell.
    case DataFormatJS:
    case DataFormatJSInt32:
    case DataFormatJSDouble:
    case DataFormatJSCell:
    case DataFormatJSBoolean: {
        GPRReg gpr = info.gpr();
        m_gprs.lock(gpr);
        return gpr;
    }
        
    case DataFormatStorage:
    case DataFormatDouble:
    case DataFormatInt52:
        // this type currently never occurs
        DFG_CRASH(m_graph, m_currentNode, "Bad data format"_s);
        
    default:
        DFG_CRASH(m_graph, m_currentNode, "Corrupt data format"_s);
        return InvalidGPRReg;
    }
}

void SpeculativeJIT::cachedGetById(Node* node, CodeOrigin codeOrigin, GPRReg baseGPR, GPRReg resultGPR, CacheableIdentifier identifier, bool needsBaseCellCheck, AccessType type, CacheType cacheType)
{
    CallSiteIndex callSite = recordCallSiteAndGenerateExceptionHandlingOSRExitIfNeeded(codeOrigin, m_stream.size());
    RegisterSet usedRegisters = this->usedRegisters();

    auto [ propertyCache, propertyCacheConstant ] = addPropertyInlineCache();
    shuffleRegisters<GPRReg, 1>(
        {
            baseGPR,
        },
        {
            BaselineJITRegisters::GetById::baseGPR,
        });
    JITGetByIdGenerator gen(
        codeBlock(), propertyCache, JITType::DFGJIT, codeOrigin, callSite, usedRegisters, identifier,
        BaselineJITRegisters::GetById::baseGPR, resultGPR, BaselineJITRegisters::GetById::propertyCacheGPR, type, cacheType);
    if (node->hasGetByIdData() && node->getByIdData().m_throwsIfAbsent) {
        WTF::visit([&](auto* propertyCache) {
            propertyCache->throwsIfAbsent = true;
        }, propertyCache);
    }
    JumpList slowCases;
    if (needsBaseCellCheck)
        slowCases.append(branchIfNotCell(BaselineJITRegisters::GetById::baseGPR));

    loadPropertyInlineCache(propertyCacheConstant, BaselineJITRegisters::GetById::propertyCacheGPR);
    gen.generateDataICFastPath(*this);
    auto slowPath = slowPathICCall(
        slowCases, this, propertyCacheConstant, BaselineJITRegisters::GetById::propertyCacheGPR, Address(BaselineJITRegisters::GetById::propertyCacheGPR, HandlerPropertyInlineCache::offsetOfSlowOperation()), appropriateGetByIdOptimizeFunction(type),
        DontSpill, ExceptionCheckRequirement::CheckNeeded,
        resultGPR, BaselineJITRegisters::GetById::baseGPR, BaselineJITRegisters::GetById::propertyCacheGPR);

    addGetById(gen, slowPath.get());
    addSlowPathGenerator(WTF::move(slowPath));
    addSlowPathGeneratorLambda([=, this]() mutable {
        gen.generateDataICSlowPath(*this);
    });
}

void SpeculativeJIT::cachedGetByIdWithThis(Node* node, CodeOrigin codeOrigin, GPRReg baseGPR, GPRReg thisGPR, GPRReg resultGPR, CacheableIdentifier identifier, bool needsBaseAndThisCellCheck)
{
    UNUSED_PARAM(node);
    CallSiteIndex callSite = recordCallSiteAndGenerateExceptionHandlingOSRExitIfNeeded(codeOrigin, m_stream.size());
    RegisterSet usedRegisters = this->usedRegisters();

    auto [ propertyCache, propertyCacheConstant ] = addPropertyInlineCache();
    shuffleRegisters<GPRReg, 2>(
        {
            baseGPR,
            thisGPR,
        },
        {
            BaselineJITRegisters::GetByIdWithThis::baseGPR,
            BaselineJITRegisters::GetByIdWithThis::thisGPR,
        });
    JITGetByIdWithThisGenerator gen(
        codeBlock(), propertyCache, JITType::DFGJIT, codeOrigin, callSite, usedRegisters, identifier,
        resultGPR, BaselineJITRegisters::GetByIdWithThis::baseGPR, BaselineJITRegisters::GetByIdWithThis::thisGPR, BaselineJITRegisters::GetByIdWithThis::propertyCacheGPR);
    JumpList slowCases;
    if (needsBaseAndThisCellCheck) {
        slowCases.append(branchIfNotCell(BaselineJITRegisters::GetByIdWithThis::baseGPR));
        slowCases.append(branchIfNotCell(BaselineJITRegisters::GetByIdWithThis::thisGPR));
    }

    loadPropertyInlineCache(propertyCacheConstant, BaselineJITRegisters::GetByIdWithThis::propertyCacheGPR);
    gen.generateDataICFastPath(*this);
    auto slowPath = slowPathICCall(
        slowCases, this, propertyCacheConstant, BaselineJITRegisters::GetByIdWithThis::propertyCacheGPR, Address(BaselineJITRegisters::GetByIdWithThis::propertyCacheGPR, HandlerPropertyInlineCache::offsetOfSlowOperation()), operationGetByIdWithThisOptimize,
        DontSpill, ExceptionCheckRequirement::CheckNeeded,
        resultGPR, BaselineJITRegisters::GetByIdWithThis::baseGPR, BaselineJITRegisters::GetByIdWithThis::thisGPR, BaselineJITRegisters::GetByIdWithThis::propertyCacheGPR);

    addGetByIdWithThis(gen, slowPath.get());
    addSlowPathGenerator(WTF::move(slowPath));
    addSlowPathGeneratorLambda([=, this]() mutable {
        gen.generateDataICSlowPath(*this);
    });
}

void SpeculativeJIT::nonSpeculativeNonPeepholeCompareNullOrUndefined(Edge operand)
{
    JSValueOperand arg(this, operand, ManualOperandSpeculation);
    GPRReg argGPR = arg.gpr();
    
    GPRTemporary result(this);
    GPRReg resultGPR = result.gpr();

    move(TrustedImm32(0), resultGPR);

    JumpList done;
    if (masqueradesAsUndefinedWatchpointSetIsStillValid()) {
        if (!isKnownNotCell(operand.node()))
            done.append(branchIfCell(argGPR));
    } else {
        GPRTemporary localGlobalObject(this);
        GPRTemporary remoteGlobalObject(this);

        Jump notCell;
        if (!isKnownCell(operand.node()))
            notCell = branchIfNotCell(argGPR);
        
        Jump isNotMasqueradesAsUndefined = branchTest8(
            Zero,
            Address(argGPR, JSCell::typeInfoFlagsOffset()),
            TrustedImm32(MasqueradesAsUndefined));
        done.append(isNotMasqueradesAsUndefined);

        GPRReg localGlobalObjectGPR = localGlobalObject.gpr();
        GPRReg remoteGlobalObjectGPR = remoteGlobalObject.gpr();
        loadLinkableConstant(LinkableConstant::globalObject(*this, m_currentNode), localGlobalObjectGPR);
        emitLoadStructure(argGPR, resultGPR);
        loadPtr(Address(resultGPR, Structure::realmOffset()), remoteGlobalObjectGPR);
        comparePtr(Equal, localGlobalObjectGPR, remoteGlobalObjectGPR, resultGPR);
        done.append(jump());
        if (!isKnownCell(operand.node()))
            notCell.link(this);
    }
 
    if (!isKnownNotOther(operand.node())) {
        and64(TrustedImm32(~JSValue::UndefinedTag), argGPR, resultGPR);
        compare64(Equal, resultGPR, TrustedImm32(JSValue::ValueNull), resultGPR);
    }

    done.link(this);
 
    or32(TrustedImm32(JSValue::ValueFalse), resultGPR);
    jsValueResult(resultGPR, m_currentNode, DataFormatJSBoolean);
}

void SpeculativeJIT::nonSpeculativePeepholeBranchNullOrUndefined(Edge operand, Node* branchNode)
{
    BasicBlock* taken = branchNode->branchData()->taken.block;
    BasicBlock* notTaken = branchNode->branchData()->notTaken.block;

    JSValueOperand arg(this, operand, ManualOperandSpeculation);
    GPRReg argGPR = arg.gpr();
    
    GPRTemporary result(this, Reuse, arg);
    GPRReg resultGPR = result.gpr();

    // First, handle the case where "operand" is a cell.
    if (masqueradesAsUndefinedWatchpointSetIsStillValid()) {
        if (!isKnownNotCell(operand.node())) {
            Jump isCell = branchIfCell(argGPR);
            addBranch(isCell, notTaken);
        }
    } else {
        GPRTemporary localGlobalObject(this);
        GPRTemporary remoteGlobalObject(this);

        GPRReg localGlobalObjectGPR = localGlobalObject.gpr();
        GPRReg remoteGlobalObjectGPR = remoteGlobalObject.gpr();

        Jump notCell;
        if (!isKnownCell(operand.node()))
            notCell = branchIfNotCell(argGPR);
        
        branchTest8(Zero,
            Address(argGPR, JSCell::typeInfoFlagsOffset()),
            TrustedImm32(MasqueradesAsUndefined), notTaken);

        loadLinkableConstant(LinkableConstant::globalObject(*this, m_currentNode), localGlobalObjectGPR);
        emitLoadStructure(argGPR, resultGPR);
        loadPtr(Address(resultGPR, Structure::realmOffset()), remoteGlobalObjectGPR);
        branchPtr(Equal, localGlobalObjectGPR, remoteGlobalObjectGPR, taken);

        if (!isKnownCell(operand.node())) {
            jump(notTaken, ForceJump);
            notCell.link(this);
        }
    }

    if (isKnownNotOther(operand.node()))
        jump(notTaken);
    else {
        RelationalCondition condition = Equal;
        if (taken == nextBlock()) {
            condition = NotEqual;
            std::swap(taken, notTaken);
        }
        and64(TrustedImm32(~JSValue::UndefinedTag), argGPR, resultGPR);
        branch64(condition, resultGPR, TrustedImm64(JSValue::ValueNull), taken);
        jump(notTaken);
    }
}

void SpeculativeJIT::compileNeitherDoubleNorHeapBigIntToNotDoubleStrictEquality(Node* node, Edge leftNeitherDoubleNorHeapBigIntChild, Edge rightNotDoubleChild)
{
    ASSERT(leftNeitherDoubleNorHeapBigIntChild.useKind() == NeitherDoubleNorHeapBigIntUse);
    ASSERT(rightNotDoubleChild.useKind() == NotDoubleUse);

    JSValueOperand left(this, leftNeitherDoubleNorHeapBigIntChild, ManualOperandSpeculation);
    JSValueOperand right(this, rightNotDoubleChild, ManualOperandSpeculation);

    GPRTemporary temp(this);
    GPRTemporary leftTemp(this);
    GPRTemporary rightTemp(this);
    GPRTemporary leftTemp2(this, Reuse, left);
    GPRTemporary rightTemp2(this, Reuse, right);
    GPRReg leftGPR = left.gpr();
    GPRReg rightGPR = right.gpr();

    GPRReg tempGPR = temp.gpr();
    GPRReg leftTempGPR = leftTemp.gpr();
    GPRReg rightTempGPR = rightTemp.gpr();
    GPRReg leftTemp2GPR = leftTemp2.gpr();
    GPRReg rightTemp2GPR = rightTemp2.gpr();

    // We try to avoid repeated and redundant checks here, which leads to the following pseudo-code:
    /*
     if (left == right) {
       speculateNeitherDoubleNorHeapBigInt(left);
       return true;
     }
     speculateNotDouble(right);
     speculateNotDouble(left);
     if (left is not Cell)
       return false;
     Check that left is not HeapBigInt;
     if (left is not String)
       return false;
     if (right is not Cell)
       return false;
     if (right is not String)
       return false;
     return stringEquality(left, right)
     }
     */
    // Mercifully we can often eliminate much of this soup of conditionals with the help of the abstract interpreter.

    JumpList trueCase;
    JumpList falseCase;

    Jump notEqual = branch64(NotEqual, leftGPR, rightGPR);
    // We cannot use speculateNeitherDoubleNorHeapBigInt here, because it updates the interpreter state, and we can skip over it.
    // So we would always skip the speculateNotDouble that follows.
    if (needsTypeCheck(leftNeitherDoubleNorHeapBigIntChild, ~SpecFullDouble)) {
        if (needsTypeCheck(leftNeitherDoubleNorHeapBigIntChild, ~SpecInt32Only))
            trueCase.append(branchIfInt32(leftGPR));
        speculationCheck(BadType, JSValueSource(leftGPR), leftNeitherDoubleNorHeapBigIntChild.node(), branchIfNumber(leftGPR));
    }
    if (needsTypeCheck(leftNeitherDoubleNorHeapBigIntChild, ~SpecHeapBigInt)) {
        if (needsTypeCheck(leftNeitherDoubleNorHeapBigIntChild, SpecCell))
            trueCase.append(branchIfNotCell(leftGPR));
        speculationCheck(BadType, JSValueSource(leftGPR), leftNeitherDoubleNorHeapBigIntChild.node(), branchIfHeapBigInt(leftGPR));
    }
    trueCase.append(jump());
    notEqual.link(this);

    speculateNotDouble(rightNotDoubleChild, rightGPR);
    speculateNotDouble(leftNeitherDoubleNorHeapBigIntChild, leftGPR);

    if (needsTypeCheck(leftNeitherDoubleNorHeapBigIntChild, SpecCellCheck))
        falseCase.append(branchIfNotCell(leftGPR));

    DFG_TYPE_CHECK(JSValueSource(leftGPR), leftNeitherDoubleNorHeapBigIntChild, ~SpecHeapBigInt, branchIfHeapBigInt(leftGPR));

    if (needsTypeCheck(leftNeitherDoubleNorHeapBigIntChild, SpecString))
        falseCase.append(branchIfNotString(leftGPR));

    if (needsTypeCheck(rightNotDoubleChild, SpecCellCheck))
        falseCase.append(branchIfNotCell(rightGPR));

    if (needsTypeCheck(rightNotDoubleChild, SpecString))
        falseCase.append(branchIfNotString(rightGPR));

    compileStringEquality(node, leftGPR, rightGPR, tempGPR, leftTempGPR, rightTempGPR, leftTemp2GPR, rightTemp2GPR, trueCase, falseCase, Edge(), Edge());
}

void SpeculativeJIT::nonSpeculativePeepholeStrictEq(Node* node, Node* branchNode, bool invert)
{
    BasicBlock* taken = branchNode->branchData()->taken.block;
    BasicBlock* notTaken = branchNode->branchData()->notTaken.block;

    // The branch instruction will branch to the taken block.
    // If taken is next, switch taken with notTaken & invert the branch condition so we can fall through.
    if (taken == nextBlock()) {
        invert = !invert;
        BasicBlock* tmp = taken;
        taken = notTaken;
        notTaken = tmp;
    }
    
    ASSERT(node->isBinaryUseKind(UntypedUse));
    JSValueOperand arg1(this, node->child1(), ManualOperandSpeculation);
    JSValueOperand arg2(this, node->child2(), ManualOperandSpeculation);
    speculate(node, node->child1());
    speculate(node, node->child2());
    GPRReg arg1GPR = arg1.gpr();
    GPRReg arg2GPR = arg2.gpr();
    
    GPRTemporary result(this);
    GPRReg resultGPR = result.gpr();
    
    arg1.use();
    arg2.use();
    
    if (isKnownCell(node->child1().node()) && isKnownCell(node->child2().node())) {
        // see if we get lucky: if the arguments are cells and they reference the same
        // cell, then they must be strictly equal.
        branch64(Equal, arg1GPR, arg2GPR, invert ? notTaken : taken);
        
        callOperationWithSilentSpill(operationCompareStrictEqCell, resultGPR, LinkableConstant::globalObject(*this, node), arg1GPR, arg2GPR);
        
        branchTest32(invert ? Zero : NonZero, resultGPR, taken);
    } else {
        /* At a high level we do (assuming 'invert' to be false):
         If (left is Double || right is Double)
            goto slowPath;
         if (left == right)
            goto taken;
         if (left is Cell || right is Cell)
            goto slowPath;
         goto notTaken;
         */

        JumpList slowPathCases;

        // This fragment implements (left is Double || right is Double), with a single branch instead of the 4 that would be naively required if we used branchIfInt32/branchIfNumber
        // The trick is that if a JSValue is an Int32, then adding 1<<49 to it will make it overflow, leaving all high bits at 0
        // If it is not a number at all, then 1<<49 will be its only high bit set
        // Leaving only doubles above or equal 1<<50.
        GPRTemporary scratch(this);
        move(arg1GPR, resultGPR);
        move(arg2GPR, scratch.gpr());
        add64(TrustedImm64(JSValue::LowestOfHighBits), resultGPR);
        add64(TrustedImm64(JSValue::LowestOfHighBits), scratch.gpr());
        or64(scratch.gpr(), resultGPR, resultGPR);
        constexpr uint64_t nextLowestOfHighBits = JSValue::LowestOfHighBits << 1;
        slowPathCases.append(branch64(AboveOrEqual, resultGPR, TrustedImm64(nextLowestOfHighBits)));

        branch64(Equal, arg1GPR, arg2GPR, invert ? notTaken : taken);
        
        // Only cell pairs need the slow path (HeapBigInt === HeapBigInt and String === String), and
        // (left is Cell && right is Cell) is the same as ((left | right) is Cell).
        or64(arg1GPR, arg2GPR, resultGPR);
        slowPathCases.append(branchIfCell(resultGPR));

        jump(invert ? taken : notTaken, ForceJump);

        addSlowPathGenerator(slowPathCall(slowPathCases, this, operationCompareStrictEq, resultGPR, LinkableConstant::globalObject(*this, node), arg1GPR, arg2GPR));
        branchTest32(invert ? Zero : NonZero, resultGPR, taken);
    }

    jump(notTaken);
}

void SpeculativeJIT::genericJSValueNonPeepholeStrictEq(Node* node, bool invert)
{
    // FIXME: some of this code should be shareable with nonSpeculativePeepholeStrictEq
    JSValueOperand arg1(this, node->child1(), ManualOperandSpeculation);
    JSValueOperand arg2(this, node->child2(), ManualOperandSpeculation);
    speculate(node, node->child1());
    speculate(node, node->child2());
    GPRReg arg1GPR = arg1.gpr();
    GPRReg arg2GPR = arg2.gpr();
    
    GPRTemporary result(this);
    GPRReg resultGPR = result.gpr();
    
    arg1.use();
    arg2.use();
    
    if (isKnownCell(node->child1().node()) && isKnownCell(node->child2().node())) {
        // see if we get lucky: if the arguments are cells and they reference the same
        // cell, then they must be strictly equal.
        // FIXME: this should flush registers instead of silent spill/fill.
        Jump notEqualCase = branch64(NotEqual, arg1GPR, arg2GPR);
        
        move(TrustedImm64(!invert), resultGPR);
        
        Jump done = jump();

        notEqualCase.link(this);
        
        callOperationWithSilentSpill(operationCompareStrictEqCell, resultGPR, LinkableConstant::globalObject(*this, node), arg1GPR, arg2GPR);
        
        done.link(this);
        unblessedBooleanResult(resultGPR, m_currentNode, UseChildrenCalledExplicitly);
        return;
    }
    /* At a high level we do (assuming 'invert' to be false):
    If (left is Double || right is Double)
        goto slowPath;
    result = (left == right);
    if (result)
        goto done;
    if (left is Cell || right is Cell)
        goto slowPath;
    done:
    return result;
    */

    JumpList slowPathCases;

    // This fragment implements (left is Double || right is Double), with a single branch instead of the 4 that would be naively required if we used branchIfInt32/branchIfNumber
    // The trick is that if a JSValue is an Int32, then adding 1<<49 to it will make it overflow, leaving all high bits at 0
    // If it is not a number at all, then 1<<49 will be its only high bit set
    // Leaving only doubles above or equal 1<<50.
    GPRTemporary scratch(this);
    move(arg1GPR, resultGPR);
    move(arg2GPR, scratch.gpr());
    add64(TrustedImm64(JSValue::LowestOfHighBits), resultGPR);
    add64(TrustedImm64(JSValue::LowestOfHighBits), scratch.gpr());
    or64(scratch.gpr(), resultGPR, resultGPR);
    constexpr uint64_t nextLowestOfHighBits = JSValue::LowestOfHighBits << 1;
    slowPathCases.append(branch64(AboveOrEqual, resultGPR, TrustedImm64(nextLowestOfHighBits)));

    compare64(Equal, arg1GPR, arg2GPR, resultGPR);
    Jump done = branchTest64(NonZero, resultGPR);

    // Only cell pairs need the slow path (HeapBigInt === HeapBigInt and String === String), and
    // (left is Cell && right is Cell) is the same as ((left | right) is Cell).
    or64(arg1GPR, arg2GPR, resultGPR);
    slowPathCases.append(branchIfCell(resultGPR));

    move(TrustedImm64(0), resultGPR);

    addSlowPathGenerator(slowPathCall(slowPathCases, this, operationCompareStrictEq, resultGPR, LinkableConstant::globalObject(*this, node), arg1GPR, arg2GPR));

    done.link(this);

    xor64(TrustedImm64(invert), resultGPR);

    unblessedBooleanResult(resultGPR, m_currentNode, UseChildrenCalledExplicitly);
}

void SpeculativeJIT::emitCall(Node* node)
{
    CallLinkInfo::CallType callType;
    bool isVarargs = false;
    bool isForwardVarargs = false;
    bool isSpreadVarargs = false;
    bool isTail = false;
    bool isEmulatedTail = false;
    bool isDirect = false;
    bool isConstruct = false;
    switch (node->op()) {
    case DFG::Call:
        callType = CallLinkInfo::Call;
        break;
    case CallDirectEval:
        callType = CallLinkInfo::Call;
        break;
    case TailCall:
        callType = CallLinkInfo::TailCall;
        isTail = true;
        break;
    case TailCallInlinedCaller:
        callType = CallLinkInfo::Call;
        isEmulatedTail = true;
        break;
    case Construct:
        callType = CallLinkInfo::Construct;
        isConstruct = true;
        break;
    case CallVarargs:
        callType = CallLinkInfo::CallVarargs;
        isVarargs = true;
        break;
    case CallVarargsWithSpread:
        callType = CallLinkInfo::CallVarargs;
        isVarargs = true;
        isSpreadVarargs = true;
        break;
    case TailCallVarargs:
        callType = CallLinkInfo::TailCallVarargs;
        isVarargs = true;
        isTail = true;
        break;
    case TailCallVarargsInlinedCaller:
        callType = CallLinkInfo::CallVarargs;
        isVarargs = true;
        isEmulatedTail = true;
        break;
    case ConstructVarargs:
        callType = CallLinkInfo::ConstructVarargs;
        isVarargs = true;
        isConstruct = true;
        break;
    case CallForwardVarargs:
        callType = CallLinkInfo::CallVarargs;
        isForwardVarargs = true;
        break;
    case ConstructForwardVarargs:
        callType = CallLinkInfo::ConstructVarargs;
        isForwardVarargs = true;
        isConstruct = true;
        break;
    case TailCallForwardVarargs:
        callType = CallLinkInfo::TailCallVarargs;
        isTail = true;
        isForwardVarargs = true;
        break;
    case TailCallForwardVarargsInlinedCaller:
        callType = CallLinkInfo::CallVarargs;
        isEmulatedTail = true;
        isForwardVarargs = true;
        break;
    case DirectCall:
        callType = CallLinkInfo::DirectCall;
        isDirect = true;
        break;
    case DirectConstruct:
        callType = CallLinkInfo::DirectConstruct;
        isDirect = true;
        isConstruct = true;
        break;
    case DirectTailCall:
        callType = CallLinkInfo::DirectTailCall;
        isTail = true;
        isDirect = true;
        break;
    case DirectTailCallInlinedCaller:
        callType = CallLinkInfo::DirectCall;
        isEmulatedTail = true;
        isDirect = true;
        break;
    default:
        DFG_CRASH(m_graph, node, "bad node type"_s);
        break;
    }
    UNUSED_VARIABLE(isConstruct);

    GPRReg calleeGPR = InvalidGPRReg;
    GPRReg callLinkInfoGPR = InvalidGPRReg;
    GPRReg callTargetGPR = InvalidGPRReg;
    CallFrameShuffleData shuffleData;
    
    ExecutableBase* executable = nullptr;
    FunctionExecutable* functionExecutable = nullptr;
    if (isDirect) {
        executable = node->castOperand<ExecutableBase*>();
        functionExecutable = dynamicDowncast<FunctionExecutable>(executable);
    }
    
    unsigned numPassedArgs = 0;
    unsigned numAllocatedArgs = 0;

    CompileTimeCallLinkInfo callLinkInfo;
    LinkableConstant callLinkInfoConstant;
    if (!isDirect)
        std::tie(callLinkInfo, callLinkInfoConstant) = addCallLinkInfo(m_currentNode->origin.semantic);

    // Gotta load the arguments somehow. Varargs is trickier.
    if (isVarargs || isForwardVarargs) {
        RELEASE_ASSERT(!isDirect);
        CallVarargsData* data = node->callVarargsData();

        int numUsedStackSlots = m_graph.m_nextMachineLocal;

        if (isForwardVarargs) {
            flushRegisters();
            if (node->child3())
                use(node->child3());
            
            GPRReg scratchGPR1;
            GPRReg scratchGPR2;
            GPRReg scratchGPR3;
            
            scratchGPR1 = selectScratchGPR();
            scratchGPR2 = selectScratchGPR(scratchGPR1);
            scratchGPR3 = selectScratchGPR(scratchGPR1, scratchGPR2);
            
            move(TrustedImm32(numUsedStackSlots), scratchGPR2);
            JumpList slowCase;
            InlineCallFrame* inlineCallFrame;
            if (node->child3())
                inlineCallFrame = node->child3()->origin.semantic.inlineCallFrame();
            else
                inlineCallFrame = node->origin.semantic.inlineCallFrame();
            // emitSetupVarargsFrameFastCase modifies the stack pointer if it succeeds.
            emitSetupVarargsFrameFastCase(vm(), *this, scratchGPR2, scratchGPR1, scratchGPR2, scratchGPR3, inlineCallFrame, data->firstVarArgOffset, slowCase);
            Jump done = jump();
            slowCase.link(this);
            callOperation(operationThrowStackOverflowForVarargs, LinkableConstant::globalObject(*this, node));
            abortWithReason(DFGVarargsThrowingPathDidNotThrow);
            done.link(this);
        } else if (isSpreadVarargs) {
            unsigned numElems = node->numChildren() - 2;
            BitVector* bitVector = node->bitVector();
            EncodedJSValue* buffer = fillSpreadArgumentsBuffer(node, 2, numElems);

            // emitCall consumes children explicitly (UseChildrenCalledExplicitly), so the spread
            // element edges filled above must be use()d here; otherwise they stay live to the end of
            // the block and trip the RELEASE_ASSERT(!info.alive()) consistency check.
            for (unsigned e = 0; e < numElems; ++e)
                use(m_graph.varArgChild(node, 2 + e));

            flushRegisters();

            // Fast path for the single-trailing-spread shape f(prefix..., ...c): build the frame inline
            // with no C calls. Bails to the buffer ops otherwise. The trailing spread is always a
            // materialized Spread here (arguments elimination is FTL-only), so its butterfly is
            // contiguous and its slots can be copied into the argument slots verbatim.
            bool singleTrailingSpread = numElems && bitVector->get(numElems - 1);
            for (unsigned e = 0; singleTrailingSpread && e + 1 < numElems; ++e) {
                if (bitVector->get(e))
                    singleTrailingSpread = false;
            }
            std::optional<Jump> spreadFastDone;
            if (singleTrailingSpread) {
                unsigned numPrefix = numElems - 1;
                GPRReg bufBaseGPR = selectScratchGPR();
                move(TrustedImmPtr(buffer), bufBaseGPR);
                GPRReg butterflyGPR = selectScratchGPR(bufBaseGPR);
                load64(Address(bufBaseGPR, numPrefix * sizeof(EncodedJSValue)), butterflyGPR);
                GPRReg numUsedGPR = selectScratchGPR(bufBaseGPR, butterflyGPR);
                move(TrustedImm32(numUsedStackSlots), numUsedGPR);
                GPRReg resultFrameGPR = selectScratchGPR(bufBaseGPR, butterflyGPR, numUsedGPR);
                GPRReg spreadScratch1 = selectScratchGPR(bufBaseGPR, butterflyGPR, numUsedGPR, resultFrameGPR);
                GPRReg spreadScratch2 = selectScratchGPR(bufBaseGPR, butterflyGPR, numUsedGPR, resultFrameGPR, spreadScratch1);
                JumpList slowSpread;
                emitInlineVarargsFrameForSpreadButterfly(vm(), *this, butterflyGPR, numUsedGPR, resultFrameGPR, spreadScratch1, spreadScratch2, slowSpread, numPrefix);
                for (unsigned p = 0; p < numPrefix; ++p) {
                    load64(Address(bufBaseGPR, p * sizeof(EncodedJSValue)), spreadScratch1);
                    store64(spreadScratch1, calleeArgumentSlot(1 + p));
                }
                spreadFastDone = jump();
                slowSpread.link(this);
            }

            callOperation(operationSizeFrameForVarargsWithSpreadBuffer, GPRInfo::returnValueGPR, LinkableConstant::globalObject(*this, node), TrustedImmPtr(buffer), TrustedImm32(numElems), numUsedStackSlots);

            GPRReg scratchGPR1 = selectScratchGPR(GPRInfo::returnValueGPR);
            move(TrustedImm32(numUsedStackSlots), scratchGPR1);
            emitSetVarargsFrame(*this, GPRInfo::returnValueGPR, false, scratchGPR1, scratchGPR1);
            addPtr(TrustedImm32(-static_cast<int32_t>(sizeof(CallerFrameAndPC) + WTF::roundUpToMultipleOf<stackAlignmentBytes()>(5 * sizeof(void*)))), scratchGPR1, stackPointerRegister);

            callOperation(operationSetupVarargsFrameWithSpreadBuffer, GPRInfo::returnValueGPR, LinkableConstant::globalObject(*this, node), scratchGPR1, TrustedImmPtr(buffer), TrustedImm32(numElems), GPRInfo::returnValueGPR);
            addPtr(TrustedImm32(sizeof(CallerFrameAndPC)), GPRInfo::returnValueGPR, stackPointerRegister);

            if (spreadFastDone)
                spreadFastDone->link(this);
        } else {
            GPRReg argumentsGPR;

            auto loadArgumentsGPR = [&] (GPRReg reservedGPR) {
                if (reservedGPR != InvalidGPRReg)
                    lock(reservedGPR);
                JSValueOperand arguments(this, node->child3());
                argumentsGPR = arguments.gpr();
                if (reservedGPR != InvalidGPRReg)
                    unlock(reservedGPR);
                flushRegisters();
            };

            loadArgumentsGPR(InvalidGPRReg);

            DFG_ASSERT(m_graph, node, isFlushed());

            JumpList slowVarargs;
            std::optional<Jump> fastVarargsDone;
            // Fast path: build the callee frame inline for a small dense Int32/Contiguous JSArray or spread butterfly.
            if (!data->firstVarArgOffset) {
                GPRReg arrayGPR = selectScratchGPR(argumentsGPR);
                GPRReg numUsedGPR = selectScratchGPR(argumentsGPR, arrayGPR);
                GPRReg resultFrameGPR = selectScratchGPR(argumentsGPR, arrayGPR, numUsedGPR);
                GPRReg fpScratch1 = selectScratchGPR(argumentsGPR, arrayGPR, numUsedGPR, resultFrameGPR);
                GPRReg fpScratch2 = selectScratchGPR(argumentsGPR, arrayGPR, numUsedGPR, resultFrameGPR, fpScratch1);
                GPRReg fpScratch3 = selectScratchGPR(argumentsGPR, arrayGPR, numUsedGPR, resultFrameGPR, fpScratch1, fpScratch2);
                // The helper clobbers its array register, and the slow path still needs argumentsGPR.
                move(argumentsGPR, arrayGPR);
                move(TrustedImm32(numUsedStackSlots), numUsedGPR);
                emitInlineVarargsFrameForContiguousArray(vm(), *this, arrayGPR, numUsedGPR, resultFrameGPR, fpScratch1, fpScratch2, fpScratch3, slowVarargs);
                fastVarargsDone = jump();
            }

            slowVarargs.link(this);

            // Right now, arguments is in argumentsGPR and the register file is flushed.
            callOperation(operationSizeFrameForVarargs, GPRInfo::returnValueGPR, LinkableConstant::globalObject(*this, node), argumentsGPR, numUsedStackSlots, data->firstVarArgOffset);

            // Now we have the argument count of the callee frame, but we've lost the arguments operand.
            // Reconstruct the arguments operand while preserving the callee frame.
            loadArgumentsGPR(GPRInfo::returnValueGPR);
#if ENABLE(DFG_REGISTER_ALLOCATION_VALIDATION)
            // The fast path jumps over this re-fill; the register file is flushed on both sides of the join.
            clearRegisterAllocationOffsets();
#endif

            GPRReg frameGPR = selectScratchGPR(GPRInfo::returnValueGPR, argumentsGPR);
            move(TrustedImm32(numUsedStackSlots), frameGPR);
            emitSetVarargsFrame(*this, GPRInfo::returnValueGPR, false, frameGPR, frameGPR);
            addPtr(TrustedImm32(-static_cast<int32_t>(sizeof(CallerFrameAndPC) + WTF::roundUpToMultipleOf<stackAlignmentBytes()>(5 * sizeof(void*)))), frameGPR, stackPointerRegister);

            callOperation(operationSetupVarargsFrame, GPRInfo::returnValueGPR, LinkableConstant::globalObject(*this, node), frameGPR, argumentsGPR, data->firstVarArgOffset, GPRInfo::returnValueGPR);
            addPtr(TrustedImm32(sizeof(CallerFrameAndPC)), GPRInfo::returnValueGPR, stackPointerRegister);

            if (fastVarargsDone)
                fastVarargsDone->link(this);
        }
        
        DFG_ASSERT(m_graph, node, isFlushed());
        
        // We don't need the arguments array anymore.
        if (isVarargs && !isSpreadVarargs)
            use(node->child3());

        // Now set up the "this" argument.
        JSValueOperand thisArgument(this, m_graph.child(node, 1));
        GPRReg thisArgumentGPR = thisArgument.gpr();
        thisArgument.use();
        
        store64(thisArgumentGPR, calleeArgumentSlot(0));
    } else {
        // The call instruction's first child is the function; the subsequent children are the
        // arguments.
        numPassedArgs = node->op() == CallDirectEval ? node->numChildren() - 3 : node->numChildren() - 1;
        numAllocatedArgs = numPassedArgs;
        
        if (functionExecutable) {
            // Allocate more args if this would let us avoid arity checks. This is throttled by
            // CallLinkInfo's limit. It's probably good to throttle it - if the callee wants a
            // ginormous amount of argument space then it's better for them to do it so that when we
            // make calls to other things, we don't waste space.
            unsigned desiredNumAllocatedArgs = static_cast<unsigned>(functionExecutable->parameterCount()) + 1;
            if (desiredNumAllocatedArgs <= Options::maximumDirectCallStackSize()) {
                numAllocatedArgs = std::max(numAllocatedArgs, desiredNumAllocatedArgs);
                
                // Whoever converts to DirectCall should do this adjustment. It's too late for us to
                // do this adjustment now since we will have already emitted code that relied on the
                // value of m_parameterSlots.
                DFG_ASSERT(
                    m_graph, node,
                    Graph::parameterSlotsForArgCount(numAllocatedArgs)
                    <= m_graph.m_parameterSlots);
            }
        }

        if (isTail) {
            std::optional<GPRTemporary> calleeDestination;
            std::optional<GPRTemporary> callTarget;
            if (!isDirect) {
                calleeDestination.emplace(this, BaselineJITRegisters::Call::calleeGPR);
                callTarget.emplace(this, BaselineJITRegisters::Call::callTargetGPR);
                calleeDestination->gpr(); // Allocate GPRInfo::regT0
                callTargetGPR = callTarget->gpr(); // Allocate GPRInfo::regT5
            }

            std::optional<GPRTemporary> callLinkInfoTemp;
            callLinkInfoTemp.emplace(this, BaselineJITRegisters::Call::callLinkInfoGPR);
            callLinkInfoGPR = callLinkInfoTemp->gpr(); // Allocate GPRInfo::regT2

            Edge calleeEdge = m_graph.child(node, 0);
            JSValueOperand callee(this, calleeEdge);
            calleeGPR = callee.gpr();
            if (!isDirect) {
                move(callee.gpr(), BaselineJITRegisters::Call::calleeGPR);
                calleeGPR = BaselineJITRegisters::Call::calleeGPR;
            }
            calleeDestination = std::nullopt;
            callTarget = std::nullopt;
            callLinkInfoTemp = std::nullopt;

            if (!isDirect)
                callee.use();

            shuffleData.numberTagRegister = GPRInfo::numberTagRegister;
            shuffleData.numLocals = m_graph.frameRegisterCount();
            shuffleData.callee = ValueRecovery::inGPR(calleeGPR, DataFormatJS);
            shuffleData.args.resize(numAllocatedArgs);
            shuffleData.numPassedArgs = numPassedArgs;
            shuffleData.numParameters = codeBlock()->numParameters();
            
            for (unsigned i = 0; i < numPassedArgs; ++i) {
                Edge argEdge = m_graph.varArgChild(node, i + 1);
                GenerationInfo& info = generationInfo(argEdge.node());
                if (!isDirect)
                    use(argEdge);
                shuffleData.args[i] = info.recovery(argEdge->virtualRegister());
            }
            
            for (unsigned i = numPassedArgs; i < numAllocatedArgs; ++i)
                shuffleData.args[i] = ValueRecovery::constant(jsUndefined());

            shuffleData.registers[callLinkInfoGPR] = ValueRecovery::inGPR(callLinkInfoGPR, DataFormatJS);
            if (callTargetGPR != InvalidGPRReg)
                shuffleData.registers[callTargetGPR] = ValueRecovery::inGPR(callTargetGPR, DataFormatJS);
            shuffleData.setupCalleeSaveRegisters(&RegisterAtOffsetList::dfgCalleeSaveRegisters());
        } else {
            store32(TrustedImm32(numPassedArgs), calleeFrameLowWordSlot(CallFrameSlot::argumentCountIncludingThis));

            for (unsigned i = 0; i < numPassedArgs; i++) {
                Edge argEdge = m_graph.m_varArgChildren[node->firstChild() + 1 + i];
                JSValueOperand arg(this, argEdge);
                GPRReg argGPR = arg.gpr();
                use(argEdge);
                
                store64(argGPR, calleeArgumentSlot(i));
            }
            
            for (unsigned i = numPassedArgs; i < numAllocatedArgs; ++i)
                storeTrustedValue(jsUndefined(), calleeArgumentSlot(i));
        }
    }
    
    GPRReg evalScopeGPR = InvalidGPRReg;
    GPRReg evalThisValueGPR = InvalidGPRReg;
    if (!isTail || isVarargs || isForwardVarargs) {
        std::optional<GPRTemporary> calleeDestination;
        std::optional<GPRTemporary> callTarget;
        if (!isDirect) {
            calleeDestination.emplace(this, BaselineJITRegisters::Call::calleeGPR);
            callTarget.emplace(this, BaselineJITRegisters::Call::callTargetGPR);
            calleeDestination->gpr(); // Allocate GPRInfo::regT0
            callTargetGPR = callTarget->gpr(); // Allocate GPRInfo::regT5
        }
        std::optional<GPRTemporary> callLinkInfoTemp;
        callLinkInfoTemp.emplace(this, BaselineJITRegisters::Call::callLinkInfoGPR);
        callLinkInfoGPR = callLinkInfoTemp->gpr(); // Allocate GPRInfo::regT2

        Edge calleeEdge = m_graph.child(node, 0);
        JSValueOperand callee(this, calleeEdge);
        calleeGPR = callee.gpr();
        if (!isDirect) {
            move(callee.gpr(), BaselineJITRegisters::Call::calleeGPR);
            calleeGPR = BaselineJITRegisters::Call::calleeGPR;
        }

        std::optional<SpeculateCellOperand> scope;
        std::optional<JSValueOperand> thisValue;
        if (node->op() == CallDirectEval) {
            Edge scopeEdge = m_graph.m_varArgChildren[node->firstChild() + node->numChildren() - 1];
            Edge thisValueEdge = m_graph.m_varArgChildren[node->firstChild() + node->numChildren() - 2];
            scope.emplace(this, scopeEdge);
            thisValue.emplace(this, thisValueEdge);
            evalScopeGPR = scope->gpr();
            evalThisValueGPR = thisValue->gpr();
        }

        calleeDestination = std::nullopt;
        callTarget = std::nullopt;
        callLinkInfoTemp = std::nullopt;

        callee.use();
        if (scope)
            scope->use();
        if (thisValue)
            thisValue->use();
        store64(calleeGPR, calleeFrameSlot(CallFrameSlot::callee));

        flushRegisters();
    }

    CodeOrigin staticOrigin = node->origin.semantic;
    InlineCallFrame* staticInlineCallFrame = staticOrigin.inlineCallFrame();
    ASSERT(!isTail || !staticInlineCallFrame || !staticInlineCallFrame->getCallerSkippingTailCalls());
    ASSERT(!isEmulatedTail || (staticInlineCallFrame && staticInlineCallFrame->getCallerSkippingTailCalls()));
    CodeOrigin dynamicOrigin =
        isEmulatedTail ? *staticInlineCallFrame->getCallerSkippingTailCalls() : staticOrigin;

    CallSiteIndex callSite = recordCallSiteAndGenerateExceptionHandlingOSRExitIfNeeded(dynamicOrigin, m_stream.size());
    
    auto setResultAndResetStack = [&] () {
        GPRFlushedCallResult result(this);
        GPRReg resultGPR = result.gpr();
        move(GPRInfo::returnValueGPR, resultGPR);

        jsValueResult(resultGPR, m_currentNode, DataFormatJS, UseChildrenCalledExplicitly);

        // After the calls are done, we need to reestablish our stack
        // pointer. We rely on this for varargs calls, calls with arity
        // mismatch (the callframe is slided) and tail calls.
        addPtr(TrustedImm32(m_graph.stackPointerOffset() * sizeof(Register)), GPRInfo::callFrameRegister, stackPointerRegister);
    };
    
    if (!isDirect) {
        WTF::visit([&](auto* callLinkInfo) {
            callLinkInfo->setUpCall(callType);
        }, callLinkInfo);
    }

    if (node->op() == CallDirectEval) {
        // We want to call operationCallDirectEvalSloppy/operationCallDirectEvalStrict but we don't want to overwrite the parameter area in
        // which we have created a prototypical eval call frame. This means that we have to
        // subtract stack to make room for the call. Lucky for us, at this point we have the whole
        // register file to ourselves.
        
        GPRReg calleeFrameGPR = selectScratchGPR(evalScopeGPR, evalThisValueGPR);
        emitStoreCallSiteIndex(callSite);
        addPtr(TrustedImm32(-static_cast<ptrdiff_t>(sizeof(CallerFrameAndPC))), stackPointerRegister, calleeFrameGPR);
        storePtr(GPRInfo::callFrameRegister, Address(calleeFrameGPR, CallFrame::callerFrameOffset()));
        
        // Now we need to make room for:
        // - The caller frame and PC of a call to operationCallDirectEvalSloppy/operationCallDirectEvalStrict.
        // - Potentially two arguments on the stack.
        CodeBlock* baselineCodeBlock = m_graph.baselineCodeBlockFor(staticOrigin);
        unsigned requiredBytes = sizeof(CallerFrameAndPC) + sizeof(CallFrame*) * 2;
        requiredBytes = WTF::roundUpToMultipleOf<stackAlignmentBytes()>(requiredBytes);
        subPtr(TrustedImm32(requiredBytes), stackPointerRegister);
        setupArguments<decltype(operationCallDirectEvalSloppy)>(calleeFrameGPR, evalScopeGPR, evalThisValueGPR, CCallHelpers::TrustedImmPtr(baselineCodeBlock), TrustedImm32(staticOrigin.bytecodeIndex().asBits()));
        prepareForExternalCall();
        appendCall(selectCallDirectEvalOperation(node->lexicallyScopedFeatures()));
        exceptionCheck();
        Jump done = branchIfNotEmpty(GPRInfo::returnValueGPR);
        
        // This is the part where we meant to make a normal call. Oops.
        addPtr(TrustedImm32(requiredBytes), stackPointerRegister);
        load64(calleeFrameSlot(CallFrameSlot::callee), GPRInfo::regT0);
        loadLinkableConstant(callLinkInfoConstant, GPRInfo::regT2);
        emitVirtualCallWithoutMovingGlobalObject(vm(), GPRInfo::regT2, CallMode::Regular);
        
        done.link(this);
        setResultAndResetStack();
        return;
    }
    
    if (isDirect) {
        ASSERT(!m_graph.m_plan.isUnlinked());
        Edge calleeEdge = m_graph.child(node, 0);
        JSGlobalObject* calleeScope = nullptr;
        if (JSValue calleeValue = m_state.forNode(calleeEdge).value()) {
            if (auto* callee = dynamicDowncast<JSFunction>(calleeValue)) {
                m_graph.freeze(callee);
                calleeScope = callee->realm();
            }
        }
        TaggedNativeFunction nativeFunction;
        if (executable->isHostFunction() && executable->intrinsic() == NoIntrinsic) {
            if (isConstruct)
                nativeFunction = uncheckedDowncast<NativeExecutable>(executable)->constructor();
            else
                nativeFunction = uncheckedDowncast<NativeExecutable>(executable)->function();
        }

        if (nativeFunction && !isTail && !vm().isDebuggerHookInjected()) {
            auto emitCallTarget = [&]() {
                emitFunctionPrologue();
                emitPutToCallFrameHeader(nullptr, CallFrameSlot::codeBlock);
                storePtr(GPRInfo::callFrameRegister, &vm().topCallFrame);
                if (calleeScope)
                    move(CCallHelpers::TrustedImmPtr(calleeScope), GPRInfo::argumentGPR0);
                else {
                    emitGetFromCallFrameHeaderPtr(CallFrameSlot::callee, GPRInfo::argumentGPR2);
                    loadPtr(Address(GPRInfo::argumentGPR2, JSCallee::offsetOfScopeChain()), GPRInfo::argumentGPR0);
                }
                move(GPRInfo::callFrameRegister, GPRInfo::argumentGPR1);
                if (Options::useJITCage()) {
                    move(TrustedImmPtr(nativeFunction.taggedPtr()), GPRInfo::argumentGPR2);
                    CCallHelpers::callOperation<OperationPtrTag>(vmEntryHostFunction);
                } else
                    CCallHelpers::callOperation<HostFunctionPtrTag>(nativeFunction);
                loadPtr(vm().addressOfException(), GPRInfo::regT2);
                branchTestPtr(NonZero, GPRInfo::regT2).linkThunk(CodeLocationLabel(vm().getCTIStub(CommonJITThunkID::HandleException).retaggedCode<NoPtrTag>()), this);
                emitFunctionEpilogue();
            };


            auto done = jump();
            auto callTarget = label();
            emitCallTarget();
            ret();
            done.link(this);

            emitStoreCallSiteIndex(callSite);
            auto call = nearCall();
            addLinkTask([=](LinkBuffer& linkBuffer) {
                linkBuffer.link(call, linkBuffer.locationOf<NoPtrTag>(callTarget));
            });
            GPRFlushedCallResult result(this);
            GPRReg resultGPR = result.gpr();
            move(GPRInfo::returnValueGPR, resultGPR);
            jsValueResult(resultGPR, m_currentNode, DataFormatJS, UseChildrenCalledExplicitly);
            return;
        }

        auto* callLinkInfo = m_jitCode->common.m_directCallLinkInfos.add(m_currentNode->origin.semantic, DirectCallLinkInfo::UseDataIC::No, m_graph.m_codeBlock, executable);
        callLinkInfo->setCallType(callType);
        callLinkInfo->setMaxArgumentCountIncludingThis(numAllocatedArgs);

        if (isTail) {
            RELEASE_ASSERT(node->op() == DirectTailCall);

            SuppressRegisterAllocationValidation suppressScope(*this);
            Label mainPath = label();
            emitStoreCallSiteIndex(callSite);
            auto slowCases = callLinkInfo->emitDirectTailCallFastPath(*this, [&] {
                CallFrameShuffler shuffler { *this, shuffleData };
                shuffler.prepareForTailCall();
            });
            Label slowPath = label();
            if (!callLinkInfo->isDataIC() || !slowCases.empty()) {
                slowCases.link(this);
                callOperationWithSilentSpill(operationLinkDirectCall, CCallHelpers::TrustedImmPtr(callLinkInfo), calleeGPR);
                jump().linkTo(mainPath, this);
            }
            useChildren(node);
            addJSDirectCall(slowPath, callLinkInfo);
            return;
        }

        SuppressRegisterAllocationValidation suppressScope(*this);
        Label mainPath = label();
        emitStoreCallSiteIndex(callSite);
        auto slowCases = callLinkInfo->emitDirectFastPath(*this);
        Label slowPath = label();
        if (!callLinkInfo->isDataIC() || !slowCases.empty()) {
            Jump done = jump();

            slowPath = label();
            slowCases.link(this);
            if (isX86())
                pop(selectScratchGPR(calleeGPR));

            callOperation(operationLinkDirectCall, CCallHelpers::TrustedImmPtr(callLinkInfo), calleeGPR);
            jump().linkTo(mainPath, this);

            done.link(this);
        }
        setResultAndResetStack();
        addJSDirectCall(slowPath, callLinkInfo);
        return;
    }
    
    emitStoreCallSiteIndex(callSite);
    
    if (m_graph.m_plan.isUnlinked())
        loadLinkableConstant(callLinkInfoConstant, callLinkInfoGPR);
    if (isTail) {
        CallLinkInfo::emitTailCallFastPath(*this, callLinkInfo, [&] {
            if (node->op() == TailCall) {
                CallFrameShuffler shuffler { *this, shuffleData };
                shuffler.setCalleeGPR(BaselineJITRegisters::Call::calleeGPR);
                shuffler.prepareForTailCall();
            } else {
                emitRestoreCalleeSaves();
                RegisterSet preserved;
                preserved.add(callLinkInfoGPR, IgnoreVectors);
                if (callTargetGPR != InvalidGPRReg)
                    preserved.add(callTargetGPR, IgnoreVectors);
                preserved.add(BaselineJITRegisters::Call::calleeGPR, IgnoreVectors);
                prepareForTailCallSlow(WTF::move(preserved));
            }
        });
        abortWithReason(JITDidReturnFromTailCall);
    } else {
        CallLinkInfo::emitFastPath(*this, callLinkInfo);
        setResultAndResetStack();
    }
}

// Clang should allow unreachable [[clang::fallthrough]] in template functions if any template expansion uses it
// http://llvm.org/bugs/show_bug.cgi?id=18619
IGNORE_WARNINGS_BEGIN("implicit-fallthrough")
template<bool strict>
GPRReg SpeculativeJIT::fillSpeculateInt32Internal(Edge edge, DataFormat& returnFormat)
{
    AbstractValue& value = m_state.forNode(edge);
    SpeculatedType type = value.m_type;
    ASSERT(edge.useKind() != KnownInt32Use || !(value.m_type & ~SpecInt32Only));

    m_interpreter.filter(value, SpecInt32Only);
    if (value.isClear()) {
        if (!type)
            terminateUnreachableNode();
        else if (mayHaveTypeCheck(edge.useKind()))
            terminateSpeculativeExecution(BadType, JSValueSource(), nullptr);
        returnFormat = DataFormatInt32;
        return allocate();
    }

    VirtualRegister virtualRegister = edge->virtualRegister();
    GenerationInfo& info = generationInfoFromVirtualRegister(virtualRegister);

    switch (info.registerFormat()) {
    case DataFormatNone: {
        GPRReg gpr = allocate();

        if (edge->hasConstant()) {
            m_gprs.retain(gpr, virtualRegister, SpillOrderConstant);
            ASSERT(edge->isInt32Constant());
            move(Imm32(edge->asInt32()), gpr);
            info.fillInt32(m_stream, gpr);
            returnFormat = DataFormatInt32;
            return gpr;
        }
        
        DataFormat spillFormat = info.spillFormat();
        
        DFG_ASSERT(m_graph, m_currentNode, (spillFormat & DataFormatJS) || spillFormat == DataFormatInt32, spillFormat);
        
        m_gprs.retain(gpr, virtualRegister, SpillOrderSpilled);
        
        if (spillFormat == DataFormatJSInt32 || spillFormat == DataFormatInt32) {
            // If we know this was spilled as an integer we can fill without checking.
            if (strict) {
                load32(addressFor(virtualRegister), gpr);
                info.fillInt32(m_stream, gpr);
                returnFormat = DataFormatInt32;
                return gpr;
            }
            if (spillFormat == DataFormatInt32) {
                load32(addressFor(virtualRegister), gpr);
                info.fillInt32(m_stream, gpr);
                returnFormat = DataFormatInt32;
            } else {
                load64(addressFor(virtualRegister), gpr);
                info.fillJSValue(m_stream, gpr, DataFormatJSInt32);
                returnFormat = DataFormatJSInt32;
            }
            return gpr;
        }
        load64(addressFor(virtualRegister), gpr);

        // Fill as JSValue, and fall through.
        info.fillJSValue(m_stream, gpr, DataFormatJSInt32);
        m_gprs.unlock(gpr);
        [[fallthrough]];
    }

    case DataFormatJS: {
        DFG_ASSERT(m_graph, m_currentNode, !(type & SpecInt52Any));
        // Check the value is an integer.
        GPRReg gpr = info.gpr();
        m_gprs.lock(gpr);
        if (type & ~SpecInt32Only)
            speculationCheck(BadType, JSValueSource(gpr), edge, branchIfNotInt32(gpr));
        info.fillJSValue(m_stream, gpr, DataFormatJSInt32);
        // If !strict we're done, return.
        if (!strict) {
            returnFormat = DataFormatJSInt32;
            return gpr;
        }
        // else fall through & handle as DataFormatJSInt32.
        m_gprs.unlock(gpr);
        [[fallthrough]];
    }

    case DataFormatJSInt32: {
        // In a strict fill we need to strip off the value tag.
        if (strict) {
            GPRReg gpr = info.gpr();
            GPRReg result;
            // If the register has already been locked we need to take a copy.
            // If not, we'll zero extend in place, so mark on the info that this is now type DataFormatInt32, not DataFormatJSInt32.
            if (m_gprs.isLocked(gpr))
                result = allocate();
            else {
                m_gprs.lock(gpr);
                info.fillInt32(m_stream, gpr);
                result = gpr;
            }
            zeroExtend32ToWord(gpr, result);
            returnFormat = DataFormatInt32;
            return result;
        }

        GPRReg gpr = info.gpr();
        m_gprs.lock(gpr);
        returnFormat = DataFormatJSInt32;
        return gpr;
    }

    case DataFormatInt32: {
        GPRReg gpr = info.gpr();
        m_gprs.lock(gpr);
        returnFormat = DataFormatInt32;
        return gpr;
    }
        
    case DataFormatJSDouble:
    case DataFormatCell:
    case DataFormatJSCell:
    case DataFormatJSBoolean:
    case DataFormatDouble:
    case DataFormatStorage:
    case DataFormatInt52:
    case DataFormatStrictInt52:
        DFG_CRASH(m_graph, m_currentNode, "Bad data format"_s);
        
    default:
        DFG_CRASH(m_graph, m_currentNode, "Corrupt data format"_s);
        return InvalidGPRReg;
    }
}
IGNORE_WARNINGS_END

GPRReg SpeculativeJIT::fillSpeculateInt32(Edge edge, DataFormat& returnFormat)
{
    return fillSpeculateInt32Internal<false>(edge, returnFormat);
}

GPRReg SpeculativeJIT::fillSpeculateInt32Strict(Edge edge)
{
    DataFormat mustBeDataFormatInt32;
    GPRReg result = fillSpeculateInt32Internal<true>(edge, mustBeDataFormatInt32);
    DFG_ASSERT(m_graph, m_currentNode, mustBeDataFormatInt32 == DataFormatInt32, mustBeDataFormatInt32);
    return result;
}

GPRReg SpeculativeJIT::fillSpeculateInt52(Edge edge, DataFormat desiredFormat)
{
    ASSERT(desiredFormat == DataFormatInt52 || desiredFormat == DataFormatStrictInt52);
    AbstractValue& value = m_state.forNode(edge);
    SpeculatedType type = value.m_type;

    m_interpreter.filter(value, SpecInt52Any);
    if (value.isClear()) {
        if (!type)
            terminateUnreachableNode();
        else if (mayHaveTypeCheck(edge.useKind()))
            terminateSpeculativeExecution(BadType, JSValueSource(), nullptr);
        return allocate();
    }

    VirtualRegister virtualRegister = edge->virtualRegister();
    GenerationInfo& info = generationInfoFromVirtualRegister(virtualRegister);

    switch (info.registerFormat()) {
    case DataFormatNone: {
        GPRReg gpr = allocate();

        if (edge->hasConstant()) {
            JSValue jsValue = edge->asJSValue();
            ASSERT(jsValue.isAnyInt());
            m_gprs.retain(gpr, virtualRegister, SpillOrderConstant);
            int64_t value = jsValue.asAnyInt();
            if (desiredFormat == DataFormatInt52)
                value = value << JSValue::int52ShiftAmount;
            move(Imm64(value), gpr);
            info.fillGPR(m_stream, gpr, desiredFormat);
            return gpr;
        }
        
        DataFormat spillFormat = info.spillFormat();
        
        DFG_ASSERT(m_graph, m_currentNode, spillFormat == DataFormatInt52 || spillFormat == DataFormatStrictInt52, spillFormat);
        
        m_gprs.retain(gpr, virtualRegister, SpillOrderSpilled);
        
        load64(addressFor(virtualRegister), gpr);
        if (desiredFormat == DataFormatStrictInt52) {
            if (spillFormat == DataFormatInt52)
                rshift64(TrustedImm32(JSValue::int52ShiftAmount), gpr);
            info.fillStrictInt52(m_stream, gpr);
            return gpr;
        }
        if (spillFormat == DataFormatStrictInt52)
            lshift64(TrustedImm32(JSValue::int52ShiftAmount), gpr);
        info.fillInt52(m_stream, gpr);
        return gpr;
    }

    case DataFormatStrictInt52: {
        GPRReg gpr = info.gpr();
        bool wasLocked = m_gprs.isLocked(gpr);
        lock(gpr);
        if (desiredFormat == DataFormatStrictInt52)
            return gpr;
        if (wasLocked) {
            GPRReg result = allocate();
            move(gpr, result);
            unlock(gpr);
            gpr = result;
        } else
            info.fillInt52(m_stream, gpr);
        lshift64(TrustedImm32(JSValue::int52ShiftAmount), gpr);
        return gpr;
    }
        
    case DataFormatInt52: {
        GPRReg gpr = info.gpr();
        bool wasLocked = m_gprs.isLocked(gpr);
        lock(gpr);
        if (desiredFormat == DataFormatInt52)
            return gpr;
        if (wasLocked) {
            GPRReg result = allocate();
            move(gpr, result);
            unlock(gpr);
            gpr = result;
        } else
            info.fillStrictInt52(m_stream, gpr);
        rshift64(TrustedImm32(JSValue::int52ShiftAmount), gpr);
        return gpr;
    }

    default:
        DFG_CRASH(m_graph, m_currentNode, "Bad data format"_s);
        return InvalidGPRReg;
    }
}

FPRReg SpeculativeJIT::fillSpeculateDouble(Edge edge)
{
    ASSERT(edge.useKind() == DoubleRepUse || edge.useKind() == DoubleRepRealUse || edge.useKind() == DoubleRepAnyIntUse);
    ASSERT(edge->hasDoubleResult());
    VirtualRegister virtualRegister = edge->virtualRegister();
    GenerationInfo& info = generationInfoFromVirtualRegister(virtualRegister);

    if (info.registerFormat() == DataFormatNone) {
        if (edge->hasConstant()) {
            if (edge->isNumberConstant()) {
                FPRReg fpr = fprAllocate();
                int64_t doubleAsInt = reinterpretDoubleToInt64(edge->asNumber());
                if (!doubleAsInt)
                    moveZeroToDouble(fpr);
                else {
                    GPRReg gpr = allocate();
                    move(Imm64(doubleAsInt), gpr);
                    move64ToDouble(gpr, fpr);
                    unlock(gpr);
                }

                m_fprs.retain(fpr, virtualRegister, SpillOrderDouble);
                info.fillDouble(m_stream, fpr);
                return fpr;
            }
            if (mayHaveTypeCheck(edge.useKind()))
                terminateSpeculativeExecution(BadType, JSValueSource(), nullptr);
            return fprAllocate();
        }
        
        DataFormat spillFormat = info.spillFormat();
        if (spillFormat != DataFormatDouble) {
            DFG_CRASH(
                m_graph, m_currentNode, toUTF8CString(
                    "Expected ", edge, " to have double format but instead it is spilled as ",
                    dataFormatToString(spillFormat)));
        }
        DFG_ASSERT(m_graph, m_currentNode, spillFormat == DataFormatDouble, spillFormat);
        FPRReg fpr = fprAllocate();
        loadDouble(addressFor(virtualRegister), fpr);
        m_fprs.retain(fpr, virtualRegister, SpillOrderDouble);
        info.fillDouble(m_stream, fpr);
        return fpr;
    }

    DFG_ASSERT(m_graph, m_currentNode, info.registerFormat() == DataFormatDouble, info.registerFormat());
    FPRReg fpr = info.fpr();
    m_fprs.lock(fpr);
    return fpr;
}

GPRReg SpeculativeJIT::fillSpeculateCell(Edge edge)
{
    AbstractValue& value = m_state.forNode(edge);
    SpeculatedType type = value.m_type;
    ASSERT((edge.useKind() != KnownCellUse && edge.useKind() != KnownStringUse) || !(value.m_type & ~SpecCellCheck));

    m_interpreter.filter(value, SpecCellCheck);
    if (value.isClear()) {
        if (!type)
            terminateUnreachableNode();
        else if (mayHaveTypeCheck(edge.useKind()))
            terminateSpeculativeExecution(BadType, JSValueSource(), nullptr);
        return allocate();
    }

    VirtualRegister virtualRegister = edge->virtualRegister();
    GenerationInfo& info = generationInfoFromVirtualRegister(virtualRegister);

    switch (info.registerFormat()) {
    // FIXME: some of these cases look like they could share code.
    // Look at fillSpeculateInt32Internal for an example.
    case DataFormatNone: {
        GPRReg gpr = allocate();

        if (edge->hasConstant()) {
            JSValue jsValue = edge->asJSValue();
            m_gprs.retain(gpr, virtualRegister, SpillOrderConstant);
            move(TrustedImm64(JSValue::encode(jsValue)), gpr);
            info.fillJSValue(m_stream, gpr, DataFormatJSCell);
            return gpr;
        }

        m_gprs.retain(gpr, virtualRegister, SpillOrderSpilled);
        load64(addressFor(virtualRegister), gpr);

        info.fillJSValue(m_stream, gpr, DataFormatJS);
        if (type & ~SpecCellCheck)
            speculationCheck(BadType, JSValueSource(gpr), edge, branchIfNotCell(gpr));
        info.fillJSValue(m_stream, gpr, DataFormatJSCell);
        return gpr;
    }

    case DataFormatCell:
    case DataFormatJSCell: {
        GPRReg gpr = info.gpr();
        m_gprs.lock(gpr);
        if (ASSERT_ENABLED) {
            Jump checkCell = branchIfCell(gpr);
            abortWithReason(DFGIsNotCell);
            checkCell.link(this);
        }
        return gpr;
    }

    case DataFormatJS: {
        GPRReg gpr = info.gpr();
        m_gprs.lock(gpr);
        if (type & ~SpecCellCheck)
            speculationCheck(BadType, JSValueSource(gpr), edge, branchIfNotCell(gpr));
        info.fillJSValue(m_stream, gpr, DataFormatJSCell);
        return gpr;
    }

    case DataFormatJSInt32:
    case DataFormatInt32:
    case DataFormatJSDouble:
    case DataFormatJSBoolean:
    case DataFormatDouble:
    case DataFormatStorage:
    case DataFormatInt52:
    case DataFormatStrictInt52:
        DFG_CRASH(m_graph, m_currentNode, "Bad data format"_s);
        
    default:
        DFG_CRASH(m_graph, m_currentNode, "Corrupt data format"_s);
        return InvalidGPRReg;
    }
}

GPRReg SpeculativeJIT::fillSpeculateBoolean(Edge edge)
{
    AbstractValue& value = m_state.forNode(edge);
    SpeculatedType type = value.m_type;
    ASSERT(edge.useKind() != KnownBooleanUse || !(value.m_type & ~SpecBoolean));

    m_interpreter.filter(value, SpecBoolean);
    if (value.isClear()) {
        if (!type)
            terminateUnreachableNode();
        else if (mayHaveTypeCheck(edge.useKind()))
            terminateSpeculativeExecution(BadType, JSValueSource(), nullptr);
        return allocate();
    }

    VirtualRegister virtualRegister = edge->virtualRegister();
    GenerationInfo& info = generationInfoFromVirtualRegister(virtualRegister);

    switch (info.registerFormat()) {
    case DataFormatNone: {
        GPRReg gpr = allocate();

        if (edge->hasConstant()) {
            JSValue jsValue = edge->asJSValue();
            m_gprs.retain(gpr, virtualRegister, SpillOrderConstant);
            move(TrustedImm64(JSValue::encode(jsValue)), gpr);
            info.fillJSValue(m_stream, gpr, DataFormatJSBoolean);
            return gpr;
        }
        DFG_ASSERT(m_graph, m_currentNode, info.spillFormat() & DataFormatJS, info.spillFormat());
        m_gprs.retain(gpr, virtualRegister, SpillOrderSpilled);
        load64(addressFor(virtualRegister), gpr);

        info.fillJSValue(m_stream, gpr, DataFormatJS);
        if (type & ~SpecBoolean) {
            xor64(TrustedImm32(JSValue::ValueFalse), gpr);
            speculationCheck(BadType, JSValueSource(gpr), edge, branchTest64(NonZero, gpr, TrustedImm32(static_cast<int32_t>(~1))), SpeculationRecovery(BooleanSpeculationCheck, gpr, InvalidGPRReg));
            xor64(TrustedImm32(JSValue::ValueFalse), gpr);
        }
        info.fillJSValue(m_stream, gpr, DataFormatJSBoolean);
        return gpr;
    }

    case DataFormatJSBoolean: {
        GPRReg gpr = info.gpr();
        m_gprs.lock(gpr);
        return gpr;
    }

    case DataFormatJS: {
        GPRReg gpr = info.gpr();
        m_gprs.lock(gpr);
        if (type & ~SpecBoolean) {
            xor64(TrustedImm32(JSValue::ValueFalse), gpr);
            speculationCheck(BadType, JSValueSource(gpr), edge, branchTest64(NonZero, gpr, TrustedImm32(static_cast<int32_t>(~1))), SpeculationRecovery(BooleanSpeculationCheck, gpr, InvalidGPRReg));
            xor64(TrustedImm32(JSValue::ValueFalse), gpr);
        }
        info.fillJSValue(m_stream, gpr, DataFormatJSBoolean);
        return gpr;
    }

    case DataFormatJSInt32:
    case DataFormatInt32:
    case DataFormatJSDouble:
    case DataFormatJSCell:
    case DataFormatCell:
    case DataFormatDouble:
    case DataFormatStorage:
    case DataFormatInt52:
    case DataFormatStrictInt52:
        DFG_CRASH(m_graph, m_currentNode, "Bad data format"_s);
        
    default:
        DFG_CRASH(m_graph, m_currentNode, "Corrupt data format"_s);
        return InvalidGPRReg;
    }
}

void SpeculativeJIT::compileRegExpStringIteratorNext(Node* node)
{
    RegisteredStructure structure = node->structure();
    ASSERT(structure->inlineCapacity() == 2);

    SpeculateCellOperand iterator(this, node->child1());
    GPRTemporary value(this);
    GPRTemporary done(this);
    GPRTemporary result(this);
    GPRTemporary allocator(this);
    GPRTemporary scratch(this);

    GPRReg iteratorGPR = iterator.gpr();
    GPRReg valueGPR = value.gpr();
    GPRReg doneGPR = done.gpr();
    GPRReg resultGPR = result.gpr();
    GPRReg allocatorGPR = allocator.gpr();
    GPRReg scratchGPR = scratch.gpr();

    // FIXME: Detach iterator advancement and result object creation from this node so that the iterator allocation can be sunk.
    speculateCellTypeWithoutTypeFiltering(node->child1(), iteratorGPR, JSRegExpStringIteratorType);

    flushRegisters();
    callOperation(operationRegExpStringIteratorNext, valueGPR, LinkableConstant::globalObject(*this, node), iteratorGPR);

    // Null means the iteration is (or already was) finished: the result is { undefined, true }.
    move(TrustedImm64(JSValue::encode(jsBoolean(false))), doneGPR);
    auto hasMatch = branch64(NotEqual, valueGPR, TrustedImm64(JSValue::encode(jsNull())));
    move(TrustedImm64(JSValue::encode(jsUndefined())), valueGPR);
    move(TrustedImm64(JSValue::encode(jsBoolean(true))), doneGPR);
    hasMatch.link(this);

    JumpList slowPath;
    size_t allocationSize = JSFinalObject::allocationSize(structure->inlineCapacity());
    Allocator allocatorValue = allocatorForConcurrently<JSFinalObject>(vm(), allocationSize, AllocatorForMode::AllocatorIfExists);
    if (!allocatorValue)
        slowPath.append(jump());
    else {
        auto butterfly = TrustedImmPtr(nullptr);
        emitAllocateJSObject(resultGPR, JITAllocator::constant(allocatorValue), allocatorGPR, TrustedImmPtr(structure), butterfly, scratchGPR, slowPath);
        store64(valueGPR, Address(resultGPR, JSFinalObject::offsetOfInlineStorage() + iteratorResultObjectValuePropertyOffset * sizeof(EncodedJSValue)));
        store64(doneGPR, Address(resultGPR, JSFinalObject::offsetOfInlineStorage() + iteratorResultObjectDonePropertyOffset * sizeof(EncodedJSValue)));
        mutatorFence(vm());
    }

    addSlowPathGenerator(slowPathCall(slowPath, this, operationCreateIteratorResultObject, resultGPR, TrustedImmPtr(&vm()), structure, valueGPR, doneGPR));

    cellResult(resultGPR, node);
}

void SpeculativeJIT::compileObjectStrictEquality(Edge objectChild, Edge otherChild)
{
    SpeculateCellOperand op1(this, objectChild);
    JSValueOperand op2(this, otherChild);
    GPRTemporary result(this);

    GPRReg op1GPR = op1.gpr();
    GPRReg op2GPR = op2.gpr();
    GPRReg resultGPR = result.gpr();

    DFG_TYPE_CHECK(JSValueSource(op1GPR), objectChild, SpecObject, branchIfNotObject(op1GPR));

    // At this point we know that we can perform a straight-forward equality comparison on pointer
    // values because we are doing strict equality.
    compare64(Equal, op1GPR, op2GPR, resultGPR);
    or32(TrustedImm32(JSValue::ValueFalse), resultGPR);
    jsValueResult(resultGPR, m_currentNode, DataFormatJSBoolean);
}
    
void SpeculativeJIT::compilePeepHoleObjectStrictEquality(Edge objectChild, Edge otherChild, Node* branchNode)
{
    BasicBlock* taken = branchNode->branchData()->taken.block;
    BasicBlock* notTaken = branchNode->branchData()->notTaken.block;
    
    SpeculateCellOperand op1(this, objectChild);
    JSValueOperand op2(this, otherChild);
    
    GPRReg op1GPR = op1.gpr();
    GPRReg op2GPR = op2.gpr();
    
    DFG_TYPE_CHECK(JSValueSource(op1GPR), objectChild, SpecObject, branchIfNotObject(op1GPR));

    if (taken == nextBlock()) {
        branchPtr(NotEqual, op1GPR, op2GPR, notTaken);
        jump(taken);
    } else {
        branchPtr(Equal, op1GPR, op2GPR, taken);
        jump(notTaken);
    }
}

void SpeculativeJIT::compileObjectToObjectOrOtherEquality(Edge leftChild, Edge rightChild)
{
    SpeculateCellOperand op1(this, leftChild);
    JSValueOperand op2(this, rightChild, ManualOperandSpeculation);
    GPRTemporary result(this);
    
    GPRReg op1GPR = op1.gpr();
    GPRReg op2GPR = op2.gpr();
    GPRReg resultGPR = result.gpr();

    bool masqueradesAsUndefinedWatchpointSetValid =
        masqueradesAsUndefinedWatchpointSetIsStillValid();

    if (masqueradesAsUndefinedWatchpointSetValid) {
        DFG_TYPE_CHECK(
            JSValueSource(op1GPR), leftChild, SpecObject, branchIfNotObject(op1GPR));
    } else {
        DFG_TYPE_CHECK(
            JSValueSource(op1GPR), leftChild, SpecObject, branchIfNotObject(op1GPR));
        speculationCheck(BadType, JSValueSource(op1GPR), leftChild,
            branchTest8(
                NonZero,
                Address(op1GPR, JSCell::typeInfoFlagsOffset()),
                TrustedImm32(MasqueradesAsUndefined)));
    }
    
    // It seems that most of the time when programs do a == b where b may be either null/undefined
    // or an object, b is usually an object. Balance the branches to make that case fast.
    Jump rightNotCell = branchIfNotCell(op2GPR);
    
    // We know that within this branch, rightChild must be a cell. 
    if (masqueradesAsUndefinedWatchpointSetValid) {
        DFG_TYPE_CHECK(
            JSValueSource(op2GPR), rightChild, (~SpecCellCheck) | SpecObject, branchIfNotObject(op2GPR));
    } else {
        DFG_TYPE_CHECK(
            JSValueSource(op2GPR), rightChild, (~SpecCellCheck) | SpecObject, branchIfNotObject(op2GPR));
        speculationCheck(BadType, JSValueSource(op2GPR), rightChild,
            branchTest8(
                NonZero,
                Address(op2GPR, JSCell::typeInfoFlagsOffset()),
                TrustedImm32(MasqueradesAsUndefined)));
    }
    
    // At this point we know that we can perform a straight-forward equality comparison on pointer
    // values because both left and right are pointers to objects that have no special equality
    // protocols.
    compare64(Equal, op1GPR, op2GPR, resultGPR);
    Jump done = jump();
    
    rightNotCell.link(this);
    
    // We know that within this branch, rightChild must not be a cell. Check if that is enough to
    // prove that it is either null or undefined.
    if (needsTypeCheck(rightChild, SpecCellCheck | SpecOther)) {
        and64(TrustedImm32(~JSValue::UndefinedTag), op2GPR, resultGPR);
        
        typeCheck(
            JSValueSource(op2GPR), rightChild, SpecCellCheck | SpecOther,
            branch64(
                NotEqual, resultGPR,
                TrustedImm64(JSValue::ValueNull)));
    }
    move(TrustedImm32(0), result.gpr());

    done.link(this);
    or32(TrustedImm32(JSValue::ValueFalse), resultGPR);
    jsValueResult(resultGPR, m_currentNode, DataFormatJSBoolean);
}

void SpeculativeJIT::compilePeepHoleObjectToObjectOrOtherEquality(Edge leftChild, Edge rightChild, Node* branchNode)
{
    BasicBlock* taken = branchNode->branchData()->taken.block;
    BasicBlock* notTaken = branchNode->branchData()->notTaken.block;
    
    SpeculateCellOperand op1(this, leftChild);
    JSValueOperand op2(this, rightChild, ManualOperandSpeculation);
    GPRTemporary result(this);
    
    GPRReg op1GPR = op1.gpr();
    GPRReg op2GPR = op2.gpr();
    GPRReg resultGPR = result.gpr();
    
    bool masqueradesAsUndefinedWatchpointSetValid = 
        masqueradesAsUndefinedWatchpointSetIsStillValid();

    if (masqueradesAsUndefinedWatchpointSetValid) {
        DFG_TYPE_CHECK(
            JSValueSource(op1GPR), leftChild, SpecObject, branchIfNotObject(op1GPR));
    } else {
        DFG_TYPE_CHECK(
            JSValueSource(op1GPR), leftChild, SpecObject, branchIfNotObject(op1GPR));
        speculationCheck(BadType, JSValueSource(op1GPR), leftChild,
            branchTest8(
                NonZero,
                Address(op1GPR, JSCell::typeInfoFlagsOffset()),
                TrustedImm32(MasqueradesAsUndefined)));
    }

    // It seems that most of the time when programs do a == b where b may be either null/undefined
    // or an object, b is usually an object. Balance the branches to make that case fast.
    Jump rightNotCell = branchIfNotCell(op2GPR);
    
    // We know that within this branch, rightChild must be a cell. 
    if (masqueradesAsUndefinedWatchpointSetValid) {
        DFG_TYPE_CHECK(
            JSValueSource(op2GPR), rightChild, (~SpecCellCheck) | SpecObject, branchIfNotObject(op2GPR));
    } else {
        DFG_TYPE_CHECK(
            JSValueSource(op2GPR), rightChild, (~SpecCellCheck) | SpecObject, branchIfNotObject(op2GPR));
        speculationCheck(BadType, JSValueSource(op2GPR), rightChild,
            branchTest8(
                NonZero,
                Address(op2GPR, JSCell::typeInfoFlagsOffset()),
                TrustedImm32(MasqueradesAsUndefined)));
    }
    
    // At this point we know that we can perform a straight-forward equality comparison on pointer
    // values because both left and right are pointers to objects that have no special equality
    // protocols.
    branch64(Equal, op1GPR, op2GPR, taken);
    
    // We know that within this branch, rightChild must not be a cell. Check if that is enough to
    // prove that it is either null or undefined.
    if (!needsTypeCheck(rightChild, SpecCellCheck | SpecOther))
        rightNotCell.link(this);
    else {
        jump(notTaken, ForceJump);
        
        rightNotCell.link(this);
        and64(TrustedImm32(~JSValue::UndefinedTag), op2GPR, resultGPR);
        
        typeCheck(
            JSValueSource(op2GPR), rightChild, SpecCellCheck | SpecOther, branch64(
                NotEqual, resultGPR,
                TrustedImm64(JSValue::ValueNull)));
    }
    
    jump(notTaken);
}

void SpeculativeJIT::compileSymbolUntypedEquality(Node* node, Edge symbolEdge, Edge untypedEdge)
{
    SpeculateCellOperand symbol(this, symbolEdge);
    JSValueOperand untyped(this, untypedEdge);
    GPRTemporary result(this, Reuse, symbol, untyped);

    GPRReg symbolGPR = symbol.gpr();
    GPRReg untypedGPR = untyped.gpr();
    GPRReg resultGPR = result.gpr();

    speculateSymbol(symbolEdge, symbolGPR);

    // At this point we know that we can perform a straight-forward equality comparison on pointer
    // values because we are doing strict equality.
    compare64(Equal, symbolGPR, untypedGPR, resultGPR);
    unblessedBooleanResult(resultGPR, node);
}

void SpeculativeJIT::compileInt52Compare(Node* node, RelationalCondition condition)
{
    SpeculateWhicheverInt52Operand op1(this, node->child1());
    SpeculateWhicheverInt52Operand op2(this, node->child2(), op1);
    GPRTemporary result(this, Reuse, op1, op2);
    
    compare64(condition, op1.gpr(), op2.gpr(), result.gpr());
    
    // If we add a DataFormatBool, we should use it here.
    or32(TrustedImm32(JSValue::ValueFalse), result.gpr());
    jsValueResult(result.gpr(), m_currentNode, DataFormatJSBoolean);
}

void SpeculativeJIT::compilePeepHoleInt52Branch(Node* node, Node* branchNode, RelationalCondition condition)
{
    BasicBlock* taken = branchNode->branchData()->taken.block;
    BasicBlock* notTaken = branchNode->branchData()->notTaken.block;

    // The branch instruction will branch to the taken block.
    // If taken is next, switch taken with notTaken & invert the branch condition so we can fall through.
    if (taken == nextBlock()) {
        condition = invert(condition);
        BasicBlock* tmp = taken;
        taken = notTaken;
        notTaken = tmp;
    }
    
    SpeculateWhicheverInt52Operand op1(this, node->child1());
    SpeculateWhicheverInt52Operand op2(this, node->child2(), op1);
    
    branch64(condition, op1.gpr(), op2.gpr(), taken);
    jump(notTaken);
}

void SpeculativeJIT::compileCompareEqPtr(Node* node)
{
    JSValueOperand value(this, node->child1());
    GPRTemporary result(this);
    GPRReg valueGPR = value.gpr();
    GPRReg resultGPR = result.gpr();

    loadLinkableConstant(LinkableConstant(*this, node->cellOperand()->cell()), resultGPR);
    compare64(Equal, valueGPR, resultGPR, resultGPR);
    unblessedBooleanResult(resultGPR, node);
}

void SpeculativeJIT::compileToBooleanObjectOrOther(Edge nodeUse, bool invert)
{
    JSValueOperand value(this, nodeUse, ManualOperandSpeculation);
    GPRTemporary result(this);
    GPRReg valueGPR = value.gpr();
    GPRReg resultGPR = result.gpr();
    GPRTemporary structure;
    GPRReg structureGPR = InvalidGPRReg;

    bool masqueradesAsUndefinedWatchpointSetValid =
        masqueradesAsUndefinedWatchpointSetIsStillValid();

    if (!masqueradesAsUndefinedWatchpointSetValid) {
        // The masquerades as undefined case will use the structure register, so allocate it here.
        // Do this at the top of the function to avoid branching around a register allocation.
        GPRTemporary realStructure(this);
        structure.adopt(realStructure);
        structureGPR = structure.gpr();
    }

    Jump notCell = branchIfNotCell(valueGPR);
    if (masqueradesAsUndefinedWatchpointSetValid) {
        DFG_TYPE_CHECK(
            JSValueSource(valueGPR), nodeUse, (~SpecCellCheck) | SpecObject, branchIfNotObject(valueGPR));
    } else {
        DFG_TYPE_CHECK(
            JSValueSource(valueGPR), nodeUse, (~SpecCellCheck) | SpecObject, branchIfNotObject(valueGPR));

        Jump isNotMasqueradesAsUndefined =
            branchTest8(
                Zero,
                Address(valueGPR, JSCell::typeInfoFlagsOffset()),
                TrustedImm32(MasqueradesAsUndefined));

        emitLoadStructure(valueGPR, structureGPR);
        speculationCheck(BadType, JSValueSource(valueGPR), nodeUse,
            branchLinkableConstant(
                Equal,
                Address(structureGPR, Structure::realmOffset()),
                LinkableConstant::globalObject(*this, m_currentNode)));

        isNotMasqueradesAsUndefined.link(this);
    }
    move(invert ? TrustedImm32(JSValue::ValueFalse) : TrustedImm32(JSValue::ValueTrue), resultGPR);
    Jump done = jump();
    
    notCell.link(this);

    if (needsTypeCheck(nodeUse, SpecCellCheck | SpecOther)) {
        and64(TrustedImm32(~JSValue::UndefinedTag), valueGPR, resultGPR);
        typeCheck(
            JSValueSource(valueGPR), nodeUse, SpecCellCheck | SpecOther, branch64(
                NotEqual,
                resultGPR, 
                TrustedImm64(JSValue::ValueNull)));
    }
    move(invert ? TrustedImm32(JSValue::ValueTrue) : TrustedImm32(JSValue::ValueFalse), resultGPR);
    
    done.link(this);
    
    jsValueResult(resultGPR, m_currentNode, DataFormatJSBoolean);
}

void SpeculativeJIT::compileToBoolean(Node* node, bool invert)
{
    switch (node->child1().useKind()) {
    case ObjectOrOtherUse: {
        compileToBooleanObjectOrOther(node->child1(), invert);
        return;
    }
        
    case Int32Use: {
        SpeculateInt32Operand value(this, node->child1());
        GPRTemporary result(this, Reuse, value);
        compare32(invert ? Equal : NotEqual, value.gpr(), TrustedImm32(0), result.gpr());
        or32(TrustedImm32(JSValue::ValueFalse), result.gpr());
        jsValueResult(result.gpr(), node, DataFormatJSBoolean);
        return;
    }
        
    case DoubleRepUse: {
        SpeculateDoubleOperand value(this, node->child1());
        FPRTemporary scratch(this);
        GPRTemporary result(this);

        FPRReg valueFPR = value.fpr();
        FPRReg scratchFPR = scratch.fpr();
        GPRReg resultGPR = result.gpr();

        moveZeroToDouble(scratchFPR);
        compareDouble(invert ? DoubleEqualOrUnordered : DoubleNotEqualAndOrdered, valueFPR, scratchFPR, resultGPR);
        or32(TrustedImm32(JSValue::ValueFalse), resultGPR);
        jsValueResult(resultGPR, node, DataFormatJSBoolean);
        return;
    }
    
    case BooleanUse:
    case KnownBooleanUse: {
        if (!needsTypeCheck(node->child1(), SpecBoolean)) {
            SpeculateBooleanOperand value(this, node->child1());
            GPRTemporary result(this, Reuse, value);
            
            if (invert)
                xor32(TrustedImm32(1), value.gpr(), result.gpr());
            else
                move(value.gpr(), result.gpr());
            
            jsValueResult(result.gpr(), node, DataFormatJSBoolean);
            return;
        }
        
        JSValueOperand value(this, node->child1(), ManualOperandSpeculation);
        GPRTemporary result(this); // FIXME: We could reuse, but on speculation fail would need recovery to restore tag (akin to add).

        GPRReg valueGPR = value.gpr();
        GPRReg resultGPR = result.gpr();

        xor64(TrustedImm32(JSValue::ValueFalse), valueGPR, resultGPR);
        typeCheck(
            JSValueSource(valueGPR), node->child1(), SpecBoolean, branchTest64(
                NonZero, resultGPR, TrustedImm32(static_cast<int32_t>(~1))));
        xor64(invert ? TrustedImm32(JSValue::ValueTrue) : TrustedImm32(JSValue::ValueFalse), resultGPR);
        
        // If we add a DataFormatBool, we should use it here.
        jsValueResult(resultGPR, node, DataFormatJSBoolean);
        return;
    }
        
    case UntypedUse: {
        JSValueOperand arg1(this, node->child1());
        GPRTemporary result(this);
    
        GPRReg arg1GPR = arg1.gpr();
        GPRReg resultGPR = result.gpr();

        FPRTemporary valueFPR(this);
        FPRTemporary tempFPR(this);

        bool shouldCheckMasqueradesAsUndefined = !masqueradesAsUndefinedWatchpointSetIsStillValid();
        JSGlobalObject* globalObject = m_graph.globalObjectFor(node->origin.semantic);
        std::optional<GPRTemporary> scratch;
        GPRReg scratchGPR = InvalidGPRReg;
        if (shouldCheckMasqueradesAsUndefined) {
            scratch.emplace(this);
            scratchGPR = scratch->gpr();
        }
        emitConvertValueToBoolean(vm(), arg1GPR, resultGPR, scratchGPR, valueFPR.fpr(), tempFPR.fpr(), shouldCheckMasqueradesAsUndefined, globalObject, invert);
        or32(TrustedImm32(JSValue::ValueFalse), resultGPR);
        jsValueResult(resultGPR, node, DataFormatJSBoolean);
        return;
    }
    case StringUse:
        compileToBooleanString(node, invert);
        return;

    case StringOrOtherUse:
        compileToBooleanStringOrOther(node, invert);
        return;

    default:
        DFG_CRASH(m_graph, node, "Bad use kind"_s);
        break;
    }
}

void SpeculativeJIT::emitObjectOrOtherBranch(Edge nodeUse, BasicBlock* taken, BasicBlock* notTaken)
{
    JSValueOperand value(this, nodeUse, ManualOperandSpeculation);
    GPRTemporary scratch(this);
    GPRTemporary structure;
    GPRReg valueGPR = value.gpr();
    GPRReg scratchGPR = scratch.gpr();
    GPRReg structureGPR = InvalidGPRReg;

    bool objectMayMasqueradeAsUndefined = !masqueradesAsUndefinedWatchpointSetIsStillValid();
    if (objectMayMasqueradeAsUndefined) {
        GPRTemporary realStructure(this);
        structure.adopt(realStructure);
        structureGPR = structure.gpr();
    }

    Jump notCell = branchIfNotCell(valueGPR);
    if (!objectMayMasqueradeAsUndefined) {
        DFG_TYPE_CHECK(
            JSValueSource(valueGPR), nodeUse, (~SpecCellCheck) | SpecObject, branchIfNotObject(valueGPR));
    } else {
        DFG_TYPE_CHECK(
            JSValueSource(valueGPR), nodeUse, (~SpecCellCheck) | SpecObject, branchIfNotObject(valueGPR));

        Jump isNotMasqueradesAsUndefined = branchTest8(
            Zero,
            Address(valueGPR, JSCell::typeInfoFlagsOffset()),
            TrustedImm32(MasqueradesAsUndefined));

        emitLoadStructure(valueGPR, structureGPR);
        speculationCheck(BadType, JSValueSource(valueGPR), nodeUse,
            branchLinkableConstant(
                Equal,
                Address(structureGPR, Structure::realmOffset()),
                LinkableConstant::globalObject(*this, m_currentNode)));

        isNotMasqueradesAsUndefined.link(this);
    }
    jump(taken, ForceJump);
    
    notCell.link(this);
    
    if (needsTypeCheck(nodeUse, SpecCellCheck | SpecOther)) {
        and64(TrustedImm32(~JSValue::UndefinedTag), valueGPR, scratchGPR);
        typeCheck(
            JSValueSource(valueGPR), nodeUse, SpecCellCheck | SpecOther, branch64(
                NotEqual, scratchGPR, TrustedImm64(JSValue::ValueNull)));
    }
    jump(notTaken);
    
    noResult(m_currentNode);
}

void SpeculativeJIT::emitUntypedBranch(Edge nodeUse, BasicBlock* taken, BasicBlock* notTaken)
{
    // Implements the following control flow structure, inspired by branchIfValue():
    // if (value is cell) {
    //     if (value is string or value is HeapBigInt)
    //         result = !!value->length
    //     else {
    //         do evil things for masquerades-as-undefined
    //         result = true
    //     }
    // } else if (value is Boolean) {
    //     result = value == jsTrue
    // } else if (value is int32) {
    //     result = !!unboxInt32(value)
    // } else if (value is number) {
    //     result = !!unboxDouble(value)
    // } else {
    //     result = false
    // }
    JSValueOperand value(this, nodeUse, ManualOperandSpeculation);
    GPRReg valueGPR = value.gpr();
    GPRTemporary temp1(this);
    GPRTemporary temp2(this);
    FPRTemporary fprValue(this);
    FPRTemporary fprTemp(this);

    GPRReg temp1GPR = temp1.gpr();
    GPRReg temp2GPR = temp2.gpr();
    FPRReg valueFPR = fprValue.fpr();
    FPRReg tempFPR = fprTemp.fpr();

    if (needsTypeCheck(nodeUse, ~SpecCell)) {
        bool isDefinitelyCell = !needsTypeCheck(nodeUse, SpecCell);
        Jump skipCellCase;
        if (!isDefinitelyCell)
            skipCellCase = branchIfNotCell(valueGPR);

        if (needsTypeCheck(nodeUse, ~SpecString)) {
            bool isDefinitelyString = !needsTypeCheck(nodeUse, SpecString | ~SpecCellCheck);
            Jump skipStringCase;
            if (!isDefinitelyString)
                skipStringCase = branchIfNotString(valueGPR);

            branchLinkableConstant(Equal, valueGPR, LinkableConstant(*this, jsEmptyString(vm())), notTaken);
            jump(taken, ForceJump);

            if (!isDefinitelyString)
                skipStringCase.link(this);
        }

        if (needsTypeCheck(nodeUse, ~SpecHeapBigInt)) {
            bool isDefinitelyHeapBigInt = !needsTypeCheck(nodeUse, SpecHeapBigInt | ~SpecCellCheck);
            Jump skipHeapBigIntCase;
            if (!isDefinitelyHeapBigInt)
                skipHeapBigIntCase = branchIfNotHeapBigInt(valueGPR);

            branchTest32(NonZero, Address(valueGPR, JSBigInt::offsetOfLength()), taken);
            jump(notTaken, ForceJump);

            if (!isDefinitelyHeapBigInt)
                skipHeapBigIntCase.link(this);
        }

        bool shouldCheckMasqueradesAsUndefined = !masqueradesAsUndefinedWatchpointSetIsStillValid();
        if (shouldCheckMasqueradesAsUndefined) {
            branchTest8(Zero, Address(valueGPR, JSCell::typeInfoFlagsOffset()), TrustedImm32(MasqueradesAsUndefined), taken);
            emitLoadStructure(valueGPR, temp1GPR);
            loadLinkableConstant(LinkableConstant::globalObject(*this, m_currentNode), temp2GPR);
            branchPtr(NotEqual, Address(temp1GPR, Structure::realmOffset()), temp2GPR, taken);
            jump(notTaken, ForceJump);
        } else
            jump(taken, ForceJump);

        if (!isDefinitelyCell)
            skipCellCase.link(this);
    }

    if (needsTypeCheck(nodeUse, ~SpecBoolean)) {
        branch64(Equal, valueGPR, TrustedImm64(JSValue::encode(jsBoolean(false))), notTaken);
        branch64(Equal, valueGPR, TrustedImm64(JSValue::encode(jsBoolean(true))), taken);
    }

    if (needsTypeCheck(nodeUse, ~SpecInt32Only)) {
        branch64(Above, valueGPR, GPRInfo::numberTagRegister, taken);
        branch64(Equal, valueGPR, GPRInfo::numberTagRegister, notTaken);
    }

    if (needsTypeCheck(nodeUse, ~SpecFullDouble)) {
        bool isDefinitelyDouble = !needsTypeCheck(nodeUse, SpecCell | SpecBoolean | SpecInt32Only | SpecFullDouble);
        Jump skipDoubleCase;
        if (!isDefinitelyDouble)
            skipDoubleCase = branchIfNotNumber(valueGPR);

        unboxDouble(valueGPR, temp1GPR, valueFPR);
        branchDoubleZeroOrNaN(valueFPR, tempFPR, notTaken);
        jump(taken, ForceJump);

        if (!isDefinitelyDouble)
            skipDoubleCase.link(this);
    }

    jump(notTaken);

    value.use();
    noResult(m_currentNode, UseChildrenCalledExplicitly);
    return;
}

void SpeculativeJIT::emitBranch(Node* node)
{
    BasicBlock* taken = node->branchData()->taken.block;
    BasicBlock* notTaken = node->branchData()->notTaken.block;
    
    switch (node->child1().useKind()) {
    case ObjectOrOtherUse: {
        emitObjectOrOtherBranch(node->child1(), taken, notTaken);
        return;
    }
        
    case Int32Use: {
        ResultCondition condition = NonZero;

        if (taken == nextBlock()) {
            condition = Zero;
            BasicBlock* tmp = taken;
            taken = notTaken;
            notTaken = tmp;
        }

        SpeculateInt32Operand value(this, node->child1());
        branchTest32(condition, value.gpr(), taken);
        jump(notTaken);

        noResult(node);
        return;
    }
    case DoubleRepUse: {
        SpeculateDoubleOperand value(this, node->child1());
        FPRTemporary scratch(this);
        branchDoubleNonZero(value.fpr(), scratch.fpr(), taken);
        jump(notTaken);
        
        noResult(node);
        return;
    }

    case StringUse: {
        emitStringBranch(node->child1(), taken, notTaken);
        return;
    }

    case StringOrOtherUse: {
        emitStringOrOtherBranch(node->child1(), taken, notTaken);
        return;
    }

    case BooleanUse:
    case KnownBooleanUse: {
        JSValueOperand value(this, node->child1(), ManualOperandSpeculation);
        GPRReg valueGPR = value.gpr();

        if (!needsTypeCheck(node->child1(), SpecBoolean)) {
            ResultCondition condition = NonZero;

            if (taken == nextBlock()) {
                condition = Zero;
                BasicBlock* tmp = taken;
                taken = notTaken;
                notTaken = tmp;
            }

            branchTest32(condition, valueGPR, TrustedImm32(true), taken);
            jump(notTaken);
        } else {
            branch64(Equal, valueGPR, TrustedImm64(JSValue::encode(jsBoolean(false))), notTaken);
            branch64(Equal, valueGPR, TrustedImm64(JSValue::encode(jsBoolean(true))), taken);

            typeCheck(JSValueSource(valueGPR), node->child1(), SpecBoolean, jump());
        }
        value.use();
        noResult(node, UseChildrenCalledExplicitly);
        return;
    }

    case UntypedUse: {
        emitUntypedBranch(node->child1(), taken, notTaken);
        return;
    }
        
    default:
        DFG_CRASH(m_graph, m_currentNode, "Bad use kind"_s);
    }
}

template<typename MapOrSet>
void SpeculativeJIT::compileMapGetImpl(Node* node)
{
    constexpr bool isMapObjectUse = std::same_as<MapOrSet, JSMap>;

    SpeculateCellOperand map(this, node->child1());
    JSValueOperand key(this, node->child2(), ManualOperandSpeculation);
    SpeculateInt32Operand hash(this, node->child3());

    GPRTemporary mapStorageOrData(this);
    GPRTemporary bucketIndexOrDeletedValue(this);
    GPRTemporary bucketCount(this);

    GPRTemporary entryKeySlot(this);
    GPRTemporary entryKeyIndex(this);
    GPRTemporary entryKey(this);

    GPRReg mapGPR = map.gpr();
    GPRReg keyGPR = key.gpr();
    GPRReg hashGPR = hash.gpr();

    GPRReg mapStorageOrDataGPR = mapStorageOrData.gpr();
    GPRReg bucketIndexOrDeletedValueGPR = bucketIndexOrDeletedValue.gpr();
    GPRReg bucketCountGPR = bucketCount.gpr();

    GPRReg entryKeySlotGPR = entryKeySlot.gpr();
    GPRReg entryKeyIndexGPR = entryKeyIndex.gpr();
    GPRReg entryKeyGPR = entryKey.gpr();

    if constexpr (isMapObjectUse)
        speculateMapObject(node->child1(), mapGPR);
    else
        speculateSetObject(node->child1(), mapGPR);

    if (node->child2().useKind() != UntypedUse)
        speculate(node, node->child2());

    JumpList notPresentInTable;
    JIT_COMMENT(*this, "Get the JSCellButterfly first.");
    loadPtr(Address(mapGPR, MapOrSet::offsetOfStorage()), mapStorageOrDataGPR);
    notPresentInTable.append(branchTestPtr(Zero, mapStorageOrDataGPR));

    JIT_COMMENT(*this, "Compute the bucketCount = Capacity and bucketIndex = hashTableStartIndex + (hash & bucketCount - 1).");
    addPtr(TrustedImm32(JSCellButterfly::offsetOfData()), mapStorageOrDataGPR);
    load32(Address(mapStorageOrDataGPR, MapOrSet::Helper::capacityIndex() * sizeof(uint64_t)), bucketCountGPR);
    sub32(bucketCountGPR, TrustedImm32(1), bucketIndexOrDeletedValueGPR);
    and32(hashGPR, bucketIndexOrDeletedValueGPR);
    add32(TrustedImm32(MapOrSet::Helper::hashTableStartIndex()), bucketIndexOrDeletedValueGPR);

    JIT_COMMENT(*this, "Get the entryKeyIndex JSValue.");
    loadValue(BaseIndex(mapStorageOrDataGPR, bucketIndexOrDeletedValueGPR, TimesEight), entryKeyIndexGPR);
    loadLinkableConstant(LinkableConstant(*this, vm().orderedHashTableDeletedValue()), bucketIndexOrDeletedValueGPR);

    JIT_COMMENT(*this, "Try to find the matched entryKey in the chain located in the bucketIndex.");
    Label loop = label();
    JumpList done;
    JumpList slowPathCases;
    JumpList loopAround;
    notPresentInTable.append(branchIfEmpty(entryKeyIndexGPR));

    JIT_COMMENT(*this, "Get the entryKey JSValue.");
    zeroExtend32ToWord(entryKeyIndexGPR, entryKeyIndexGPR);
    getEffectiveAddress(BaseIndex(mapStorageOrDataGPR, entryKeyIndexGPR, TimesEight), entryKeySlotGPR);
    loadValue(Address(entryKeySlotGPR), entryKeyGPR);

    JIT_COMMENT(*this, "Check wether the current entryKey is a deleted one.");
    loopAround.append(branch64(Equal, entryKeyGPR, bucketIndexOrDeletedValueGPR));

    JIT_COMMENT(*this, "Now the current entryKey is not a deleted value. Then check whether it matches the target key.");
    switch (node->child2().useKind()) {
    case BooleanUse:
    case Int32Use:
    case SymbolUse:
    case ObjectUse: {
        done.append(branch64(Equal, entryKeyGPR, keyGPR));
        break;
    }
    case CellUse: {
        // Currently, Cell covers Object, String, Symbol, HeapBigInt, CellOther. See the definition of `SpecCell`.
        // Since CellOther should not be used in JSMap/JSSet, here we don't check CellOther.

        // This check covers the case whether the target key and entryKey are the equivalent Cells, Objects or Symbols.
        done.append(branch64(Equal, entryKeyGPR, keyGPR));
        loopAround.append(branchIfNotCell(entryKeyGPR));

        // The following checks cover String and HeapBigInt.
        // if (entryKey.isString()) {
        //     if (key.isString())
        //         => slow path
        //     continue;
        // } else if (entryKey.isHeapBigInt()) {
        //     if (key.isHeapBigInt())
        //         => slow path
        //     continue;
        // } else
        //     continue; <-- This is the case for the unmatched pairs in the type set {Object, Symbol}.
        auto entryKeyIsString = branchIfString(entryKeyGPR);
        loopAround.append(branchIfNotHeapBigInt(entryKeyGPR));

        // entryKey is HeapBigInt.
        slowPathCases.append(branchIfHeapBigInt(keyGPR));
        loopAround.append(jump());

        // entryKey is String.
        entryKeyIsString.link(this);
        loopAround.append(branchIfNotString(keyGPR));
        slowPathCases.append(jump());
        break;
    }
    case StringUse: {
        done.append(branch64(Equal, entryKeyGPR, keyGPR));
        loopAround.append(branchIfNotCell(entryKeyGPR));

        // entryKey is Cell here.
        loopAround.append(branchIfNotString(entryKeyGPR));
        slowPathCases.append(jump());
        break;
    }
    case HeapBigIntUse: {
        done.append(branch64(Equal, entryKeyGPR, keyGPR));
        loopAround.append(branchIfNotCell(entryKeyGPR));

        // entryKey is Cell here.
        loopAround.append(branchIfNotHeapBigInt(entryKeyGPR));
        slowPathCases.append(jump());
        break;
    }
    case UntypedUse: {
        done.append(branch64(Equal, entryKeyGPR, keyGPR));
        // The input key and entryKey are already normalized. So if 64-bit compare fails
        // and one is not a cell, they're definitely not equal.
        loopAround.append(branchIfNotCell(entryKeyGPR));

        // entryKey is Cell here.
        loopAround.append(branchIfNotCell(key.gpr()));
        // Both are Cell here.
        auto bucketIsString = branchIfString(entryKeyGPR);
        // entryKey is not String here.
        loopAround.append(branchIfNotHeapBigInt(entryKeyGPR));
        // entryKey is HeapBigInt here.
        slowPathCases.append(branchIfHeapBigInt(keyGPR));
        loopAround.append(jump());
        // entryKey is String here.
        bucketIsString.link(this);
        loopAround.append(branchIfNotString(keyGPR));
        slowPathCases.append(jump());
        break;
    }
    default:
        RELEASE_ASSERT_NOT_REACHED();
    }

    JIT_COMMENT(*this, "The current entryKey doesn't match the target key. Then, get the next entry in the chain and continue.");
    loopAround.link(this);
    loadValue(Address(entryKeySlotGPR, MapOrSet::Helper::ChainOffset * sizeof(EncodedJSValue)), entryKeyIndexGPR);
    jump().linkTo(loop, this);

    if (!slowPathCases.empty()) {
        JIT_COMMENT(*this, "The slow path should call the operation.");
        slowPathCases.link(this);
        auto operation = std::same_as<MapOrSet, JSMap> ? operationMapGet : operationSetGet;
        callOperationWithSilentSpill(operation, entryKeySlotGPR, LinkableConstant::globalObject(*this, node), mapGPR, keyGPR, hashGPR);
        done.append(jump());
    }

    JIT_COMMENT(*this, "Didn't find a matched entryKey.");
    notPresentInTable.link(this);
    move(TrustedImmPtr(nullptr), entryKeySlotGPR);

    JIT_COMMENT(*this, "Done, either found or not found.");
    done.link(this);
    storageResult(entryKeySlotGPR, node);
}

void SpeculativeJIT::compileMapGet(Node* node)
{
    if (node->child1().useKind() == MapObjectUse)
        compileMapGetImpl<JSMap>(node);
    else if (node->child1().useKind() == SetObjectUse)
        compileMapGetImpl<JSSet>(node);
    else
        RELEASE_ASSERT_NOT_REACHED();
}

void SpeculativeJIT::compileGetByVal(Node* node, NOESCAPE const ScopedLambda<std::tuple<GPRReg, DataFormat>(DataFormat preferredFormat, bool needsFlush)>& prefix)
{
    switch (node->arrayMode().type()) {
    case Array::AnyTypedArray:
    case Array::ForceExit:
    case Array::SelectUsingArguments:
    case Array::SelectUsingPredictions:
    case Array::Unprofiled:
        DFG_CRASH(m_graph, node, "Bad array mode type"_s);
        break;
    case Array::Undecided: {
        SpeculateStrictInt32Operand index(this, m_graph.varArgChild(node, 1));
        GPRReg indexGPR = index.gpr();

        GPRReg resultGPR = InvalidGPRReg;
        constexpr bool needsFlush = false;
        std::tie(resultGPR, std::ignore) = prefix(DataFormatJS, needsFlush);

        speculationCheck(OutOfBounds, JSValueSource(), node, branch32(LessThan, indexGPR, TrustedImm32(0)));

        move(TrustedImm64(JSValue::ValueUndefined), resultGPR);

        jsValueResult(resultGPR, node);
        break;
    }
    case Array::BigInt64Array:
    case Array::BigUint64Array:
    case Array::Generic: {
        if (m_graph.m_slowGetByVal.contains(node)) {
            if (m_graph.varArgChild(node, 0).useKind() == ObjectUse) {
                if (m_graph.varArgChild(node, 1).useKind() == StringUse) {
                    compileGetByValForObjectWithString(node, prefix);
                    return;
                }

                if (m_graph.varArgChild(node, 1).useKind() == SymbolUse) {
                    compileGetByValForObjectWithSymbol(node, prefix);
                    return;
                }
            }

            JSValueOperand base(this, m_graph.varArgChild(node, 0));
            JSValueOperand property(this, m_graph.varArgChild(node, 1));
            GPRReg baseGPR = base.gpr();
            GPRReg propertyGPR = property.gpr();

            constexpr bool needsFlush = true;
            auto [resultGPR, dataFormat] = prefix(DataFormatJS, needsFlush);
            callOperation(operationGetByValGeneric, resultGPR, LinkableConstant::globalObject(*this, node), baseGPR, propertyGPR);
            jsValueResult(resultGPR, node);
            return;
        }

        JSValueOperand base(this, m_graph.varArgChild(node, 0), ManualOperandSpeculation);
        JSValueOperand property(this, m_graph.varArgChild(node, 1), ManualOperandSpeculation);
        GPRReg baseGPR = base.gpr();
        GPRReg propertyGPR = property.gpr();

        speculate(node, m_graph.varArgChild(node, 0));
        speculate(node, m_graph.varArgChild(node, 1));

        constexpr bool needsFlush = true;
        auto [resultGPR, dataFormat] = prefix(DataFormatJS, needsFlush);

        CodeOrigin codeOrigin = node->origin.semantic;
        CallSiteIndex callSite = recordCallSiteAndGenerateExceptionHandlingOSRExitIfNeeded(codeOrigin, m_stream.size());
        RegisterSet usedRegisters = this->usedRegisters();

        auto [ propertyCache, propertyCacheConstant ] = addPropertyInlineCache();
        shuffleRegisters<GPRReg, 2>(
            {
                baseGPR,
                propertyGPR,
            },
            {
                BaselineJITRegisters::GetByVal::baseGPR,
                BaselineJITRegisters::GetByVal::propertyGPR,
            });
        addPtr(TrustedImm32(JITData::offsetOfDummyArrayProfile()), GPRInfo::jitDataRegister, BaselineJITRegisters::GetByVal::profileGPR);
        JITGetByValGenerator gen(
            codeBlock(), propertyCache, JITType::DFGJIT, codeOrigin, callSite, AccessType::GetByVal, usedRegisters,
            BaselineJITRegisters::GetByVal::baseGPR, BaselineJITRegisters::GetByVal::propertyGPR, resultGPR, BaselineJITRegisters::GetByVal::profileGPR, BaselineJITRegisters::GetByVal::propertyCacheGPR);
        JumpList slowCases;
        if (!m_state.forNode(m_graph.varArgChild(node, 0)).isType(SpecCell))
            slowCases.append(branchIfNotCell(BaselineJITRegisters::GetByVal::baseGPR));

        WTF::visit([&](auto* propertyCache) {
            if (m_state.forNode(m_graph.varArgChild(node, 1)).isType(SpecString))
                propertyCache->propertyIsString = true;
            else if (m_state.forNode(m_graph.varArgChild(node, 1)).isType(SpecInt32Only))
                propertyCache->propertyIsInt32 = true;
            else if (m_state.forNode(m_graph.varArgChild(node, 1)).isType(SpecSymbol))
                propertyCache->propertyIsSymbol = true;
        }, propertyCache);

        loadPropertyInlineCache(propertyCacheConstant, BaselineJITRegisters::GetByVal::propertyCacheGPR);
        gen.generateDataICFastPath(*this);
        auto slowPath = slowPathICCall(
            slowCases, this, propertyCacheConstant, BaselineJITRegisters::GetByVal::propertyCacheGPR, Address(BaselineJITRegisters::GetByVal::propertyCacheGPR, HandlerPropertyInlineCache::offsetOfSlowOperation()), operationGetByValOptimize,
            resultGPR, BaselineJITRegisters::GetByVal::baseGPR, BaselineJITRegisters::GetByVal::propertyGPR, BaselineJITRegisters::GetByVal::propertyCacheGPR, BaselineJITRegisters::GetByVal::profileGPR);

        addGetByVal(gen, slowPath.get());
        addSlowPathGenerator(WTF::move(slowPath));
        jsValueResult(resultGPR, node);
        break;
    }
    case Array::Int32:
    case Array::Contiguous: {
        if (node->arrayMode().isInBounds()) {
            SpeculateStrictInt32Operand property(this, m_graph.varArgChild(node, 1));
            StorageOperand storage(this, m_graph.varArgChild(node, 2));

            GPRReg propertyReg = property.gpr();
            GPRReg storageReg = storage.gpr();

            if (!m_compileOkay)
                return;

            GPRReg resultGPR = InvalidGPRReg;
            DataFormat format;
            constexpr bool needsFlush = false;
            std::tie(resultGPR, format) = prefix(node->arrayMode().type() == Array::Int32 ? DataFormatJSInt32 : DataFormatJS, needsFlush);
            GPRReg result = resultGPR;

            speculationCheck(OutOfBounds, JSValueSource(), nullptr, branch32(AboveOrEqual, propertyReg, Address(storageReg, Butterfly::offsetOfPublicLength())));

            load64(BaseIndex(storageReg, propertyReg, TimesEight), result);
            if (node->arrayMode().isInBoundsSaneChain()) {
                ASSERT(node->arrayMode().type() == Array::Contiguous);
                Jump notHole = branchIfNotEmpty(result);
                move(TrustedImm64(JSValue::encode(jsUndefined())), result);
                notHole.link(this);
            } else {
                speculationCheck(
                    LoadFromHole, JSValueSource(), nullptr,
                    branchIfEmpty(result));
            }
            jsValueResult(result, node, format);
            break;
        }

        SpeculateCellOperand base(this, m_graph.varArgChild(node, 0));
        SpeculateStrictInt32Operand property(this, m_graph.varArgChild(node, 1));
        StorageOperand storage(this, m_graph.varArgChild(node, 2));

        GPRReg baseReg = base.gpr();
        GPRReg propertyReg = property.gpr();
        GPRReg storageReg = storage.gpr();

        if (!m_compileOkay)
            return;

        GPRReg resultGPR = InvalidGPRReg;
        constexpr bool needsFlush = false;
        std::tie(resultGPR, std::ignore) = prefix(DataFormatJS, needsFlush);
        GPRReg resultReg = resultGPR;

        JumpList slowCases;

        slowCases.append(branch32(AboveOrEqual, propertyReg, Address(storageReg, Butterfly::offsetOfPublicLength())));

        load64(BaseIndex(storageReg, propertyReg, TimesEight), resultReg);

        if (node->arrayMode().isOutOfBoundsSaneChain()) {
            auto done = branchIfNotEmpty(resultReg);
            slowCases.link(this);
            speculationCheck(NegativeIndex, JSValueSource(), nullptr, branch32(LessThan, propertyReg, TrustedImm32(0)));
            move(TrustedImm64(JSValue::encode(jsUndefined())), resultReg);
            done.link(this);
        } else {
            slowCases.append(branchIfEmpty(resultReg));
            addSlowPathGenerator(
                slowPathCall(
                    slowCases, this, operationGetByValObjectInt,
                    resultReg, LinkableConstant::globalObject(*this, node), baseReg, propertyReg));
        }


        jsValueResult(resultReg, node);
        break;
    }

    case Array::Double: {
        if (node->arrayMode().isInBounds()) {
            SpeculateStrictInt32Operand property(this, m_graph.varArgChild(node, 1));
            StorageOperand storage(this, m_graph.varArgChild(node, 2));

            GPRReg propertyReg = property.gpr();
            GPRReg storageReg = storage.gpr();

            if (!m_compileOkay)
                return;

            FPRTemporary result(this);
            FPRReg resultReg = result.fpr();

            GPRReg resultGPR = InvalidGPRReg;
            DataFormat format;
            constexpr bool needsFlush = false;
            std::tie(resultGPR, format) = prefix(DataFormatDouble, needsFlush);

            speculationCheck(OutOfBounds, JSValueSource(), nullptr, branch32(AboveOrEqual, propertyReg, Address(storageReg, Butterfly::offsetOfPublicLength())));

            loadDouble(BaseIndex(storageReg, propertyReg, TimesEight), resultReg);
            if (!node->arrayMode().isInBoundsSaneChain())
                speculationCheck(LoadFromHole, JSValueSource(), nullptr, branchIfNaN(resultReg));
            if (format == DataFormatJS) {
                boxDouble(resultReg, resultGPR);
                jsValueResult(resultGPR, node);
            } else {
                ASSERT(format == DataFormatDouble && resultGPR == InvalidGPRReg);
                doubleResult(resultReg, node);
            }
            break;
        }

        SpeculateCellOperand base(this, m_graph.varArgChild(node, 0));
        SpeculateStrictInt32Operand property(this, m_graph.varArgChild(node, 1));
        StorageOperand storage(this, m_graph.varArgChild(node, 2));

        GPRReg baseReg = base.gpr();
        GPRReg propertyReg = property.gpr();
        GPRReg storageReg = storage.gpr();

        if (!m_compileOkay)
            return;

        FPRTemporary temp(this);
        FPRReg tempReg = temp.fpr();

        GPRReg resultGPR = InvalidGPRReg;
        DataFormat format;
        constexpr bool needsFlush = false;
        std::tie(resultGPR, format) = prefix(node->hasDoubleResult() ? DataFormatDouble : DataFormatJS, needsFlush);

        JumpList slowCases;

        slowCases.append(branch32(AboveOrEqual, propertyReg, Address(storageReg, Butterfly::offsetOfPublicLength())));

        loadDouble(BaseIndex(storageReg, propertyReg, TimesEight), tempReg);
        if (node->arrayMode().isOutOfBoundsSaneChain()) {
            if (format == DataFormatDouble) {
                auto done = jump();
                slowCases.link(this);
                speculationCheck(NegativeIndex, JSValueSource(), nullptr, branch32(LessThan, propertyReg, TrustedImm32(0)));
                move64ToDouble(TrustedImm64(std::bit_cast<uint64_t>(PNaN)), tempReg);
                done.link(this);
                ASSERT(resultGPR == InvalidGPRReg);
                doubleResult(tempReg, node);
            } else {
                slowCases.append(branchIfNaN(tempReg));
                boxDouble(tempReg, resultGPR);
                auto done = jump();
                slowCases.link(this);
                speculationCheck(NegativeIndex, JSValueSource(), nullptr, branch32(LessThan, propertyReg, TrustedImm32(0)));
                move(TrustedImm64(JSValue::encode(jsUndefined())), resultGPR);
                done.link(this);
                jsValueResult(resultGPR, node);
            }
        } else {
            slowCases.append(branchIfNaN(tempReg));
            boxDouble(tempReg, resultGPR);
            addSlowPathGenerator(
                slowPathCall(
                    slowCases, this, operationGetByValObjectInt,
                    resultGPR, LinkableConstant::globalObject(*this, node), baseReg, propertyReg));
            jsValueResult(resultGPR, node);
        }

        break;
    }

    case Array::ArrayStorage:
    case Array::SlowPutArrayStorage: {
        if (node->arrayMode().isInBounds()) {
            SpeculateStrictInt32Operand property(this, m_graph.varArgChild(node, 1));
            StorageOperand storage(this, m_graph.varArgChild(node, 2));

            GPRReg propertyReg = property.gpr();
            GPRReg storageReg = storage.gpr();

            if (!m_compileOkay)
                return;

            GPRReg resultGPR = InvalidGPRReg;
            constexpr bool needsFlush = false;
            std::tie(resultGPR, std::ignore) = prefix(DataFormatJS, needsFlush);

            speculationCheck(OutOfBounds, JSValueSource(), nullptr, branch32(AboveOrEqual, propertyReg, Address(storageReg, ArrayStorage::vectorLengthOffset())));


            load64(BaseIndex(storageReg, propertyReg, TimesEight, ArrayStorage::vectorOffset()), resultGPR);
            speculationCheck(LoadFromHole, JSValueSource(), nullptr, branchIfEmpty(resultGPR));

            jsValueResult(resultGPR, node);
            break;
        }

        SpeculateCellOperand base(this, m_graph.varArgChild(node, 0));
        SpeculateStrictInt32Operand property(this, m_graph.varArgChild(node, 1));
        StorageOperand storage(this, m_graph.varArgChild(node, 2));

        GPRReg baseReg = base.gpr();
        GPRReg propertyReg = property.gpr();
        GPRReg storageReg = storage.gpr();

        if (!m_compileOkay)
            return;

        GPRReg resultGPR = InvalidGPRReg;
        constexpr bool needsFlush = false;
        std::tie(resultGPR, std::ignore) = prefix(DataFormatJS, needsFlush);
        GPRReg resultReg = resultGPR;

        JumpList slowCases;

        slowCases.append(branch32(AboveOrEqual, propertyReg, Address(storageReg, ArrayStorage::vectorLengthOffset())));

        load64(BaseIndex(storageReg, propertyReg, TimesEight, ArrayStorage::vectorOffset()), resultReg);
        slowCases.append(branchIfEmpty(resultReg));

        addSlowPathGenerator(
            slowPathCall(
                slowCases, this, operationGetByValArrayStorageInt,
                resultReg, LinkableConstant::globalObject(*this, node), baseReg, propertyReg));

        jsValueResult(resultReg, node);
        break;
    }
    case Array::String:
        compileGetByValOnString(node, prefix);
        break;
    case Array::DirectArguments:
        compileGetByValOnDirectArguments(node, prefix);
        break;
    case Array::ScopedArguments:
        compileGetByValOnScopedArguments(node, prefix);
        break;
    case Array::Int8Array:
    case Array::Int16Array:
    case Array::Int32Array:
    case Array::Uint8Array:
    case Array::Uint8ClampedArray:
    case Array::Uint16Array:
    case Array::Uint32Array:
    case Array::Float16Array:
    case Array::Float32Array:
    case Array::Float64Array: {
        TypedArrayType type = node->arrayMode().typedArrayType();
        if (isInt(type))
            compileGetByValOnIntTypedArray(node, type, prefix);
        else
            compileGetByValOnFloatTypedArray(node, type, prefix);
    } }
}

void SpeculativeJIT::compileRegExpTestInline(Node* node)
{
    RegExp* regExp = uncheckedDowncast<RegExp>(node->cellOperand2()->value());

    auto jitCodeBlock = regExp->getRegExpJITCodeBlockConcurrently();
    ASSERT(jitCodeBlock);
    auto inlineCodeStats8Bit = jitCodeBlock->get8BitInlineStats();

    ASSERT(!regExp->globalOrSticky());

    SpeculateCellOperand globalObject(this, node->child1());
    SpeculateCellOperand base(this, node->child2());

    GPRTemporary stringImpl(this);
    GPRTemporary stringData(this);
    GPRTemporary strLength(this);
    GPRTemporary output(this);
    GPRTemporary temp0(this);
    std::optional<GPRTemporary> temp1;

    GPRReg globalObjectGPR = globalObject.gpr();
    GPRReg baseGPR = base.gpr();
    GPRReg stringImplGPR = stringImpl.gpr();
    GPRReg stringDataGPR = stringData.gpr();
    GPRReg outputGPR = output.gpr();
    GPRReg strLengthGPR = strLength.gpr();
    GPRReg temp0GPR = temp0.gpr();
    GPRReg temp1GPR = InvalidGPRReg;

    if (inlineCodeStats8Bit.needsTemp2()) {
        temp1.emplace(this);
        temp1GPR = temp1->gpr();
    }

    speculateRegExpObject(node->child2(), baseGPR);

    JumpList slowCases;

    auto regExpTestInlineCase = [&](GPRReg argumentGPR, JumpList& slowCases) {
        loadPtr(Address(argumentGPR, JSString::offsetOfValue()), stringImplGPR);
        // If the string is a rope or 16 bit, we call the operation.
        slowCases.append(branchIfRopeStringImpl(stringImplGPR));
        slowCases.append(branchTest64(
            Zero,
            Address(stringImplGPR, StringImpl::stateOffset()),
            TrustedImm32(StringImpl::flagIs8Bit())));

        loadPtr(Address(stringImplGPR, StringImpl::dataOffset()), stringDataGPR);
        load32(Address(stringImplGPR, StringImpl::lengthMemoryOffset()), strLengthGPR);

        // Clobbering input registers is OK since we already called flushRegisters.
        // All slowCases jumps, except the JIT failure check below are already done.
        // The JIT failure is generated in the inlined code before we trash/reuse baseGPR (regT1).
        // The other registers needed for the slow paths are globalObjectGPR and argumentGPR, which are preserved for the inlined result.
        Yarr::YarrJITRegisters yarrRegisters;
        yarrRegisters.input = stringDataGPR;
        yarrRegisters.index = stringImplGPR;
        yarrRegisters.length = strLengthGPR;
        yarrRegisters.output = outputGPR;
        yarrRegisters.regT0 = temp0GPR;
        yarrRegisters.regT1 = baseGPR;
        if (inlineCodeStats8Bit.needsTemp2())
            yarrRegisters.regT2 = temp1GPR;

        yarrRegisters.returnRegister = temp0GPR;
        yarrRegisters.returnRegister2 = stringDataGPR;

        auto commonData = jitCode()->dfgCommon();
        move(TrustedImm32(0), yarrRegisters.index);
        Yarr::jitCompileInlinedTest(&m_graph.m_stackChecker, regExp->pattern(), regExp->flags(), Yarr::CharSize::Char8, &vm(), commonData->m_boyerMooreData, *this, yarrRegisters, m_graph.m_parameterSlots * sizeof(Register));

        slowCases.append(branch32(Equal, yarrRegisters.returnRegister, TrustedImm32(static_cast<int32_t>(Yarr::JSRegExpResult::JITCodeFailure))));

        auto failedMatch = branch32(LessThan, yarrRegisters.returnRegister, TrustedImm32(0));

        //  Saved cached result
        ptrdiff_t offset = JSGlobalObject::regExpGlobalDataOffset() + RegExpGlobalData::offsetOfCachedResult();

        storeLinkableConstant(LinkableConstant(*this, regExp), Address(globalObjectGPR, offset + RegExpCachedResult::offsetOfLastRegExp()));
        storePtr(argumentGPR, Address(globalObjectGPR, offset + RegExpCachedResult::offsetOfLastInput()));
        store32(yarrRegisters.returnRegister, Address(globalObjectGPR, offset + RegExpCachedResult::offsetOfResult() + OBJECT_OFFSETOF(MatchResult, start)));
        store32(yarrRegisters.returnRegister2, Address(globalObjectGPR, offset + RegExpCachedResult::offsetOfResult() + OBJECT_OFFSETOF(MatchResult, end)));
        store8(TrustedImm32(0), Address(globalObjectGPR, offset + RegExpCachedResult::offsetOfReified()));
        store8(TrustedImm32(0), Address(globalObjectGPR, offset + RegExpCachedResult::offsetOfOneCharacterMatch()));

        JumpList doneCases;

        move(TrustedImm32(1), temp0GPR);
        doneCases.append(jump());

        failedMatch.link(this);
        move(TrustedImm32(0), temp0GPR);
        doneCases.append(jump());

        return doneCases;
    };

    if (node->child3().useKind() == StringUse) {
        SpeculateCellOperand argument(this, node->child3());
        GPRReg argumentGPR = argument.gpr();
        speculateString(node->child3(), argumentGPR);

        flushRegisters();

        auto doneCases = regExpTestInlineCase(argumentGPR, slowCases);

        slowCases.link(this);
        callOperation(operationRegExpTestString, temp0GPR, globalObjectGPR, baseGPR, argumentGPR);

        doneCases.link(this);
        unblessedBooleanResult(temp0GPR, node);
        return;
    }

    JSValueOperand argument(this, node->child3());
    GPRReg argumentGPR = argument.gpr();

    flushRegisters();

    slowCases.append(branchIfNotCell(argumentGPR));
    slowCases.append(branchIfNotString(argumentGPR));

    auto doneCases = regExpTestInlineCase(argumentGPR, slowCases);

    slowCases.link(this);
    callOperation(operationRegExpTest, temp0GPR, globalObjectGPR, baseGPR, argumentGPR);

    doneCases.link(this);
    unblessedBooleanResult(temp0GPR, node);
}

#if USE(LARGE_TYPED_ARRAYS)
void SpeculativeJIT::compileNewTypedArrayWithInt52Size(Node* node)
{
    JSGlobalObject* globalObject = m_graph.globalObjectFor(node->origin.semantic);
    auto typedArrayType = node->typedArrayType();
    bool isResizableOrGrowableShared = false;
    RegisteredStructure structure = m_graph.registerStructure(globalObject->typedArrayStructureConcurrently(typedArrayType, isResizableOrGrowableShared));
    RELEASE_ASSERT(structure.get());

    SpeculateStrictInt52Operand size(this, node->child1());
    GPRReg sizeGPR = size.gpr();

    emitNewTypedArrayWithSizeInRegister(node, typedArrayType, structure, sizeGPR);
}

void SpeculativeJIT::compileDataViewGetByteLengthAsInt52(Node* node)
{
    if (node->mayBeResizableOrGrowableSharedArrayBuffer()) {
        SpeculateCellOperand base(this, node->child1());
        GPRTemporary scratch1(this);
        GPRTemporary result(this);

        GPRReg baseGPR = base.gpr();
        GPRReg scratch1GPR = scratch1.gpr();
        GPRReg resultGPR = result.gpr();

        speculateDataViewObject(node->child1(), baseGPR);

        auto [outOfBounds, doneCases] = loadDataViewByteLength(baseGPR, resultGPR, scratch1GPR, resultGPR, TypeDataView);
        speculationCheck(OutOfBounds, JSValueSource(baseGPR), node, outOfBounds);
        doneCases.link(this);

        strictInt52Result(resultGPR, node);
        return;
    }

    SpeculateCellOperand base(this, node->child1());
    GPRTemporary result(this, Reuse, base);
    GPRReg baseGPR = base.gpr();
    GPRReg resultGPR = result.gpr();

    speculateDataViewObject(node->child1(), baseGPR);

    if (!m_graph.isNeverResizableOrGrowableSharedTypedArrayIncludingDataView(m_state.forNode(node->child1())))
        speculationCheck(UnexpectedResizableArrayBufferView, JSValueSource(baseGPR), node, branchTest8(NonZero, Address(baseGPR, JSArrayBufferView::offsetOfMode()), TrustedImm32(isResizableOrGrowableSharedMode)));
    load64(Address(baseGPR, JSArrayBufferView::offsetOfLength()), resultGPR);
    static_assert(MAX_ARRAY_BUFFER_SIZE < (1ull << 52), "there is a risk that the size of a array buffer won't fit in an Int52");
    strictInt52Result(resultGPR, node);
}

void SpeculativeJIT::compileGetTypedArrayLengthAsInt52(Node* node)
{
    // If arrayMode is ForceExit, we would not compile this node and hence, should not have arrived here.
    DFG_ASSERT(m_graph, node, node->arrayMode().isSomeTypedArrayView());
    if (node->arrayMode().mayBeResizableOrGrowableSharedTypedArray()) {
        SpeculateCellOperand base(this, node->child1());
        GPRTemporary scratch1(this);
        GPRTemporary result(this);

        GPRReg baseGPR = base.gpr();
        GPRReg scratch1GPR = scratch1.gpr();
        GPRReg resultGPR = result.gpr();

        loadTypedArrayLength(baseGPR, resultGPR, scratch1GPR, resultGPR, node->arrayMode().type() == Array::AnyTypedArray ? std::nullopt : std::optional { node->arrayMode().typedArrayType() });

        strictInt52Result(resultGPR, node);
        return;
    }

    SpeculateCellOperand base(this, node->child1());
    GPRTemporary result(this, Reuse, base);
    GPRReg baseGPR = base.gpr();
    GPRReg resultGPR = result.gpr();

    if (!m_graph.isNeverResizableOrGrowableSharedTypedArrayIncludingDataView(m_state.forNode(node->child1())))
        speculationCheck(UnexpectedResizableArrayBufferView, JSValueSource(baseGPR), node, branchTest8(NonZero, Address(baseGPR, JSArrayBufferView::offsetOfMode()), TrustedImm32(isResizableOrGrowableSharedMode)));
    load64(Address(baseGPR, JSArrayBufferView::offsetOfLength()), resultGPR);
    static_assert(MAX_ARRAY_BUFFER_SIZE < (1ull << 52), "there is a risk that the size of a typed array won't fit in an Int52");
    strictInt52Result(resultGPR, node);
}

void SpeculativeJIT::compileGetTypedArrayByteOffsetAsInt52(Node* node)
{
    if (node->arrayMode().mayBeResizableOrGrowableSharedTypedArray()) {
        SpeculateCellOperand base(this, node->child1());
        GPRTemporary scratch1(this);
        GPRTemporary scratch2(this);
        GPRTemporary result(this);

        GPRReg baseGPR = base.gpr();
        GPRReg scratch1GPR = scratch1.gpr();
        GPRReg scratch2GPR = scratch2.gpr();
        GPRReg resultGPR = result.gpr();

        auto outOfBounds = branchIfResizableOrGrowableSharedTypedArrayIsOutOfBounds(baseGPR, scratch1GPR, scratch2GPR, node->arrayMode().type() == Array::AnyTypedArray ? std::nullopt : std::optional { node->arrayMode().typedArrayType() });
        load64(Address(baseGPR, JSArrayBufferView::offsetOfByteOffset()), resultGPR);
        auto done = jump();

        outOfBounds.link(this);
        move(TrustedImm32(0), resultGPR);
        done.link(this);

        strictInt52Result(resultGPR, node);
        return;
    }
    SpeculateCellOperand base(this, node->child1());
    GPRTemporary result(this);

    GPRReg baseGPR = base.gpr();
    GPRReg resultGPR = result.gpr();

    if (!m_graph.isNeverResizableOrGrowableSharedTypedArrayIncludingDataView(m_state.forNode(node->child1())))
        speculationCheck(UnexpectedResizableArrayBufferView, JSValueSource(baseGPR), node, branchTest8(NonZero, Address(baseGPR, JSArrayBufferView::offsetOfMode()), TrustedImm32(isResizableOrGrowableSharedMode)));

    load64(Address(baseGPR, JSArrayBufferView::offsetOfByteOffset()), resultGPR);
    strictInt52Result(resultGPR, node);
}
#endif // USE(LARGE_TYPED_ARRAYS)

void SpeculativeJIT::compileInt32ToStringRadix10(Node* node)
{
    SpeculateStrictInt32Operand value(this, node->child1());
    GPRTemporary result(this);
    GPRTemporary scratch1(this);
    GPRTemporary scratch2(this);

    GPRReg valueGPR = value.gpr();
    GPRReg resultGPR = result.gpr();
    GPRReg scratch1GPR = scratch1.gpr();
    GPRReg scratch2GPR = scratch2.gpr();

    JumpList slowCases;
    JumpList doneCases;

    Jump notSmallInt = branch32(AboveOrEqual, valueGPR, TrustedImm32(NumericStrings::cacheSize));

    move(valueGPR, resultGPR);
    static_assert(hasOneBitSet(sizeof(NumericStrings::StringWithJSString)), "size should be a power of two.");
    lshiftPtr(TrustedImm32(WTF::fastLog2(static_cast<unsigned>(sizeof(NumericStrings::StringWithJSString)))), resultGPR);
    addPtr(TrustedImmPtr(vm().numericStrings.smallIntCache()), resultGPR);
    loadPtr(Address(resultGPR, NumericStrings::StringWithJSString::offsetOfJSString()), resultGPR);
    doneCases.append(branchTestPtr(NonZero, resultGPR));
    slowCases.append(jump());

    notSmallInt.link(this);
    zeroExtend32ToWord(valueGPR, resultGPR);
    rapidHashMix64(resultGPR, scratch1GPR, scratch2GPR);
    and32(TrustedImm32(NumericStrings::cacheSize - 1), resultGPR);
    if (hasOneBitSet(sizeof(NumericStrings::CacheEntryWithJSString<int>)))
        lshift32(TrustedImm32(getLSBSet(sizeof(NumericStrings::CacheEntryWithJSString<int>))), resultGPR);
    else
        mul32(TrustedImm32(sizeof(NumericStrings::CacheEntryWithJSString<int>)), resultGPR, resultGPR);
    addPtr(TrustedImmPtr(vm().numericStrings.intCache()), resultGPR);
    slowCases.append(branch32(NotEqual, Address(resultGPR, NumericStrings::CacheEntryWithJSString<int>::offsetOfKey()), valueGPR));
    loadPtr(Address(resultGPR, NumericStrings::CacheEntryWithJSString<int>::offsetOfJSString()), resultGPR);
    slowCases.append(branchTestPtr(Zero, resultGPR));

    doneCases.link(this);

    addSlowPathGenerator(slowPathCall(slowCases, this, operationInt32ToStringWithValidRadix, resultGPR, LinkableConstant::globalObject(*this, node), valueGPR, TrustedImm32(10)));

    cellResult(resultGPR, node);
}

void SpeculativeJIT::compile(Node* node)
{
    NodeType op = node->op();

    if constexpr (validateDFGDoesGC) {
        if (Options::validateDoesGC()) {
            bool expectDoesGC = doesGC(m_graph, node);
            store64(TrustedImm64(DoesGCCheck::encode(expectDoesGC, node->index(), node->op())), vm().addressOfDoesGC());
        }
    }

#if ENABLE(DFG_REGISTER_ALLOCATION_VALIDATION)
    clearRegisterAllocationOffsets();
#endif

    switch (op) {
    case JSConstant:
    case DoubleConstant:
    case Int52Constant:
    case PhantomDirectArguments:
    case PhantomClonedArguments:
        initConstantInfo(node);
        break;

    case LazyJSConstant:
        compileLazyJSConstant(node);
        break;

    case Identity: {
        compileIdentity(node);
        break;
    }

    case ExtractFromTuple: {
        compileExtractFromTuple(node);
        break;
    }

    case Inc:
    case Dec:
        compileIncOrDec(node);
        break;

    case GetLocal: {
        AbstractValue& value = m_state.operand(node->operand());

        // If the CFA is tracking this variable and it found that the variable
        // cannot have been assigned, then don't attempt to proceed.
        if (value.isClear()) {
            m_compileOkay = false;
            break;
        }
        
        switch (node->variableAccessData()->flushFormat()) {
        case FlushedDouble: {
            FPRTemporary result(this);
            loadDouble(addressFor(node->machineLocal()), result.fpr());
            VirtualRegister virtualRegister = node->virtualRegister();
            m_fprs.retain(result.fpr(), virtualRegister, SpillOrderDouble);
            generationInfoFromVirtualRegister(virtualRegister).initDouble(node, node->refCount(), result.fpr());
            break;
        }
        
        case FlushedInt32: {
            GPRTemporary result(this);
            load32(lowWordFor(node->machineLocal()), result.gpr());
            
            // Like strictInt32Result, but don't useChildren - our children are phi nodes,
            // and don't represent values within this dataflow with virtual registers.
            VirtualRegister virtualRegister = node->virtualRegister();
            m_gprs.retain(result.gpr(), virtualRegister, SpillOrderInteger);
            generationInfoFromVirtualRegister(virtualRegister).initInt32(node, node->refCount(), result.gpr());
            break;
        }
            
        case FlushedInt52: {
            GPRTemporary result(this);
            load64(addressFor(node->machineLocal()), result.gpr());
            
            VirtualRegister virtualRegister = node->virtualRegister();
            m_gprs.retain(result.gpr(), virtualRegister, SpillOrderJS);
            generationInfoFromVirtualRegister(virtualRegister).initInt52(node, node->refCount(), result.gpr());
            break;
        }
            
        default:
            GPRTemporary result(this);
            load64(addressFor(node->machineLocal()), result.gpr());
            
            // Like jsValueResult, but don't useChildren - our children are phi nodes,
            // and don't represent values within this dataflow with virtual registers.
            VirtualRegister virtualRegister = node->virtualRegister();
            m_gprs.retain(result.gpr(), virtualRegister, SpillOrderJS);
            
            DataFormat format;
            if (isCellSpeculation(value.m_type))
                format = DataFormatJSCell;
            else if (isBooleanSpeculation(value.m_type))
                format = DataFormatJSBoolean;
            else
                format = DataFormatJS;
            
            generationInfoFromVirtualRegister(virtualRegister).initJSValue(node, node->refCount(), result.gpr(), format);
            break;
        }
        break;
    }

    case MovHint:
    case ZombieHint: {
        compileMovHint(m_currentNode);
        noResult(node);
        break;
    }

    case ExitOK: {
        noResult(node);
        break;
    }
        
    case SetLocal: {
        switch (node->variableAccessData()->flushFormat()) {
        case FlushedDouble: {
            SpeculateDoubleOperand value(this, node->child1());
            storeDouble(value.fpr(), addressFor(node->machineLocal()));
            noResult(node);
            // Indicate that it's no longer necessary to retrieve the value of
            // this bytecode variable from registers or other locations in the stack,
            // but that it is stored as a double.
            recordSetLocal(DataFormatDouble);
            break;
        }
            
        case FlushedInt32: {
            SpeculateInt32Operand value(this, node->child1());
            store32(value.gpr(), lowWordFor(node->machineLocal()));
            noResult(node);
            recordSetLocal(DataFormatInt32);
            break;
        }
            
        case FlushedInt52: {
            SpeculateInt52Operand value(this, node->child1());
            store64(value.gpr(), addressFor(node->machineLocal()));
            noResult(node);
            recordSetLocal(DataFormatInt52);
            break;
        }
            
        case FlushedCell: {
            SpeculateCellOperand cell(this, node->child1());
            GPRReg cellGPR = cell.gpr();
            store64(cellGPR, addressFor(node->machineLocal()));
            noResult(node);
            recordSetLocal(DataFormatCell);
            break;
        }
            
        case FlushedBoolean: {
            SpeculateBooleanOperand boolean(this, node->child1());
            store64(boolean.gpr(), addressFor(node->machineLocal()));
            noResult(node);
            recordSetLocal(DataFormatBoolean);
            break;
        }
            
        case FlushedJSValue: {
            JSValueOperand value(this, node->child1());
            store64(value.gpr(), addressFor(node->machineLocal()));
            noResult(node);
            recordSetLocal(dataFormatFor(node->variableAccessData()->flushFormat()));
            break;
        }
            
        default:
            DFG_CRASH(m_graph, node, "Bad flush format"_s);
            break;
        }

        break;
    }

    case SetArgumentDefinitely:
    case SetArgumentMaybe:
        // This is a no-op; it just marks the fact that the argument is being used.
        // But it may be profitable to use this as a hook to run speculation checks
        // on arguments, thereby allowing us to trivially eliminate such checks if
        // the argument is not used.
        recordSetLocal(dataFormatFor(node->variableAccessData()->flushFormat()));
        break;

    case ValueBitNot:
        compileValueBitNot(node);
        break;

    case ArithBitNot:
        compileBitwiseNot(node);
        break;

    case ValueBitAnd:
    case ValueBitXor:
    case ValueBitOr:
        compileValueBitwiseOp(node);
        break;

    case ArithBitAnd:
    case ArithBitOr:
    case ArithBitXor:
        compileBitwiseOp(node);
        break;

    case ValueBitLShift:
        compileValueLShiftOp(node);
        break;

    case ValueBitRShift:
        compileValueBitRShift(node);
        break;

    case ValueBitURShift:
        compileValueBitURShift(node);
        break;

    case ArithBitRShift:
    case ArithBitLShift:
    case ArithBitURShift:
        compileShiftOp(node);
        break;

    case UInt32ToNumber: {
        compileUInt32ToNumber(node);
        break;
    }

    case DoubleAsInt32: {
        compileDoubleAsInt32(node);
        break;
    }

    case ValueToInt32: {
        compileValueToInt32(node);
        break;
    }
        
    case DoubleRep: {
        compileDoubleRep(node);
        break;
    }
        
    case ValueRep: {
        compileValueRep(node);
        break;
    }
        
    case Int52Rep: {
        switch (node->child1().useKind()) {
        case Int32Use: {
            SpeculateInt32Operand operand(this, node->child1());
            GPRTemporary result(this, Reuse, operand);
            
            signExtend32ToPtr(operand.gpr(), result.gpr());
            
            strictInt52Result(result.gpr(), node);
            break;
        }
            
        case AnyIntUse: {
            GPRTemporary result(this);
            GPRReg resultGPR = result.gpr();
            ASSERT(!bytecodeCanIgnoreNegativeZero(node->arithNodeFlags()));
            convertAnyInt(node->child1(), resultGPR, false);
            strictInt52Result(resultGPR, node);
            break;
        }
            
        case RealNumberUse: {
            GPRTemporary result(this);
            GPRReg resultGPR = result.gpr();

            ASSERT(bytecodeCanIgnoreNegativeZero(node->arithNodeFlags()));
            convertAnyInt(node->child1(), resultGPR, true);

            strictInt52Result(resultGPR, node);
            break;
        }

        case DoubleRepAnyIntUse: {
            SpeculateDoubleOperand value(this, node->child1());
            GPRTemporary result(this);
            GPRTemporary scratch1(this);
            FPRTemporary scratch2(this);

            FPRReg valueFPR = value.fpr();
            GPRReg resultGPR = result.gpr();
            GPRReg scratch1GPR = scratch1.gpr();
            FPRReg scratch2FPR = scratch2.fpr();

            JumpList failureCases;
            ASSERT(!bytecodeCanIgnoreNegativeZero(node->arithNodeFlags()));
            branchConvertDoubleToInt52(valueFPR, resultGPR, failureCases, scratch1GPR, scratch2FPR, false);

            DFG_TYPE_CHECK_WITH_EXIT_KIND(Int52Overflow, JSValueSource(), node->child1(), SpecAnyIntAsDouble, failureCases);

            strictInt52Result(resultGPR, node);
            break;
        }

        case DoubleRepRealUse: {
            SpeculateDoubleOperand value(this, node->child1());
            GPRTemporary result(this);
            GPRTemporary scratch1(this);
            FPRTemporary scratch2(this);

            FPRReg valueFPR = value.fpr();
            GPRReg resultGPR = result.gpr();
            GPRReg scratch1GPR = scratch1.gpr();
            FPRReg scratch2FPR = scratch2.fpr();

            JumpList failureCases;
            ASSERT(bytecodeCanIgnoreNegativeZero(node->arithNodeFlags()));
            branchConvertDoubleToInt52(valueFPR, resultGPR, failureCases, scratch1GPR, scratch2FPR, true);

            m_interpreter.filter(node->child1(), SpecDoubleReal);
            speculationCheck(Int52Overflow, JSValueSource(), node->child1().node(), failureCases);

            strictInt52Result(resultGPR, node);
            break;
        }

        default:
            DFG_CRASH(m_graph, node, "Bad use kind"_s);
        }
        break;
    }

    case ValueNegate:
        compileValueNegate(node);
        break;

    case ValueAdd:
        compileValueAdd(node);
        break;

    case ValueSub:
        compileValueSub(node);
        break;

    case StrCat: {
        compileStrCat(node);
        break;
    }

    case ArithAdd:
        compileArithAdd(node);
        break;

    case ArithClz32:
        compileArithClz32(node);
        break;
        
    case MakeRope:
        compileMakeRope(node);
        break;

    case MakeAtomString:
        compileMakeAtomString(node);
        break;

    case ArithSub:
        compileArithSub(node);
        break;

    case ArithNegate:
        compileArithNegate(node);
        break;

    case ArithMul:
        compileArithMul(node);
        break;

    case ValueMul:
        compileValueMul(node);
        break;

    case ValueDiv: {
        compileValueDiv(node);
        break;
    }

    case ArithDiv: {
        compileArithDiv(node);
        break;
    }

    case ValueMod: {
        compileValueMod(node);
        break;
    }

    case ArithMod: {
        compileArithMod(node);
        break;
    }

    case ArithAbs:
        compileArithAbs(node);
        break;

    case ArithSign:
        compileArithSign(node);
        break;
        
    case ArithMin:
    case ArithMax: {
        compileArithMinMax(node);
        break;
    }

    case ValuePow:
        compileValuePow(node);
        break;

    case ArithPow:
        compileArithPow(node);
        break;

    case ArithSqrt:
        compileArithSqrt(node);
        break;

    case ArithFRound:
        compileArithFRound(node);
        break;

    case ArithF16Round:
        compileArithF16Round(node);
        break;

    case ArithRandom:
        compileArithRandom(node);
        break;

    case ArithRound:
    case ArithFloor:
    case ArithCeil:
    case ArithTrunc:
        compileArithRounding(node);
        break;

    case ArithUnary:
        compileArithUnary(node);
        break;

    case PurifyNaN:
        compilePurifyNaN(node);
        break;

    case ToBoolean: {
        bool invert = false;
        compileToBoolean(node, invert);
        break;
    }

    case LogicalNot: {
        bool invert = true;
        compileToBoolean(node, invert);
        break;
    }

    case CompareLess:
        if (compare(node, LessThan, DoubleLessThanAndOrdered, operationCompareLess))
            return;
        break;

    case CompareLessEq:
        if (compare(node, LessThanOrEqual, DoubleLessThanOrEqualAndOrdered, operationCompareLessEq))
            return;
        break;

    case CompareGreater:
        if (compare(node, GreaterThan, DoubleGreaterThanAndOrdered, operationCompareGreater))
            return;
        break;

    case CompareGreaterEq:
        if (compare(node, GreaterThanOrEqual, DoubleGreaterThanOrEqualAndOrdered, operationCompareGreaterEq))
            return;
        break;

    case CompareBelow:
        compileCompareUnsigned(node, Below);
        break;

    case CompareBelowEq:
        compileCompareUnsigned(node, BelowOrEqual);
        break;

    case CompareEq:
        if (compare(node, Equal, DoubleEqualAndOrdered, operationCompareEq))
            return;
        break;

    case CompareStrictEq:
        if (compileStrictEq(node))
            return;
        break;
        
    case CompareEqPtr:
        compileCompareEqPtr(node);
        break;

    case SameValue:
        compileSameValue(node);
        break;

    case StringCharCodeAt: {
        compileGetCharCodeAt(node);
        break;
    }

    case StringCodePointAt: {
        compileStringCodePointAt(node);
        break;
    }

    case StringIndexOf: {
        compileStringIndexOf(node);
        break;
    }

    case StringSplit: {
        compileStringSplit(node);
        break;
    }

    case StringMatch: {
        compileStringMatch(node);
        break;
    }

    case StringSearch: {
        compileStringSearch(node);
        break;
    }

    case StringLastIndexOf: {
        compileStringLastIndexOf(node);
        break;
    }

    case StringStartsWith:
    case StringEndsWith: {
        compileStringStartsOrEndsWith(node);
        break;
    }

    case StringAt:
    case StringCharAt: {
        // Relies on StringCharAt and StringAt node having same basic layout as GetByVal
        GPRTemporary result;
        compileGetByValOnString(node, [&] (DataFormat preferredFormat, bool needsFlush) {
            result = GPRTemporary(this);
            GPRReg resultGPR = result.gpr();
            ASSERT(preferredFormat == DataFormatJS || preferredFormat == DataFormatCell);
            if (needsFlush)
                flushRegisters();
            return std::tuple { resultGPR, preferredFormat };
        });
        break;
    }

    case StringFromCharCode:
    case StringFromCodePoint: {
        compileStringFromCharCodeOrCodePoint(node);
        break;
    }

    case StringLocaleCompare: {
        compileStringLocaleCompare(node);
        break;
    }

    case CheckDetached: {
        compileCheckDetached(node);
        break;
    }

    case CheckArrayOrEmpty:
    case CheckArray: {
        checkArray(node);
        break;
    }
        
    case Arrayify:
    case ArrayifyToStructure: {
        arrayify(node);
        break;
    }

    case GetPrivateName: {
        compileGetPrivateName(node);
        break;
    }

    case GetPrivateNameById: {
        compileGetPrivateNameById(node);
        break;
    }

    case GetByVal: {
        GPRTemporary result;
        std::optional<GPRFlushedCallResult> flushedResult;
        compileGetByVal(node, [&](DataFormat preferredFormat, bool needsFlush) {
            GPRReg resultGPR = InvalidGPRReg;
            switch (preferredFormat) {
            case DataFormatDouble:
                break;
            default: {
                if (!needsFlush) {
                    result = GPRTemporary(this);
                    resultGPR = result.gpr();
                } else {
                    ASSERT(preferredFormat == DataFormatJS);
                    flushRegisters();
                    flushedResult.emplace(this);
                    resultGPR = flushedResult->gpr();
                }
                break;
            }
            };
            return std::tuple { resultGPR, preferredFormat };
        });
        break;
    }

    case GetByValWithThis: {
        compileGetByValWithThis(node);
        break;
    }

    case GetByValWithThisMegamorphic: {
        compileGetByValWithThisMegamorphic(node);
        break;
    }

    case PutPrivateName: {
        compilePutPrivateName(node);
        break;
    }

    case PutPrivateNameById: {
        compilePutPrivateNameById(node);
        break;
    }

    case CheckPrivateBrand: {
        compileCheckPrivateBrand(node);
        break;
    }

    case SetPrivateBrand: {
        compileSetPrivateBrand(node);
        break;
    }

    case PutByValDirect:
    case PutByVal:
    case PutByValDirectResolved: {
        compilePutByVal(node);
        break;
    }

    case PutByValMegamorphic: {
        compilePutByValMegamorphic(node);
        break;
    }

    case AtomicsAdd:
    case AtomicsAnd:
    case AtomicsCompareExchange:
    case AtomicsExchange:
    case AtomicsLoad:
    case AtomicsOr:
    case AtomicsStore:
    case AtomicsSub:
    case AtomicsXor: {
        unsigned numExtraArgs = numExtraAtomicsArgs(node->op());
        Edge baseEdge = m_graph.child(node, 0);
        Edge indexEdge = m_graph.child(node, 1);
        Edge argEdges[maxNumExtraAtomicsArgs];
        for (unsigned i = numExtraArgs; i--;)
            argEdges[i] = m_graph.child(node, 2 + i);
        Edge storageEdge = m_graph.child(node, 2 + numExtraArgs);

        GPRReg baseGPR;
        GPRReg indexGPR;
        GPRReg argGPRs[2];
        GPRReg resultGPR = InvalidGPRReg;

        if (!storageEdge) {
            auto callSlowPath = [&] () {
                auto globalObjectImmPtr = LinkableConstant::globalObject(*this, node);
                switch (node->op()) {
                case AtomicsAdd:
                    callOperation(operationAtomicsAdd, resultGPR, globalObjectImmPtr, baseGPR, indexGPR, argGPRs[0]);
                    break;
                case AtomicsAnd:
                    callOperation(operationAtomicsAnd, resultGPR, globalObjectImmPtr, baseGPR, indexGPR, argGPRs[0]);
                    break;
                case AtomicsCompareExchange:
                    callOperation(operationAtomicsCompareExchange, resultGPR, globalObjectImmPtr, baseGPR, indexGPR, argGPRs[0], argGPRs[1]);
                    break;
                case AtomicsExchange:
                    callOperation(operationAtomicsExchange, resultGPR, globalObjectImmPtr, baseGPR, indexGPR, argGPRs[0]);
                    break;
                case AtomicsLoad:
                    callOperation(operationAtomicsLoad, resultGPR, globalObjectImmPtr, baseGPR, indexGPR);
                    break;
                case AtomicsOr:
                    callOperation(operationAtomicsOr, resultGPR, globalObjectImmPtr, baseGPR, indexGPR, argGPRs[0]);
                    break;
                case AtomicsStore:
                    callOperation(operationAtomicsStore, resultGPR, globalObjectImmPtr, baseGPR, indexGPR, argGPRs[0]);
                    break;
                case AtomicsSub:
                    callOperation(operationAtomicsSub, resultGPR, globalObjectImmPtr, baseGPR, indexGPR, argGPRs[0]);
                    break;
                case AtomicsXor:
                    callOperation(operationAtomicsXor, resultGPR, globalObjectImmPtr, baseGPR, indexGPR, argGPRs[0]);
                    break;
                default:
                    RELEASE_ASSERT_NOT_REACHED();
                    break;
                }
            };

            // We are in generic mode!
            JSValueOperand base(this, baseEdge);
            JSValueOperand index(this, indexEdge);
            std::optional<JSValueOperand> args[2];
            baseGPR = base.gpr();
            indexGPR = index.gpr();
            for (unsigned i = numExtraArgs; i--;) {
                args[i].emplace(this, argEdges[i]);
                argGPRs[i] = args[i]->gpr();
            }
            
            flushRegisters();
            GPRFlushedCallResult result(this);
            resultGPR = result.gpr();
            callSlowPath();
            
            jsValueResult(resultGPR, node);
            break;
        }
        
        TypedArrayType type = node->arrayMode().typedArrayType();
        
        SpeculateCellOperand base(this, baseEdge);
        SpeculateStrictInt32Operand index(this, indexEdge);
        GPRTemporary scratch(this);

        baseGPR = base.gpr();
        indexGPR = index.gpr();
        GPRReg scratchGPR = scratch.gpr();

        std::optional<GPRTemporary> scratch2;
        GPRReg scratch2GPR = InvalidGPRReg;
        if (node->arrayMode().mayBeResizableOrGrowableSharedTypedArray()) {
            scratch2.emplace(this);
            scratch2GPR = scratch2->gpr();
        }

        Jump outOfBounds = jumpForTypedArrayOutOfBounds(node, baseGPR, indexGPR, scratchGPR, scratch2GPR);
        if (outOfBounds.isSet())
            speculationCheck(OutOfBounds, JSValueSource(), nullptr, outOfBounds);

        GPRTemporary args[2];

        bool ok = true;
        for (unsigned i = numExtraArgs; i--;) {
            if (!getIntTypedArrayStoreOperandForAtomics(args[i], indexGPR, argEdges[i])) {
                noResult(node);
                ok = false;
            }
            argGPRs[i] = args[i].gpr();
        }
        if (!ok)
            break;

        SuppressRegisterAllocationValidation suppressScope(*this);

        StorageOperand storage(this, storageEdge);
        GPRTemporary oldValue(this);
        GPRTemporary result(this);
        GPRTemporary newValue(this);
        GPRReg storageGPR = storage.gpr();
        GPRReg oldValueGPR = oldValue.gpr();
        resultGPR = result.gpr();
        GPRReg newValueGPR = newValue.gpr();
        std::optional<FPRTemporary> fprTemp;
        FPRReg resultFPR = InvalidFPRReg;
        if (elementSize(type) == 4 && !JSC::isSigned(type)) {
            fprTemp.emplace(this);
            resultFPR = fprTemp->fpr();
        }

        Label loop = label();

        loadFromIntTypedArray(storageGPR, indexGPR, oldValueGPR, type);
        move(oldValueGPR, newValueGPR);
        move(oldValueGPR, resultGPR);

        switch (node->op()) {
        case AtomicsAdd:
            add32(argGPRs[0], newValueGPR);
            break;
        case AtomicsAnd:
            and32(argGPRs[0], newValueGPR);
            break;
        case AtomicsCompareExchange: {
            switch (elementSize(type)) {
            case 1:
                if (JSC::isSigned(type))
                    signExtend8To32(argGPRs[0], argGPRs[0]);
                else
                    and32(TrustedImm32(0xff), argGPRs[0]);
                break;
            case 2:
                if (JSC::isSigned(type))
                    signExtend16To32(argGPRs[0], argGPRs[0]);
                else
                    and32(TrustedImm32(0xffff), argGPRs[0]);
                break;
            case 4:
                break;
            default:
                RELEASE_ASSERT_NOT_REACHED();
                break;
            }
            Jump fail = branch32(NotEqual, oldValueGPR, argGPRs[0]);
            move(argGPRs[1], newValueGPR);
            fail.link(this);
            break;
        }
        case AtomicsExchange:
            move(argGPRs[0], newValueGPR);
            break;
        case AtomicsLoad:
            break;
        case AtomicsOr:
            or32(argGPRs[0], newValueGPR);
            break;
        case AtomicsStore:
            move(argGPRs[0], newValueGPR);
            move(argGPRs[0], resultGPR);
            break;
        case AtomicsSub:
            sub32(argGPRs[0], newValueGPR);
            break;
        case AtomicsXor:
            xor32(argGPRs[0], newValueGPR);
            break;
        default:
            RELEASE_ASSERT_NOT_REACHED();
            break;
        }
        
        JumpList success;
        switch (elementSize(type)) {
        case 1:
            success = branchAtomicWeakCAS8(Success, oldValueGPR, newValueGPR, BaseIndex(storageGPR, indexGPR, TimesOne));
            break;
        case 2:
            success = branchAtomicWeakCAS16(Success, oldValueGPR, newValueGPR, BaseIndex(storageGPR, indexGPR, TimesTwo));
            break;
        case 4:
            success = branchAtomicWeakCAS32(Success, oldValueGPR, newValueGPR, BaseIndex(storageGPR, indexGPR, TimesFour));
            break;
        default:
            RELEASE_ASSERT_NOT_REACHED();
            break;
        }
        jump().linkTo(loop, this);
        
        success.link(this);

        if (node->op() == AtomicsStore) {
            Edge operand = argEdges[0];
            switch (operand.useKind()) {
            case Int32Use:
                zeroExtend32ToWord(resultGPR, resultGPR);
                strictInt32Result(resultGPR, node);
                break;
            case Int52RepUse:
                strictInt52Result(resultGPR, node);
                break;
            default:
                DFG_CRASH(m_graph, node, "Bad result type"_s);
                break;
            }
            break;
        }
        constexpr bool canSpeculate = false;
        constexpr bool shouldBox = false;
        setIntTypedArrayLoadResult(node, resultGPR, type, canSpeculate, shouldBox, resultFPR, { });
        break;
    }
        
    case AtomicsIsLockFree: {
        Edge child1 = m_graph.child(node, 0);
        if (child1.useKind() != Int32Use) {
            JSValueOperand operand(this, child1);
            GPRReg operandGPR = operand.gpr();
            flushRegisters();
            GPRFlushedCallResult result(this);
            GPRReg resultGPR = result.gpr();
            callOperation(operationAtomicsIsLockFree, resultGPR, LinkableConstant::globalObject(*this, node), operandGPR);
            jsValueResult(resultGPR, node);
            break;
        }

        SpeculateInt32Operand operand(this, child1);
        GPRTemporary result(this);
        GPRReg operandGPR = operand.gpr();
        GPRReg resultGPR = result.gpr();
        move(TrustedImm32(JSValue::ValueTrue), resultGPR);
        JumpList done;
        done.append(branch32(Equal, operandGPR, TrustedImm32(8)));
        done.append(branch32(Equal, operandGPR, TrustedImm32(4)));
        done.append(branch32(Equal, operandGPR, TrustedImm32(1)));
        done.append(branch32(Equal, operandGPR, TrustedImm32(2)));
        move(TrustedImm32(JSValue::ValueFalse), resultGPR);
        done.link(this);
        jsValueResult(resultGPR, node);
        break;
    }

    case RegExpExec: {
        compileRegExpExec(node);
        break;
    }

    case RegExpExecNonGlobalOrSticky: {
        compileRegExpExecNonGlobalOrSticky(node);
        break;
    }

    case RegExpExecSticky: {
        compileRegExpExecSticky(node);
        break;
    }

    case RegExpMatchFastGlobal: {
        compileRegExpMatchFastGlobal(node);
        break;
    }

    case RegExpTest: {
        compileRegExpTest(node);
        break;
    }

    case RegExpTestInline: {
        compileRegExpTestInline(node);
        break;
    }

    case RegExpMatchFast: {
        compileRegExpMatchFast(node);
        break;
    }

    case RegExpSplitFast: {
        compileRegExpSplitFast(node);
        break;
    }

    case RegExpSearch: {
        compileRegExpSearch(node);
        break;
    }

    case RegExpStringIteratorNext: {
        compileRegExpStringIteratorNext(node);
        break;
    }

    case StringReplace:
    case StringReplaceAll:
    case StringReplaceRegExp: {
        compileStringReplace(node);
        break;
    }

    case StringReplaceString: {
        compileStringReplaceString(node);
        break;
    }

    case GetRegExpObjectLastIndex: {
        compileGetRegExpObjectLastIndex(node);
        break;
    }
        
    case SetRegExpObjectLastIndex: {
        compileSetRegExpObjectLastIndex(node);
        break;
    }

    case RecordRegExpCachedResult: {
        compileRecordRegExpCachedResult(node);
        break;
    }
        
    case ArrayPush: {
        compileArrayPush(node);
        break;
    }

    case ArraySlice: {
        compileArraySlice(node);
        break;
    }

    case ArrayConcatArray: {
        compileArrayConcatArray(node);
        break;
    }

    case ArrayConcatAppendOne: {
        compileArrayConcatAppendOne(node);
        break;
    }

    case ArraySplice: {
        compileArraySplice(node);
        break;
    }

    case ArrayIncludes:
    case ArrayIndexOf: {
        compileArrayIndexOfOrArrayIncludes(node);
        break;
    }

    case ArrayJoin: {
        compileArrayJoin(node);
        break;
    }
        
    case ArrayPop: {
        ASSERT(node->arrayMode().isJSArray());

        SpeculateCellOperand base(this, node->child1());
        StorageOperand storage(this, node->child2());
        GPRTemporary value(this);
        GPRTemporary storageLength(this);
        FPRTemporary temp(this); // This is kind of lame, since we don't always need it. I'm relying on the fact that we don't have FPR pressure, especially in code that uses pop().

        GPRReg baseGPR = base.gpr();
        GPRReg storageGPR = storage.gpr();
        GPRReg valueGPR = value.gpr();
        GPRReg storageLengthGPR = storageLength.gpr();
        FPRReg tempFPR = temp.fpr();

        switch (node->arrayMode().type()) {
        case Array::Int32:
        case Array::Double:
        case Array::Contiguous: {
            load32(
                Address(storageGPR, Butterfly::offsetOfPublicLength()), storageLengthGPR);
            Jump undefinedCase =
                branchTest32(Zero, storageLengthGPR);
            sub32(TrustedImm32(1), storageLengthGPR);
            store32(
                storageLengthGPR, Address(storageGPR, Butterfly::offsetOfPublicLength()));
            Jump slowCase;
            if (node->arrayMode().type() == Array::Double) {
                loadDouble(
                    BaseIndex(storageGPR, storageLengthGPR, TimesEight),
                    tempFPR);
                // FIXME: This would not have to be here if changing the publicLength also zeroed the values between the old
                // length and the new length.
                store64(
                    TrustedImm64(std::bit_cast<int64_t>(PNaN)), BaseIndex(storageGPR, storageLengthGPR, TimesEight));
                slowCase = branchIfNaN(tempFPR);
                boxDouble(tempFPR, valueGPR);
            } else {
                load64(
                    BaseIndex(storageGPR, storageLengthGPR, TimesEight),
                    valueGPR);
                // FIXME: This would not have to be here if changing the publicLength also zeroed the values between the old
                // length and the new length.
                store64(
                TrustedImm64((int64_t)0), BaseIndex(storageGPR, storageLengthGPR, TimesEight));
                slowCase = branchIfEmpty(valueGPR);
            }

            addSlowPathGenerator(
                slowPathMove(
                    undefinedCase, this,
                    TrustedImm64(JSValue::encode(jsUndefined())), valueGPR));
            addSlowPathGenerator(
                slowPathCall(
                    slowCase, this, operationArrayPopAndRecoverLength, valueGPR, LinkableConstant::globalObject(*this, node), baseGPR));

            // We can't know for sure that the result is an int because of the slow paths. :-/
            jsValueResult(valueGPR, node);
            break;
        }

        case Array::ArrayStorage: {
            load32(Address(storageGPR, ArrayStorage::lengthOffset()), storageLengthGPR);

            JumpList slowCases;
            slowCases.append(branchTest32(Zero, storageLengthGPR));

            sub32(TrustedImm32(1), storageLengthGPR);

            slowCases.append(branch32(AboveOrEqual, storageLengthGPR, Address(storageGPR, ArrayStorage::vectorLengthOffset())));

            load64(BaseIndex(storageGPR, storageLengthGPR, TimesEight, ArrayStorage::vectorOffset()), valueGPR);
            slowCases.append(branchIfEmpty(valueGPR));

            store32(storageLengthGPR, Address(storageGPR, ArrayStorage::lengthOffset()));

            store64(TrustedImm64((int64_t)0), BaseIndex(storageGPR, storageLengthGPR, TimesEight,  ArrayStorage::vectorOffset()));
            sub32(TrustedImm32(1), Address(storageGPR, OBJECT_OFFSETOF(ArrayStorage, m_numValuesInVector)));

            addSlowPathGenerator(slowPathCall(slowCases, this, operationArrayPop, valueGPR, LinkableConstant::globalObject(*this, node), baseGPR));

            jsValueResult(valueGPR, node);
            break;
        }

        default:
            CRASH();
            break;
        }
        break;
    }

    case ArrayShift: {
        ASSERT(node->arrayMode().isJSArray());

        Array::Type arrayType = node->arrayMode().type();
        auto shiftElementsOperation = [&] {
            switch (arrayType) {
            case Array::Int32:
                return operationArrayShiftElementsInt32;
            case Array::Contiguous:
                return operationArrayShiftElementsContiguous;
            case Array::Double:
                return operationArrayShiftElementsDouble;
            default:
                DFG_CRASH(m_graph, node, "Bad array mode"_s);
                return operationArrayShiftElementsInt32;
            }
        }();
        bool isDouble = arrayType == Array::Double;

        SpeculateCellOperand base(this, node->child1());
        StorageOperand storage(this, node->child2());
        GPRTemporary value(this);
        GPRTemporary storageLength(this);
        std::optional<FPRTemporary> temp;

        GPRReg baseGPR = base.gpr();
        GPRReg storageGPR = storage.gpr();
        GPRReg valueGPR = value.gpr();
        GPRReg storageLengthGPR = storageLength.gpr();
        FPRReg tempFPR = InvalidFPRReg;
        if (isDouble) {
            temp.emplace(this);
            tempFPR = temp->fpr();
        }

        JumpList slowCases;
        JumpList doneCases;
        load32(Address(storageGPR, Butterfly::offsetOfPublicLength()), storageLengthGPR);
        auto undefinedCase = branchTest32(Zero, storageLengthGPR);
        auto notOneCase = branch32(NotEqual, storageLengthGPR, TrustedImm32(1));

        // length == 1, fully inlined. It moves no elements, so it needs no guarantee about the
        // prototype chain.
        if (isDouble) {
            loadDouble(Address(storageGPR), tempFPR);
            slowCases.append(branchIfNaN(tempFPR));
            boxDouble(tempFPR, valueGPR);
            store64(TrustedImm64(std::bit_cast<int64_t>(PNaN)), Address(storageGPR));
        } else {
            load64(Address(storageGPR), valueGPR);
            slowCases.append(branchIfEmpty(valueGPR));
            storeTrustedValue(JSValue(), Address(storageGPR));
        }
        store32(TrustedImm32(0), Address(storageGPR, Butterfly::offsetOfPublicLength()));

        if (node->arrayMode().isInBoundsSaneChain()) {
            doneCases.append(jump());
            // 2 <= length <= JSArray::shiftThreshold. FixupPhase only marks the array mode sane
            // chain when the elements can be moved without re-checking the prototype chain. This
            // is the case the node exists to speed up, so the call stays inline rather than going
            // out of line through a slow path generator.
            notOneCase.link(this);
            slowCases.append(branch32(Above, storageLengthGPR, TrustedImm32(JSArray::shiftThreshold)));
            silentSpillAllRegisters(valueGPR);
            callOperationWithoutExceptionCheck(shiftElementsOperation, valueGPR, TrustedImmPtr(&vm()), baseGPR);
            silentFillAllRegisters();

            // The operation returns the empty value when it cannot handle element 0, so fall back to the generic shift then.
            slowCases.append(branchIfEmpty(valueGPR));
        } else
            slowCases.append(notOneCase);

        addSlowPathGenerator(slowPathMove(undefinedCase, this, TrustedImm64(JSValue::encode(jsUndefined())), valueGPR));
        addSlowPathGenerator(slowPathCall(slowCases, this, operationArrayShift, valueGPR, LinkableConstant::globalObject(*this, node), baseGPR));

        doneCases.link(this);
        jsValueResult(valueGPR, node);
        break;
    }

    case ArrayUnshift:
        compileArrayUnshift(node);
        break;

    case DFG::Jump: {
        jump(node->targetBlock());
        noResult(node);
        break;
    }

    case Branch:
        emitBranch(node);
        break;
        
    case Switch:
        emitSwitch(node);
        break;

    case Return: {
        ASSERT(GPRInfo::callFrameRegister != GPRInfo::regT1);
        ASSERT(GPRInfo::regT1 != GPRInfo::returnValueGPR);
        ASSERT(GPRInfo::returnValueGPR != GPRInfo::callFrameRegister);

        // Return the result in returnValueGPR.
        JSValueOperand op1(this, node->child1());
        move(op1.gpr(), GPRInfo::returnValueGPR);

        emitRestoreCalleeSaves();
        emitFunctionEpilogue();
        ret();
        
        noResult(node);
        break;
    }
        
    case Throw: {
        compileThrow(node);
        break;
    }

    case ThrowStaticError: {
        compileThrowStaticError(node);
        break;
    }
        
    case BooleanToNumber: {
        switch (node->child1().useKind()) {
        case BooleanUse:
        case KnownBooleanUse: {
            JSValueOperand value(this, node->child1(), ManualOperandSpeculation);
            GPRTemporary result(this); // FIXME: We could reuse, but on speculation fail would need recovery to restore tag (akin to add).

            GPRReg valueGPR = value.gpr();
            GPRReg resultGPR = result.gpr();

            xor64(TrustedImm32(JSValue::ValueFalse), valueGPR, resultGPR);
            DFG_TYPE_CHECK(
                JSValueSource(valueGPR), node->child1(), SpecBoolean, branchTest64(
                    NonZero, resultGPR, TrustedImm32(static_cast<int32_t>(~1))));

            strictInt32Result(resultGPR, node);
            break;
        }
            
        case UntypedUse: {
            JSValueOperand value(this, node->child1());
            GPRTemporary result(this);

            GPRReg valueGPR = value.gpr();
            GPRReg resultGPR = result.gpr();
            
            if (!m_interpreter.needsTypeCheck(node->child1(), SpecBoolInt32 | SpecBoolean)) {
                and32(TrustedImm32(1), valueGPR, resultGPR);
                strictInt32Result(resultGPR, node);
                break;
            }
            
            xor64(TrustedImm32(JSValue::ValueFalse), valueGPR, resultGPR);
            Jump isBoolean = branchTest64(Zero, resultGPR, TrustedImm32(static_cast<int32_t>(~1)));
            move(valueGPR, resultGPR);
            Jump done = jump();
            isBoolean.link(this);
            boxInt32(resultGPR, resultGPR);
            done.link(this);
            
            jsValueResult(resultGPR, node);
            break;
        }
            
        default:
            DFG_CRASH(m_graph, node, "Bad use kind"_s);
            break;
        }
        break;
    }
        
    case ToPrimitive: {
        compileToPrimitive(node);
        break;
    }

    case ToPropertyKey: {
        compileToPropertyKey(node);
        break;
    }

    case ToPropertyKeyOrNumber: {
        compileToPropertyKeyOrNumber(node);
        break;
    }

    case ToNumber: {
        switch (node->child1().useKind()) {
        case StringUse: {
            compileToNumberString(node);
            break;
        }
        case UntypedUse: {
            JSValueOperand argument(this, node->child1());
            GPRTemporary result(this, Reuse, argument);

            GPRReg argumentGPR = argument.gpr();
            GPRReg resultGPR = result.gpr();

            argument.use();

            // We have several attempts to remove ToNumber. But ToNumber still exists.
            // It means that converting non-numbers to numbers by this ToNumber is not rare.
            // Instead of the slow path generator, we emit callOperation here.
            if (!(m_state.forNode(node->child1()).m_type & SpecBytecodeNumber)) {
                flushRegisters();
                callOperation(operationToNumber, resultGPR, LinkableConstant::globalObject(*this, node), argumentGPR);
            } else {
                Jump notNumber = branchIfNotNumber(argumentGPR);
                move(argumentGPR, resultGPR);
                Jump done = jump();

                notNumber.link(this);
                callOperationWithSilentSpill(operationToNumber, resultGPR, LinkableConstant::globalObject(*this, node), argumentGPR);

                done.link(this);
            }

            jsValueResult(resultGPR, node, UseChildrenCalledExplicitly);
            break;
        }
        default:
            DFG_CRASH(m_graph, node, "Bad use kind"_s);
            break;
        }
        break;
    }

    case ToNumeric: {
        compileToNumeric(node);
        break;
    }

    case CallNumberConstructor:
        compileCallNumberConstructor(node);
        break;

    case ToString:
    case CallStringConstructor:
    case StringValueOf: {
        compileToStringOrCallStringConstructorOrStringValueOf(node);
        break;
    }

    case FunctionToString:
        compileFunctionToString(node);
        break;

    case FunctionBind:
        compileFunctionBind(node);
        break;

    case NewStringObject: {
        compileNewStringObject(node);
        break;
    }

    case NewRegExpUntyped: {
        compileNewRegExpUntyped(node);
        break;
    }

    case NewSymbol: {
        compileNewSymbol(node);
        break;
    }
        
    case NewArray: {
        compileNewArray(node);
        break;
    }

    case NewArrayWithSpread: {
        compileNewArrayWithSpread(node);
        break;
    }

    case Spread: {
        compileSpread(node);
        break;
    }
        
    case NewArrayWithSize: {
        compileNewArrayWithSize(node);
        break;
    }

    case NewButterflyWithSize: {
        compileNewButterflyWithSize(node);
        break;
    }

    case GetCellButterflySlot: {
        compileGetCellButterflySlot(node);
        break;
    }

    case PutCellButterflySlot: {
        compilePutCellButterflySlot(node);
        break;
    }

    case ArraySortCompact: {
        compileArraySortCompact(node);
        break;
    }

    case ArraySortCommit: {
        compileArraySortCommit(node);
        break;
    }

    case NewArrayWithButterfly: {
        compileNewArrayWithButterfly(node);
        break;
    }

    case NewArrayWithSpecies: {
        compileNewArrayWithSpecies(node);
        break;
    }

    case NewArrayWithSizeAndStructure: {
        compileNewArrayWithSizeAndStructure(node);
        break;
    }

    case NewArrayBuffer: {
        compileNewArrayBuffer(node);
        break;
    }
        
    case NewTypedArray: {
        compileNewTypedArray(node);
        break;
    }
    case NewTypedArrayBuffer: {
        compileNewTypedArrayBuffer(node);
        break;
    }

    case NewRegExp: {
        compileNewRegExp(node);
        break;
    }

    case NewMap: {
        compileNewMap(node);
        break;
    }

    case NewSet: {
        compileNewSet(node);
        break;
    }

    case NewWeakMap: {
        compileNewWeakMap(node);
        break;
    }

    case NewWeakSet: {
        compileNewWeakSet(node);
        break;
    }

    case NewProxyObject: {
        compileNewProxyObject(node);
        break;
    }

    case ToObject:
    case CallObjectConstructor: {
        compileToObjectOrCallObjectConstructor(node);
        break;
    }

    case OpenAsyncFromSyncIterator: {
        compileOpenAsyncFromSyncIterator(node);
        break;
    }

    case ToThis: {
        compileToThis(node);
        break;
    }

    case ObjectAssign: {
        compileObjectAssign(node);
        break;
    }

    case ObjectCreate: {
        compileObjectCreate(node);
        break;
    }

    case ObjectKeys:
    case ObjectGetOwnPropertyNames:
    case ObjectGetOwnPropertySymbols:
    case ReflectOwnKeys: {
        compileOwnPropertyKeysVariant(node);
        break;
    }

    case ObjectToString: {
        compileObjectToString(node);
        break;
    }

    case SymbolToString: {
        compileSymbolToString(node);
        break;
    }

    case CreateThis: {
        compileCreateThis(node);
        break;
    }

    case CreatePromise: {
        compileCreatePromise(node);
        break;
    }

    case CreateGenerator: {
        compileCreateGenerator(node);
        break;
    }

    case CreateAsyncGenerator: {
        compileCreateAsyncGenerator(node);
        break;
    }
        
    case NewObject: {
        compileNewObject(node);
        break;
    }

    case NewInternalFieldObject: {
        compileNewInternalFieldObject(node);
        break;
    }

    case NewPromise: {
        compileNewPromise(node);
        break;
    }

    case GetCallee: {
        compileGetCallee(node);
        break;
    }

    case SetCallee: {
        compileSetCallee(node);
        break;
    }
        
    case GetArgumentCountIncludingThis: {
        compileGetArgumentCountIncludingThis(node);
        break;
    }

    case SetArgumentCountIncludingThis:
        compileSetArgumentCountIncludingThis(node);
        break;
        
    case GetScope:
    case GetEvalScope:
        compileGetScopeOrGetEvalScope(node);
        break;
            
    case SkipScope:
        compileSkipScope(node);
        break;

    case GetGlobalObject:
        compileGetGlobalObject(node);
        break;

    case GetGlobalThis:
        compileGetGlobalThis(node);
        break;

    case UnwrapGlobalProxy:
        compileUnwrapGlobalProxy(node);
        break;
        
    case GetClosureVar: {
        compileGetClosureVar(node);
        break;
    }

    case GetLazyClosureVar: {
        compileGetLazyClosureVar(node);
        break;
    }
    case PutClosureVar: {
        compilePutClosureVar(node);
        break;
    }

    case GetInternalField: {
        compileGetInternalField(node);
        break;
    }

    case PutInternalField: {
        compilePutInternalField(node);
        break;
    }

    case CallCustomAccessorGetter: {
        compileCallCustomAccessorGetter(node);
        break;
    }

    case CallCustomAccessorSetter: {
        compileCallCustomAccessorSetter(node);
        break;
    }

    case GetByIdDirect:
    case GetByIdDirectFlush: {
        compileGetById(node, AccessType::GetByIdDirect);
        break;
    }

    case GetById:
    case GetByIdFlush: {
        compileGetById(node, AccessType::GetById);
        break;
    }

    case GetByIdMegamorphic: {
        compileGetByIdMegamorphic(node);
        break;
    }

    case GetByValMegamorphic: {
        compileGetByValMegamorphic(node);
        break;
    }

    case GetByIdWithThis: {
        if (node->child1().useKind() == CellUse && node->child2().useKind() == CellUse) {
            SpeculateCellOperand base(this, node->child1());
            SpeculateCellOperand thisValue(this, node->child2());

            GPRReg baseGPR = base.gpr();
            GPRReg thisValueGPR = thisValue.gpr();

            flushRegisters();
            GPRFlushedCallResult result(this);
            GPRReg resultGPR = result.gpr();

            constexpr bool needsBaseCellCheck = false;
            cachedGetByIdWithThis(node, node->origin.semantic, baseGPR, thisValueGPR, resultGPR, node->cacheableIdentifier(), needsBaseCellCheck);
            jsValueResult(resultGPR, node);
        } else {
            JSValueOperand base(this, node->child1());
            JSValueOperand thisValue(this, node->child2());

            GPRReg baseGPR = base.gpr();
            GPRReg thisGPR = thisValue.gpr();

            flushRegisters();
            GPRFlushedCallResult result(this);
            GPRReg resultGPR = result.gpr();

            constexpr bool needsBaseCellCheck = true;
            cachedGetByIdWithThis(node, node->origin.semantic, baseGPR, thisGPR, resultGPR, node->cacheableIdentifier(), needsBaseCellCheck);
            jsValueResult(resultGPR, node);
        }
        break;
    }

    case GetByIdWithThisMegamorphic:
        compileGetByIdWithThisMegamorphic(node);
        break;

    case MultiGetByVal:
        compileMultiGetByVal(node);
        break;

    case MultiPutByVal:
        compileMultiPutByVal(node);
        break;

    case GetArrayLength:
    case GetUndetachedTypeArrayLength:
        compileGetArrayLength(node);
        break;

    case DataViewGetByteLength:
        compileDataViewGetByteLength(node);
        break;

    case DataViewGetByteLengthAsInt52:
#if USE(LARGE_TYPED_ARRAYS)
        compileDataViewGetByteLengthAsInt52(node);
#else
        RELEASE_ASSERT_NOT_REACHED();
#endif
        break;

    case GetTypedArrayLengthAsInt52:
#if USE(LARGE_TYPED_ARRAYS)
        compileGetTypedArrayLengthAsInt52(node);
#else
        RELEASE_ASSERT_NOT_REACHED();
#endif
        break;

    case DeleteById: {
        compileDeleteById(node);
        break;
    }

    case DeleteByVal: {
        compileDeleteByVal(node);
        break;
    }
        
    case CheckIsConstant: {
        compileCheckIsConstant(node);
        break;
    }

    case CheckNotEmpty: {
        compileCheckNotEmpty(node);
        break;
    }

    case AssertNotEmpty: {
        if (validationEnabled()) {
            JSValueOperand operand(this, node->child1());
            GPRReg input = operand.gpr();
            auto done = branchIfNotEmpty(input);
            breakpoint();
            done.link(this);
        }
        noResult(node);
        break;
    }

    case CheckIdent:
        compileCheckIdent(node);
        break;

    case GetExecutable: {
        compileGetExecutable(node);
        break;
    }
        
    case CheckStructureOrEmpty: {
        SpeculateCellOperand cell(this, node->child1());
        GPRReg cellGPR = cell.gpr();

        GPRReg tempGPR = InvalidGPRReg;
        std::optional<GPRTemporary> temp;
        if (node->structureSet().size() > 1) {
            temp.emplace(this);
            tempGPR = temp->gpr();
        }

        Jump isEmpty;
        if (m_interpreter.forNode(node->child1()).m_type & SpecEmpty)
            isEmpty = branchIfEmpty(cellGPR);

        emitStructureCheck(node, cellGPR, tempGPR);

        if (isEmpty.isSet())
            isEmpty.link(this);

        noResult(node);
        break;
    }

    case CheckStructure: {
        compileCheckStructure(node);
        break;
    }
        
    case PutStructure: {
        RegisteredStructure oldStructure = node->transition()->previous;
        RegisteredStructure newStructure = node->transition()->next;
        m_graph.m_plan.transitions().addLazily(node->origin.semantic.codeOriginOwner(), oldStructure.get(), newStructure.get());

        SpeculateCellOperand base(this, node->child1());
        GPRReg baseGPR = base.gpr();
        
        ASSERT_UNUSED(oldStructure, oldStructure->indexingMode() == newStructure->indexingMode());
        ASSERT(oldStructure->typeInfo().type() == newStructure->typeInfo().type());
        ASSERT(oldStructure->typeInfo().inlineTypeFlags() == newStructure->typeInfo().inlineTypeFlags());
        store32(TrustedImm32(newStructure->id().bits()), Address(baseGPR, JSCell::structureIDOffset()));
        
        noResult(node);
        break;
    }
        
    case AllocatePropertyStorage:
        compileAllocatePropertyStorage(node);
        break;
        
    case ReallocatePropertyStorage:
        compileReallocatePropertyStorage(node);
        break;
        
    case NukeStructureAndSetButterfly:
        compileNukeStructureAndSetButterfly(node);
        break;
        
    case GetButterfly:
        compileGetButterfly(node);
        break;

    case GetIndexedPropertyStorage: {
        compileGetIndexedPropertyStorage(node);
        break;
    }

    case ResolveRope:
        compileResolveRope(node);
        break;

    case ConstantStoragePointer: {
        compileConstantStoragePointer(node);
        break;
    }
        
    case GetTypedArrayByteOffset: {
        compileGetTypedArrayByteOffset(node);
        break;
    }

    case GetTypedArrayByteOffsetAsInt52: {
#if USE(LARGE_TYPED_ARRAYS)
        compileGetTypedArrayByteOffsetAsInt52(node);
#else
        RELEASE_ASSERT_NOT_REACHED();
#endif
        break;
    }

    case GetPrototypeOf: {
        compileGetPrototypeOf(node);
        break;
    }

    case GetTypedArrayBuffer: {
        compileGetTypedArrayBuffer(node);
        break;
    }

    case GetWebAssemblyInstanceExports: {
        compileGetWebAssemblyInstanceExports(node);
        break;
    }

    case GetByOffset:
    case GetGetterSetterByOffset: {
        compileGetByOffset(node);
        break;
    }
        
    case MatchStructure: {
        compileMatchStructure(node);
        break;
    }
        
    case GetGetter: {
        compileGetGetter(node);
        break;
    }
        
    case GetSetter: {
        compileGetSetter(node);
        break;
    }
        
    case PutByOffset: {
        compilePutByOffset(node);
        break;
    }

    case PutById:
    case PutByIdFlush: {
        compilePutById(node);
        break;
    }

    case PutByIdMegamorphic: {
        compilePutByIdMegamorphic(node);
        break;
    }

    case PutByIdWithThis: {
        compilePutByIdWithThis(node);
        break;
    }

    case PutByValWithThis: {
        JSValueOperand base(this, m_graph.varArgChild(node, 0));
        GPRReg baseGPR = base.gpr();
        JSValueOperand thisValue(this, m_graph.varArgChild(node, 1));
        GPRReg thisValueGPR = thisValue.gpr();
        JSValueOperand property(this, m_graph.varArgChild(node, 2));
        GPRReg propertyGPR = property.gpr();
        JSValueOperand value(this, m_graph.varArgChild(node, 3));
        GPRReg valueGPR = value.gpr();

        flushRegisters();
        callOperation(node->ecmaMode().isStrict() ? operationPutByValWithThisStrict : operationPutByValWithThis, LinkableConstant::globalObject(*this, node), baseGPR, thisValueGPR, propertyGPR, valueGPR);

        noResult(node);
        break;
    }

    case PutByIdDirect: {
        compilePutByIdDirect(node);
        break;
    }

    case PutGetterById:
    case PutSetterById: {
        compilePutAccessorById(node);
        break;
    }

    case PutGetterSetterById: {
        compilePutGetterSetterById(node);
        break;
    }

    case PutGetterByVal:
    case PutSetterByVal: {
        compilePutAccessorByVal(node);
        break;
    }

    case DefineDataProperty: {
        compileDefineDataProperty(node);
        break;
    }

    case ObjectDefineProperty: {
        compileObjectDefineProperty(node);
        break;
    }

    case ObjectDefinePropertyFromFields: {
        compileObjectDefinePropertyFromFields(node);
        break;
    }

    case DefineAccessorProperty: {
        compileDefineAccessorProperty(node);
        break;
    }

    case GetGlobalLexicalVariable:
    case GetGlobalVar: {
        compileGetGlobalVariable(node);
        break;
    }

    case PutGlobalVariable: {
        compilePutGlobalVariable(node);
        break;
    }

    case PutDynamicVar: {
        compilePutDynamicVar(node);
        break;
    }

    case GetDynamicVar: {
        compileGetDynamicVar(node);
        break;
    }
    
    case ResolveScopeForHoistingFuncDeclInEval: {
        compileResolveScopeForHoistingFuncDeclInEval(node);
        break;
    }

    case ResolveScope: {
        compileResolveScope(node);
        break;
    }

    case NotifyWrite: {
        compileNotifyWrite(node);
        break;
    }

    case CheckTypeInfoFlags: {
        compileCheckTypeInfoFlags(node);
        break;
    }

    case HasStructureWithFlags: {
        compileHasStructureWithFlags(node);
        break;
    }

    case ParseInt: {
        compileParseInt(node);
        break;
    }

    case ToIntegerOrInfinity: {
        compileToIntegerOrInfinity(node);
        break;
    }

    case ToLength: {
        compileToLength(node);
        break;
    }

    case OverridesHasInstance: {
        compileOverridesHasInstance(node);
        break;
    }

    case InstanceOf: {
        compileInstanceOf(node);
        break;
    }

    case InstanceOfMegamorphic: {
        compileInstanceOfMegamorphic(node);
        break;
    }

    case InstanceOfCustom: {
        compileInstanceOfCustom(node);
        break;
    }

    case IsEmpty: {
        JSValueOperand value(this, node->child1());
        GPRTemporary result(this, Reuse, value);

        comparePtr(Equal, value.gpr(), TrustedImm32(JSValue::encode(JSValue())), result.gpr());
        or32(TrustedImm32(JSValue::ValueFalse), result.gpr());

        jsValueResult(result.gpr(), node, DataFormatJSBoolean);
        break;
    }
        
    case TypeOfIsUndefined: {
        JSValueOperand value(this, node->child1());
        GPRTemporary result(this);
        GPRTemporary localGlobalObject(this);
        GPRTemporary remoteGlobalObject(this);

        Jump isCell = branchIfCell(value.gpr());

        compare64(Equal, value.gpr(), TrustedImm32(JSValue::ValueUndefined), result.gpr());
        Jump done = jump();
        
        isCell.link(this);
        Jump notMasqueradesAsUndefined;
        if (masqueradesAsUndefinedWatchpointSetIsStillValid()) {
            move(TrustedImm32(0), result.gpr());
            notMasqueradesAsUndefined = jump();
        } else {
            Jump isMasqueradesAsUndefined = branchTest8(
                NonZero,
                Address(value.gpr(), JSCell::typeInfoFlagsOffset()),
                TrustedImm32(MasqueradesAsUndefined));
            move(TrustedImm32(0), result.gpr());
            notMasqueradesAsUndefined = jump();

            isMasqueradesAsUndefined.link(this);
            GPRReg localGlobalObjectGPR = localGlobalObject.gpr();
            GPRReg remoteGlobalObjectGPR = remoteGlobalObject.gpr();
            loadLinkableConstant(LinkableConstant::globalObject(*this, node), localGlobalObjectGPR);
            emitLoadStructure(value.gpr(), result.gpr());
            loadPtr(Address(result.gpr(), Structure::realmOffset()), remoteGlobalObjectGPR);
            comparePtr(Equal, localGlobalObjectGPR, remoteGlobalObjectGPR, result.gpr());
        }

        notMasqueradesAsUndefined.link(this);
        done.link(this);
        or32(TrustedImm32(JSValue::ValueFalse), result.gpr());
        jsValueResult(result.gpr(), node, DataFormatJSBoolean);
        break;
    }

    case TypeOfIsObject: {
        compileTypeOfIsObject(node);
        break;
    }

    case TypeOfIsFunction: {
        compileIsCallable(node, operationTypeOfIsFunction);
        break;
    }

    case IsUndefinedOrNull: {
        JSValueOperand value(this, node->child1());
        GPRTemporary result(this, Reuse, value);

        GPRReg valueGPR = value.gpr();
        GPRReg resultGPR = result.gpr();

        and64(TrustedImm32(~JSValue::UndefinedTag), valueGPR, resultGPR);
        compare64(Equal, resultGPR, TrustedImm32(JSValue::ValueNull), resultGPR);

        unblessedBooleanResult(resultGPR, node);
        break;
    }
        
    case IsBoolean: {
        JSValueOperand value(this, node->child1());
        GPRTemporary result(this, Reuse, value);

        GPRReg valueGPR = value.gpr();
        GPRReg resultGPR = result.gpr();
        
        xor64(TrustedImm32(JSValue::ValueFalse), valueGPR, resultGPR);
        test64(Zero, resultGPR, TrustedImm32(static_cast<int32_t>(~1)), resultGPR);
        or32(TrustedImm32(JSValue::ValueFalse), resultGPR);
        jsValueResult(resultGPR, node, DataFormatJSBoolean);
        break;
    }
        
    case IsNumber: {
        JSValueOperand value(this, node->child1());
        GPRTemporary result(this, Reuse, value);
        
        testIsNumber(value.gpr(), result.gpr());
        or32(TrustedImm32(JSValue::ValueFalse), result.gpr());
        jsValueResult(result.gpr(), node, DataFormatJSBoolean);
        break;
    }

    case NumberIsInteger: {
        JSValueOperand value(this, node->child1());
        GPRTemporary result(this, Reuse, value);

        FPRTemporary temp1(this);
        FPRTemporary temp2(this);

        GPRReg valueGPR = value.gpr();
        GPRReg resultGPR = result.gpr();

        FPRReg tempFPR1 = temp1.fpr();
        FPRReg tempFPR2 = temp2.fpr();

        JumpList done;

        auto isInt32 = branchIfInt32(valueGPR);
        auto notNumber = branchIfNotDoubleKnownNotInt32(valueGPR);

        // We're a double here.
        unboxDouble(valueGPR, resultGPR, tempFPR1);
        isDoubleInteger(tempFPR1, tempFPR2, tempFPR1, resultGPR);
        or32(TrustedImm32(JSValue::ValueFalse), resultGPR);
        done.append(jump());

        isInt32.link(this);
        move(TrustedImm32(JSValue::ValueTrue), resultGPR);
        done.append(jump());

        notNumber.link(this);
        move(TrustedImm32(JSValue::ValueFalse), resultGPR);

        done.link(this);
        jsValueResult(resultGPR, node, DataFormatJSBoolean);
        break;
    }

    case GlobalIsNaN: {
        compileGlobalIsNaN(node);
        break;
    }

    case NumberIsNaN: {
        compileNumberIsNaN(node);
        break;
    }

    case GlobalIsFinite: {
        compileGlobalIsFinite(node);
        break;
    }

    case NumberIsFinite: {
        compileNumberIsFinite(node);
        break;
    }

    case NumberIsSafeInteger: {
        compileNumberIsSafeInteger(node);
        break;
    }

    case MapHash: {
        switch (node->child1().useKind()) {
        case BooleanUse:
        case Int32Use:
        case SymbolUse:
        case ObjectUse: {
            JSValueOperand input(this, node->child1(), ManualOperandSpeculation);
            GPRTemporary result(this, Reuse, input);
            GPRTemporary temp(this);
            GPRTemporary temp2(this);

            GPRReg inputGPR = input.gpr();
            GPRReg resultGPR = result.gpr();
            GPRReg tempGPR = temp.gpr();
            GPRReg temp2GPR = temp2.gpr();

            speculate(node, node->child1());

            move(inputGPR, resultGPR);
            rapidHashMix64(resultGPR, tempGPR, temp2GPR);
            strictInt32Result(resultGPR, node);
            break;
        }
        case HeapBigIntUse: {
            SpeculateCellOperand input(this, node->child1());
            GPRReg inputGPR = input.gpr();

            speculateHeapBigInt(node->child1(), inputGPR);

            flushRegisters();
            GPRFlushedCallResult result(this);
            GPRReg resultGPR = result.gpr();
            callOperationWithoutExceptionCheck(operationMapHashHeapBigInt, resultGPR, TrustedImmPtr(&vm()), inputGPR);
            strictInt32Result(resultGPR, node);
            break;
        }
        case CellUse:
        case StringUse: {
            SpeculateCellOperand input(this, node->child1());
            GPRTemporary result(this);
            std::optional<GPRTemporary> temp;
            std::optional<GPRTemporary> temp2;

            GPRReg tempGPR = InvalidGPRReg;
            GPRReg temp2GPR = InvalidGPRReg;
            if (node->child1().useKind() == CellUse) {
                temp.emplace(this);
                tempGPR = temp->gpr();
                temp2.emplace(this);
                temp2GPR = temp2->gpr();
            }

            GPRReg inputGPR = input.gpr();
            GPRReg resultGPR = result.gpr();

            JumpList slowPath;
            JumpList done;

            if (node->child1().useKind() == StringUse)
                speculateString(node->child1(), inputGPR);
            else {
                auto isString = branchIfString(inputGPR);
                auto isHeapBigInt = branchIfHeapBigInt(inputGPR);
                move(inputGPR, resultGPR);
                rapidHashMix64(resultGPR, tempGPR, temp2GPR);
                addSlowPathGenerator(slowPathCall(isHeapBigInt, this, operationMapHashHeapBigInt, NeedToSpill, ExceptionCheckRequirement::CheckNotNeeded, resultGPR, TrustedImmPtr(&vm()), inputGPR));
                done.append(jump());
                isString.link(this);
            }

            loadPtr(Address(inputGPR, JSString::offsetOfValue()), resultGPR);
            slowPath.append(branchIfRopeStringImpl(resultGPR));
            load64(Address(resultGPR, StringImpl::stateOffset()), resultGPR);
            urshift32(TrustedImm32(StringImpl::s_flagCount), resultGPR);
            slowPath.append(branchTest32(Zero, resultGPR));
            done.append(jump());

            slowPath.link(this);
            callOperationWithSilentSpill(operationMapHash, resultGPR, LinkableConstant::globalObject(*this, node), inputGPR);

            done.link(this);
            strictInt32Result(resultGPR, node);
            break;
        }
        default:
            RELEASE_ASSERT(node->child1().useKind() == UntypedUse);
            break;
        }
        
        if (node->child1().useKind() != UntypedUse)
            break;

        JSValueOperand input(this, node->child1());
        GPRTemporary temp(this);
        GPRTemporary temp2(this);
        GPRTemporary result(this);

        GPRReg inputGPR = input.gpr();
        GPRReg resultGPR = result.gpr();
        GPRReg tempGPR = temp.gpr();
        GPRReg temp2GPR = temp2.gpr();

        JumpList straightHash;
        JumpList done;
        straightHash.append(branchIfNotCell(inputGPR));
        JumpList slowPath;
        auto isHeapBigInt = branchIfHeapBigInt(inputGPR);
        straightHash.append(branchIfNotString(inputGPR));
        loadPtr(Address(inputGPR, JSString::offsetOfValue()), resultGPR);
        slowPath.append(branchIfRopeStringImpl(resultGPR));
        load64(Address(resultGPR, StringImpl::stateOffset()), resultGPR);
        urshift32(TrustedImm32(StringImpl::s_flagCount), resultGPR);
        slowPath.append(branchTest32(Zero, resultGPR));
        done.append(jump());

        straightHash.link(this);
        move(inputGPR, resultGPR);
        rapidHashMix64(resultGPR, tempGPR, temp2GPR);
        addSlowPathGenerator(slowPathCall(isHeapBigInt, this, operationMapHashHeapBigInt, NeedToSpill, ExceptionCheckRequirement::CheckNotNeeded, resultGPR, TrustedImmPtr(&vm()), inputGPR));
        done.append(jump());

        slowPath.link(this);
        callOperationWithSilentSpill(operationMapHash, resultGPR, LinkableConstant::globalObject(*this, node), inputGPR);

        done.link(this);
        strictInt32Result(resultGPR, node);
        break;
    }

    case NormalizeMapKey: {
        compileNormalizeMapKey(node);
        break;
    }

    case MapGet:
        compileMapGet(node);
        break;

    case LoadMapValue:
        compileLoadMapValue(node);
        break;

    case IsEmptyStorage:
        compileIsEmptyStorage(node);
        break;

    case MapStorage:
        compileMapStorage(node);
        break;

    case MapStorageOrSentinel:
        compileMapStorageOrSentinel(node);
        break;

    case MapIteratorNext:
        compileMapIteratorNext(node);
        break;

    case MapIteratorKey:
        compileMapIteratorKey(node);
        break;

    case MapIteratorValue:
        compileMapIteratorValue(node);
        break;

    case MapIterationNext:
        compileMapIterationNext(node);
        break;

    case MapIterationEntry:
        compileMapIterationEntry(node);
        break;

    case MapIterationEntryKey:
        compileMapIterationEntryKey(node);
        break;

    case MapIterationEntryValue:
        compileMapIterationEntryValue(node);
        break;

    case ExtractValueFromWeakMapGet:
        compileExtractValueFromWeakMapGet(node);
        break;

    case MapOrSetSize:
        compileMapOrSetSize(node);
        break;

    case GetRegExpFlag:
        compileGetRegExpFlag(node);
        break;

    case SetAdd:
        compileSetAdd(node);
        break;

    case MapSet:
        compileMapSet(node);
        break;

    case MapOrSetDelete:
        compileMapOrSetDelete(node);
        break;

    case WeakMapGet:
        compileWeakMapGet(node);
        break;

    case WeakSetAdd:
        compileWeakSetAdd(node);
        break;

    case WeakMapSet:
        compileWeakMapSet(node);
        break;

    case StringSlice:
    case StringSubstring: {
        compileStringSliceOrSubstring(node);
        break;
    }

    case StringSubstr: {
        compileStringSubstr(node);
        break;
    }

    case ToUpperCase: {
        compileToUpperCase(node);
        break;
    }

    case ToLowerCase: {
        compileToLowerCase(node);
        break;
    }

    case StringTrim: {
        compileStringTrim(node);
        break;
    }

    case NumberToStringWithRadix: {
        compileNumberToStringWithRadix(node);
        break;
    }

    case NumberToStringWithValidRadixConstant: {
        compileNumberToStringWithValidRadixConstant(node);
        break;
    }

    case IsObject: {
        compileIsObject(node);
        break;
    }

    case IsCallable: {
        compileIsCallable(node, operationObjectIsCallable);
        break;
    }

    case IsConstructor: {
        compileIsConstructor(node);
        break;
    }

    case IsCellWithType: {
        compileIsCellWithType(node);
        break;
    }

    case ArrayIsArray: {
        compileArrayIsArray(node);
        break;
    }

    case TypeOf: {
        compileTypeOf(node);
        break;
    }

    case Flush:
        break;

    case DFG::Call:
    case TailCall:
    case TailCallInlinedCaller:
    case Construct:
    case CallVarargs:
    case CallVarargsWithSpread:
    case TailCallVarargs:
    case TailCallVarargsInlinedCaller:
    case CallForwardVarargs:
    case ConstructVarargs:
    case ConstructForwardVarargs:
    case TailCallForwardVarargs:
    case TailCallForwardVarargsInlinedCaller:
    case CallDirectEval:
    case DirectCall:
    case DirectConstruct:
    case DirectTailCall:
    case DirectTailCallInlinedCaller:
        emitCall(node);
        break;

    case VarargsLength: {
        compileVarargsLength(node);
        break;
    }

    case VarargsLengthWithSpread: {
        compileVarargsLengthWithSpread(node);
        break;
    }

    case LoadVarargs: {
        compileLoadVarargs(node);
        break;
    }

    case LoadVarargsWithSpread: {
        compileLoadVarargsWithSpread(node);
        break;
    }
        
    case ForwardVarargs: {
        compileForwardVarargs(node);
        break;
    }
        
    case CreateActivation: {
        compileCreateActivation(node);
        break;
    }
    
    case PushWithScope: {
        compilePushWithScope(node);
        break;
    }

    case CreateDirectArguments: {
        compileCreateDirectArguments(node);
        break;
    }
        
    case GetFromArguments: {
        compileGetFromArguments(node);
        break;
    }
        
    case PutToArguments: {
        compilePutToArguments(node);
        break;
    }

    case GetArgument: {
        compileGetArgument(node);
        break;
    }
        
    case CreateScopedArguments: {
        compileCreateScopedArguments(node);
        break;
    }
        
    case CreateClonedArguments: {
        compileCreateClonedArguments(node);
        break;
    }

    case CreateRest: {
        compileCreateRest(node);
        break;
    }

    case NewFunction:
    case NewGeneratorFunction:
    case NewAsyncGeneratorFunction:
    case NewAsyncFunction:
        compileNewFunction(node);
        break;

    case NewBoundFunction:
        compileNewBoundFunction(node);
        break;

    case SetFunctionName:
        compileSetFunctionName(node);
        break;

    case EnqueueAsyncGeneratorDriver:
        compileEnqueueAsyncGeneratorDriver(node);
        break;

    case InById:
        compileInById(node);
        break;

    case InByVal:
        compileInByVal(node);
        break;

    case InByIdMegamorphic:
        compileInByIdMegamorphic(node);
        break;

    case InByValMegamorphic:
        compileInByValMegamorphic(node);
        break;

    case HasPrivateName:
        compileHasPrivateName(node);
        break;

    case HasPrivateBrand:
        compileHasPrivateBrand(node);
        break;

    case HasOwnProperty: {
        SpeculateCellOperand object(this, node->child1());
        GPRTemporary uniquedStringImpl(this);
        GPRTemporary temp(this);
        GPRTemporary hash(this);
        GPRTemporary structureID(this);
        GPRTemporary result(this);

        std::optional<SpeculateCellOperand> keyAsCell;
        std::optional<JSValueOperand> keyAsValue;
        GPRReg keyGPR;
        if (node->child2().useKind() == UntypedUse) {
            keyAsValue.emplace(this, node->child2());
            keyGPR = keyAsValue->gpr();
        } else {
            ASSERT(node->child2().useKind() == StringUse || node->child2().useKind() == SymbolUse);
            keyAsCell.emplace(this, node->child2());
            keyGPR = keyAsCell->gpr();
        }

        GPRReg objectGPR = object.gpr();
        GPRReg implGPR = uniquedStringImpl.gpr();
        GPRReg tempGPR = temp.gpr();
        GPRReg hashGPR = hash.gpr();
        GPRReg structureIDGPR = structureID.gpr();
        GPRReg resultGPR = result.gpr();

        speculateObject(node->child1());

        UniquedStringImpl* constantUid = nullptr;
        if (JSValue constantKey = m_state.forNode(node->child2()).value()) {
            if (constantKey.isSymbol()) {
                Symbol* symbol = asSymbol(constantKey);
                constantUid = &symbol->uid();
                m_graph.identifiers().ensure(constantUid);
            } else if (constantKey.isString()) {
                if (const StringImpl* impl = asString(constantKey)->tryGetValueImpl()) {
                    if (impl->isAtom() || impl->length() <= Graph::maxFoldedIdentifierLength) {
                        RefPtr<AtomStringImpl> atom = AtomStringImpl::add(const_cast<StringImpl*>(impl));
                        constantUid = atom.get();
                        m_graph.identifiers().ensure(constantUid);
                    }
                }
            }
        } else if (String constStr = node->child2()->tryGetString(Graph::maxFoldedIdentifierLength); !constStr.isNull()) {
            RefPtr<AtomStringImpl> atom = AtomStringImpl::add(constStr.impl());
            constantUid = atom.get();
            m_graph.identifiers().ensure(constantUid);
        }

        JumpList slowPath;
        switch (node->child2().useKind()) {
        case SymbolUse: {
            speculateSymbol(node->child2(), keyGPR);
            if (!constantUid)
                loadPtr(Address(keyGPR, Symbol::offsetOfSymbolImpl()), implGPR);
            break;
        }
        case StringUse: {
            speculateString(node->child2(), keyGPR);
            if (!constantUid) {
                loadPtr(Address(keyGPR, JSString::offsetOfValue()), implGPR);
                if (needsTypeCheck(node->child2(), SpecStringIdent | ~SpecString))
                    slowPath.append(branchIfNotAtomStringImpl(keyGPR, implGPR, canBeRope(node->child2())));
            }
            break;
        }
        case UntypedUse: {
            if (constantUid)
                break;
            slowPath.append(branchIfNotCell(keyGPR));
            auto isNotString = branchIfNotString(keyGPR);
            loadPtr(Address(keyGPR, JSString::offsetOfValue()), implGPR);
            slowPath.append(branchIfNotAtomStringImpl(keyGPR, implGPR, canBeRope(node->child2())));
            auto hasUniquedImpl = jump();

            isNotString.link(this);
            slowPath.append(branchIfNotSymbol(keyGPR));
            loadPtr(Address(keyGPR, Symbol::offsetOfSymbolImpl()), implGPR);

            hasUniquedImpl.link(this);
            break;
        }
        default:
            RELEASE_ASSERT_NOT_REACHED();
        }

        load32(Address(objectGPR, JSCell::structureIDOffset()), structureIDGPR);
        if (constantUid) {
            move(TrustedImmPtr(constantUid), implGPR);
            add32(TrustedImm32(constantUid->hash()), structureIDGPR, hashGPR);
        } else {
            // Note that we don't test if the hash is zero here. AtomStringImpl's can't have a zero
            // hash, however, a SymbolImpl may. But, because this is a cache, we don't care. We only
            // ever load the result from the cache if the cache entry matches what we are querying for.
            // So we either get super lucky and use zero for the hash and somehow collide with the entity
            // we're looking for, or we realize we're comparing against another entity, and go to the
            // slow path anyways.
            load64(Address(implGPR, UniquedStringImpl::stateOffset()), hashGPR);
            addUnsignedRightShift32(structureIDGPR, hashGPR, TrustedImm32(StringImpl::s_flagCount), hashGPR);
        }
        and32(TrustedImm32(HasOwnPropertyCache::mask), hashGPR);
        if (hasOneBitSet(sizeof(HasOwnPropertyCache::Entry))) // is a power of 2
            lshift32(TrustedImm32(getLSBSet(sizeof(HasOwnPropertyCache::Entry))), hashGPR);
        else
            mul32(TrustedImm32(sizeof(HasOwnPropertyCache::Entry)), hashGPR, hashGPR);
        ASSERT(vm().hasOwnPropertyCache());
        move(TrustedImmPtr(vm().hasOwnPropertyCache()), tempGPR);
        slowPath.append(branchPtr(NotEqual,
            BaseIndex(tempGPR, hashGPR, TimesOne, HasOwnPropertyCache::Entry::offsetOfImpl()), implGPR));
        load8(BaseIndex(tempGPR, hashGPR, TimesOne, HasOwnPropertyCache::Entry::offsetOfResult()), resultGPR);
        load32(BaseIndex(tempGPR, hashGPR, TimesOne, HasOwnPropertyCache::Entry::offsetOfStructureID()), tempGPR);
        slowPath.append(branch32(NotEqual, tempGPR, structureIDGPR));
        auto done = jump();

        slowPath.link(this);
        callOperationWithSilentSpill(operationHasOwnProperty, resultGPR, LinkableConstant::globalObject(*this, node), objectGPR, keyGPR);

        done.link(this);
        or32(TrustedImm32(JSValue::ValueFalse), resultGPR);
        jsValueResult(resultGPR, node, DataFormatJSBoolean);
        break;
    }
        
    case CountExecution: {
        JIT_COMMENT(*this, "Execution trace start");
        add64(TrustedImm32(1), AbsoluteAddress(node->executionCounter()->address()));
        JIT_COMMENT(*this, "First non-trace instruction");
        break;
    }

    case SuperSamplerBegin:
        add32(TrustedImm32(1), AbsoluteAddress(std::bit_cast<void*>(&g_superSamplerCount)));
        break;

    case SuperSamplerEnd:
        sub32(TrustedImm32(1), AbsoluteAddress(std::bit_cast<void*>(&g_superSamplerCount)));
        break;

    case ForceOSRExit: {
        terminateSpeculativeExecution(InadequateCoverage, JSValueSource(), nullptr);
        break;
    }
        
    case InvalidationPoint:
        compileInvalidationPoint(node);
        break;

    case CheckTraps:
        compileCheckTraps(node);
        break;

    case Phantom:
    case Check:
    case CheckVarargs:
        DFG_NODE_DO_TO_CHILDREN(m_graph, node, speculate);
        noResult(node);
        break;
        
    case PhantomLocal:
        // This is a no-op.
        noResult(node);
        break;

    case LoopHint:
        compileLoopHint(node);
        break;

    case Unreachable:
        unreachable(node);
        break;

    case StoreBarrier:
    case FencedStoreBarrier: {
        compileStoreBarrier(node);
        break;
    }

    case HasIndexedProperty: {
        ArrayMode mode = node->arrayMode();
        switch (mode.type()) {
        case Array::Int32:
        case Array::Contiguous:
        case Array::Double:
        case Array::ArrayStorage: {
            SpeculateStrictInt32Operand index(this, m_graph.varArgChild(node, 1));
            GPRTemporary result(this, Reuse, index);

            compileHasIndexedProperty(node, operationHasIndexedProperty, [&] {
                return std::make_pair(index.gpr(), result.gpr());
            });
            unblessedBooleanResult(result.gpr(), node);
            break;
        }
        default: {
            SpeculateCellOperand base(this, m_graph.varArgChild(node, 0));
            JSValueOperand key(this, m_graph.varArgChild(node, 1), ManualOperandSpeculation);

            GPRReg baseGPR = base.gpr();
            GPRReg keyGPR = key.gpr();

            if (m_graph.varArgChild(node, 0).useKind() == ObjectUse)
                speculateObject(m_graph.varArgChild(node, 0), baseGPR);
            speculate(node, m_graph.varArgChild(node, 1));

            flushRegisters();
            GPRFlushedCallResult result(this);
            GPRReg resultGPR = result.gpr();

            CodeOrigin codeOrigin = node->origin.semantic;
            CallSiteIndex callSite = recordCallSiteAndGenerateExceptionHandlingOSRExitIfNeeded(codeOrigin, m_stream.size());
            RegisterSet usedRegisters = this->usedRegisters();

            auto [ propertyCache, propertyCacheConstant ] = addPropertyInlineCache();
            shuffleRegisters<GPRReg, 2>(
                {
                    baseGPR,
                    keyGPR,
                },
                {
                    BaselineJITRegisters::InByVal::baseGPR,
                    BaselineJITRegisters::InByVal::propertyGPR,
                });
            addPtr(TrustedImm32(JITData::offsetOfDummyArrayProfile()), GPRInfo::jitDataRegister, BaselineJITRegisters::InByVal::profileGPR);
            JITInByValGenerator gen(
                codeBlock(), propertyCache, JITType::DFGJIT, codeOrigin, callSite, AccessType::InByVal, usedRegisters,
                BaselineJITRegisters::InByVal::baseGPR, BaselineJITRegisters::InByVal::propertyGPR, resultGPR, BaselineJITRegisters::InByVal::profileGPR, BaselineJITRegisters::InByVal::propertyCacheGPR);
            JumpList slowCases;

            WTF::visit([&](auto* propertyCache) {
                propertyCache->propertyIsInt32 = true;
            }, propertyCache);

            loadPropertyInlineCache(propertyCacheConstant, BaselineJITRegisters::InByVal::propertyCacheGPR);
            gen.generateDataICFastPath(*this);
            auto slowPath = slowPathICCall(
                slowCases, this, propertyCacheConstant, BaselineJITRegisters::InByVal::propertyCacheGPR, Address(BaselineJITRegisters::InByVal::propertyCacheGPR, HandlerPropertyInlineCache::offsetOfSlowOperation()), operationInByValOptimize,
                DontSpill, ExceptionCheckRequirement::CheckNeeded,
                resultGPR, BaselineJITRegisters::InByVal::baseGPR, BaselineJITRegisters::InByVal::propertyGPR, BaselineJITRegisters::InByVal::propertyCacheGPR, BaselineJITRegisters::InByVal::profileGPR);

            addInByVal(gen, slowPath.get());
            addSlowPathGenerator(WTF::move(slowPath));

            blessedBooleanResult(resultGPR, node);
            break;
        }
        }
        break;
    }

    case GetPropertyEnumerator: {
        compileGetPropertyEnumerator(node);
        break;
    }

    case EnumeratorNextUpdateIndexAndMode: {
        compileEnumeratorNextUpdateIndexAndMode(node);
        break;
    }

    case StringIteratorNext:
    case StringIteratorNextWithUndefined: {
        compileStringIteratorNext(node);
        break;
    }

    case EnumeratorNextUpdatePropertyName: {
        compileEnumeratorNextUpdatePropertyName(node);
        break;
    }

    case EnumeratorGetByVal: {
        compileEnumeratorGetByVal(node);
        break;
    }

    case EnumeratorInByVal: {
        compileEnumeratorInByVal(node);
        break;
    }

    case EnumeratorHasOwnProperty: {
        compileEnumeratorHasOwnProperty(node);
        break;
    }

    case EnumeratorPutByVal: {
        compileEnumeratorPutByVal(node);
        break;
    }

    case ProfileType: {
        compileProfileType(node);
        break;
    }
    case ProfileControlFlow: {
        BasicBlockLocation* basicBlockLocation = node->basicBlockLocation();
        basicBlockLocation->emitExecuteCode(*this);
        noResult(node);
        break;
    }
        
    case LogShadowChickenPrologue: {
        compileLogShadowChickenPrologue(node);
        break;
    }

    case LogShadowChickenTail: {
        compileLogShadowChickenTail(node);
        break;
    }

    case MaterializeNewObject:
        compileMaterializeNewObject(node);
        break;

    case CallDOM:
        compileCallDOM(node);
        break;

    case CallFFI:
#if ENABLE(FFI)
        compileCallFFI(node);
#else
        DFG_CRASH(m_graph, node, "Unexpected node"_s);
#endif
        break;

    case CallDOMGetter:
        compileCallDOMGetter(node);
        break;

    case CheckJSCast:
    case CheckNotJSCast:
        compileCheckJSCast(node);
        break;

    case ExtractCatchLocal: {
        compileExtractCatchLocal(node);
        break;
    }

    case ClearCatchLocals:
        compileClearCatchLocals(node);
        break;

    case BufferReadInt:
    case BufferReadFloat:
#if USE(BUN_JSC_ADDITIONS)
        compileBufferRead(node);
#else
        DFG_CRASH(m_graph, node, "Unexpected node"_s);
#endif
        break;

    case BufferWrite:
#if USE(BUN_JSC_ADDITIONS)
        compileBufferWrite(node);
#else
        DFG_CRASH(m_graph, node, "Unexpected node"_s);
#endif
        break;

    case DataViewGetFloat:
    case DataViewGetInt: {
        SpeculateCellOperand dataView(this, node->child1());
        GPRReg dataViewGPR = dataView.gpr();
        speculateDataViewObject(node->child1(), dataViewGPR);

        DataViewData data = node->dataViewData();

        SpeculateInt32Operand index(this, node->child2());
        GPRReg indexGPR = index.gpr();

        GPRTemporary temp1(this);
        GPRTemporary temp2(this);

        GPRReg t1 = temp1.gpr();
        GPRReg t2 = temp2.gpr();

        std::optional<SpeculateBooleanOperand> isLittleEndianOperand;
        if (node->child3())
            isLittleEndianOperand.emplace(this, node->child3());
        GPRReg isLittleEndianGPR = isLittleEndianOperand ? isLittleEndianOperand->gpr() : InvalidGPRReg;

        if (data.isResizable)
            loadTypedArrayLength(dataViewGPR, t1, t2, t1, TypeDataView);
        else {
            if (!m_graph.isNeverResizableOrGrowableSharedTypedArrayIncludingDataView(m_state.forNode(node->child1())))
                speculationCheck(UnexpectedResizableArrayBufferView, JSValueSource(dataViewGPR), node, branchTest8(NonZero, Address(dataViewGPR, JSArrayBufferView::offsetOfMode()), TrustedImm32(isResizableOrGrowableSharedMode)));
#if USE(LARGE_TYPED_ARRAYS)
            load64(Address(dataViewGPR, JSArrayBufferView::offsetOfLength()), t1);
#else
            // No need for an explicit check against 0 here, negative indices are caught by the comparison with length right after
            load32(Address(dataViewGPR, JSArrayBufferView::offsetOfLength()), t1);
#endif
        }

        speculationCheck(OutOfBounds, JSValueSource(), node, branch32(LessThan, indexGPR, TrustedImm32(0)));
        zeroExtend32ToWord(indexGPR, t2);
        if (data.byteSize > 1)
            add64(TrustedImm32(data.byteSize - 1), t2);
        speculationCheck(OutOfBounds, JSValueSource(), node, branch64(AboveOrEqual, t2, t1));

        loadPtr(Address(dataViewGPR, JSArrayBufferView::offsetOfVector()), t2);
        cageTypedArrayStorage(dataViewGPR, t2);

        zeroExtend32ToWord(indexGPR, t1);
        auto baseIndex = BaseIndex(t2, t1, TimesOne);

        if (node->op() == DataViewGetInt) {
            switch (data.byteSize) {
            case 1:
                if (data.isSigned)
                    load8SignedExtendTo32(baseIndex, t2);
                else
                    load8(baseIndex, t2);
                strictInt32Result(t2, node);
                break;
            case 2: {
                auto emitLittleEndianLoad = [&] {
                    if (data.isSigned)
                        load16SignedExtendTo32(baseIndex, t2);
                    else
                        load16(baseIndex, t2);
                };
                auto emitBigEndianLoad = [&] {
                    load16(baseIndex, t2);
                    byteSwap16(t2);
                    if (data.isSigned)
                        signExtend16To32(t2, t2);
                };

                if (data.isLittleEndian == TriState::False)
                    emitBigEndianLoad();
                else if (data.isLittleEndian == TriState::True)
                    emitLittleEndianLoad();
                else {
                    RELEASE_ASSERT(isLittleEndianGPR != InvalidGPRReg);
                    auto isBigEndian = branchTest32(Zero, isLittleEndianGPR, TrustedImm32(1));
                    emitLittleEndianLoad();
                    auto done = jump();
                    isBigEndian.link(this);
                    emitBigEndianLoad();
                    done.link(this);
                }
                strictInt32Result(t2, node);
                break;
            }
            case 4: {
                load32(baseIndex, t2);

                if (data.isLittleEndian == TriState::False)
                    byteSwap32(t2);
                else if (data.isLittleEndian == TriState::Indeterminate) {
                    RELEASE_ASSERT(isLittleEndianGPR != InvalidGPRReg);
                    auto isLittleEndian = branchTest32(NonZero, isLittleEndianGPR, TrustedImm32(1));
                    byteSwap32(t2);
                    isLittleEndian.link(this);
                }

                if (data.isSigned)
                    strictInt32Result(t2, node);
                else
                    strictInt52Result(t2, node);
                break;
            }
            case 8: {
                load64(baseIndex, t2);

                if (data.isLittleEndian == TriState::False)
                    byteSwap64(t2);
                else if (data.isLittleEndian == TriState::Indeterminate) {
                    RELEASE_ASSERT(isLittleEndianGPR != InvalidGPRReg);
                    auto isLittleEndian = branchTest32(NonZero, isLittleEndianGPR, TrustedImm32(1));
                    byteSwap64(t2);
                    isLittleEndian.link(this);
                }

                GPRTemporary result(this);
                GPRTemporary scratch(this);
                GPRReg resultGPR = result.gpr();
                GPRReg scratchGPR = scratch.gpr();

                JumpList slowCases;
                emitAllocateJSBigInt64(vm(), resultGPR, t2, scratchGPR, t1, TrustedImmPtr(m_graph.registerStructure(vm().bigIntStructure.get())), data.isSigned, slowCases);

                if (data.isSigned)
                    addSlowPathGenerator(slowPathCall(slowCases, this, operationInt64ToBigInt, resultGPR, LinkableConstant::globalObject(*this, node), t2));
                else
                    addSlowPathGenerator(slowPathCall(slowCases, this, operationUInt64ToBigInt, resultGPR, LinkableConstant::globalObject(*this, node), t2));

                jsValueResult(resultGPR, node);
                break;
            }
            default:
                RELEASE_ASSERT_NOT_REACHED();
            }
        } else {
            FPRTemporary result(this);
            FPRReg resultFPR = result.fpr();

            switch (data.byteSize) {
            case 2: {
                auto emitLittleEndianCode = [&] {
                    loadFloat16(baseIndex, resultFPR);
                    convertFloat16ToDouble(resultFPR, resultFPR);
                };

                auto emitBigEndianCode = [&] {
                    load16(baseIndex, t2);
                    byteSwap16(t2);
                    move16ToFloat16(t2, resultFPR);
                    convertFloat16ToDouble(resultFPR, resultFPR);
                };

                if (data.isLittleEndian == TriState::True)
                    emitLittleEndianCode();
                else if (data.isLittleEndian == TriState::False)
                    emitBigEndianCode();
                else {
                    RELEASE_ASSERT(isLittleEndianGPR != InvalidGPRReg);
                    auto isBigEndian = branchTest32(Zero, isLittleEndianGPR, TrustedImm32(1));
                    emitLittleEndianCode();
                    auto done = jump();
                    isBigEndian.link(this);
                    emitBigEndianCode();
                    done.link(this);
                }

                break;
            }
            case 4: {
                auto emitLittleEndianCode = [&] {
                    loadFloat(baseIndex, resultFPR);
                    convertFloatToDouble(resultFPR, resultFPR);
                };

                auto emitBigEndianCode = [&] {
                    load32(baseIndex, t2);
                    byteSwap32(t2);
                    move32ToFloat(t2, resultFPR);
                    convertFloatToDouble(resultFPR, resultFPR);
                };

                if (data.isLittleEndian == TriState::True)
                    emitLittleEndianCode();
                else if (data.isLittleEndian == TriState::False)
                    emitBigEndianCode();
                else {
                    RELEASE_ASSERT(isLittleEndianGPR != InvalidGPRReg);
                    auto isBigEndian = branchTest32(Zero, isLittleEndianGPR, TrustedImm32(1));
                    emitLittleEndianCode();
                    auto done = jump();
                    isBigEndian.link(this);
                    emitBigEndianCode();
                    done.link(this);
                }

                break;
            }
            case 8: {
                auto emitLittleEndianCode = [&] {
                    loadDouble(baseIndex, resultFPR);
                };

                auto emitBigEndianCode = [&] {
                    load64(baseIndex, t2);
                    byteSwap64(t2);
                    move64ToDouble(t2, resultFPR);
                };

                if (data.isLittleEndian == TriState::True)
                    emitLittleEndianCode();
                else if (data.isLittleEndian == TriState::False)
                    emitBigEndianCode();
                else {
                    RELEASE_ASSERT(isLittleEndianGPR != InvalidGPRReg);
                    auto isBigEndian = branchTest32(Zero, isLittleEndianGPR, TrustedImm32(1));
                    emitLittleEndianCode();
                    auto done = jump();
                    isBigEndian.link(this);
                    emitBigEndianCode();
                    done.link(this);
                }

                break;
            }
            default:
                RELEASE_ASSERT_NOT_REACHED();
            }

            doubleResult(resultFPR, node);
        }

        break;
    }

    case DateNow:
        compileDateNow(node);
        break;

    case DateGetStorage:
        compileDateGetStorage(node);
        break;

    case DateGetInt32OrNaN:
        compileDateGetInt32OrNaN(node);
        break;

    case DateGetMilliseconds:
        compileDateGetMilliseconds(node);
        break;

    case DateGetTime:
        compileDateGetTime(node);
        break;

    case DateSetTime:
        compileDateSet(node);
        break;

    case TypedArraySet:
        compileTypedArraySet(node);
        break;

    case DataViewSet: {
        SpeculateCellOperand dataView(this, m_graph.varArgChild(node, 0));
        GPRReg dataViewGPR = dataView.gpr();
        speculateDataViewObject(m_graph.varArgChild(node, 0), dataViewGPR);

        SpeculateInt32Operand index(this, m_graph.varArgChild(node, 1));
        GPRReg indexGPR = index.gpr();

        std::optional<SpeculateStrictInt52Operand> int52Value;
        std::optional<SpeculateDoubleOperand> doubleValue;
        std::optional<SpeculateInt32Operand> int32Value;
        std::optional<SpeculateCellOperand> bigIntValue;
        std::optional<FPRTemporary> fprTemporary;
        GPRReg valueGPR = InvalidGPRReg;
        FPRReg valueFPR = InvalidFPRReg;
        FPRReg tempFPR = InvalidFPRReg;

        DataViewData data = node->dataViewData();

        Edge& valueEdge = m_graph.varArgChild(node, 2);
        switch (valueEdge.useKind()) {
        case Int32Use:
            int32Value.emplace(this, valueEdge);
            valueGPR = int32Value->gpr();
            break;
        case DoubleRepUse:
            doubleValue.emplace(this, valueEdge);
            valueFPR = doubleValue->fpr();
            if (data.byteSize < 8) {
                fprTemporary.emplace(this);
                tempFPR = fprTemporary->fpr();
            }
            break;
        case Int52RepUse:
            int52Value.emplace(this, valueEdge);
            valueGPR = int52Value->gpr();
            break;
        case HeapBigIntUse:
            bigIntValue.emplace(this, valueEdge);
            valueGPR = bigIntValue->gpr();
            speculateHeapBigInt(valueEdge, valueGPR);
            break;
        default:
            RELEASE_ASSERT_NOT_REACHED();
        }

        GPRTemporary temp1(this);
        GPRTemporary temp2(this);
        GPRTemporary temp3(this);

        GPRReg t1 = temp1.gpr();
        GPRReg t2 = temp2.gpr();
        GPRReg t3 = temp3.gpr();

        std::optional<SpeculateBooleanOperand> isLittleEndianOperand;
        if (m_graph.varArgChild(node, 3))
            isLittleEndianOperand.emplace(this, m_graph.varArgChild(node, 3));
        GPRReg isLittleEndianGPR = isLittleEndianOperand ? isLittleEndianOperand->gpr() : InvalidGPRReg;

        if (data.isResizable)
            loadTypedArrayLength(dataViewGPR, t1, t2, t1, TypeDataView);
        else {
            if (!m_graph.isNeverResizableOrGrowableSharedTypedArrayIncludingDataView(m_state.forNode(m_graph.varArgChild(node, 0))))
                speculationCheck(UnexpectedResizableArrayBufferView, JSValueSource(dataViewGPR), node, branchTest8(NonZero, Address(dataViewGPR, JSArrayBufferView::offsetOfMode()), TrustedImm32(isResizableOrGrowableSharedMode)));
#if USE(LARGE_TYPED_ARRAYS)
            load64(Address(dataViewGPR, JSArrayBufferView::offsetOfLength()), t1);
#else
            // No need for an explicit check against 0 here, negative indices are caught by the comparison with length right after
            load32(Address(dataViewGPR, JSArrayBufferView::offsetOfLength()), t1);
#endif
        }

        speculationCheck(OutOfBounds, JSValueSource(), node, branch32(LessThan, indexGPR, TrustedImm32(0)));
        zeroExtend32ToWord(indexGPR, t2);
        if (data.byteSize > 1)
            add64(TrustedImm32(data.byteSize - 1), t2);
        speculationCheck(OutOfBounds, JSValueSource(), node, branch64(AboveOrEqual, t2, t1));

        loadPtr(Address(dataViewGPR, JSArrayBufferView::offsetOfVector()), t2);
        cageTypedArrayStorage(dataViewGPR, t2);

        zeroExtend32ToWord(indexGPR, t1);
        auto baseIndex = BaseIndex(t2, t1, TimesOne);

        if (data.isFloatingPoint) {
            ASSERT(valueEdge.useKind() == DoubleRepUse);
            RELEASE_ASSERT(valueFPR != InvalidFPRReg);
            if (data.byteSize == 2) {
                RELEASE_ASSERT(tempFPR != InvalidFPRReg);
                convertDoubleToFloat16(valueFPR, tempFPR);

                auto emitLittleEndianCode = [&] {
                    storeFloat16(tempFPR, baseIndex);
                };

                auto emitBigEndianCode = [&] {
                    moveFloat16To16(tempFPR, t3);
                    byteSwap16(t3);
                    store16(t3, baseIndex);
                };

                if (data.isLittleEndian == TriState::False)
                    emitBigEndianCode();
                else if (data.isLittleEndian == TriState::True)
                    emitLittleEndianCode();
                else {
                    RELEASE_ASSERT(isLittleEndianGPR != InvalidGPRReg);
                    auto isBigEndian = branchTest32(Zero, isLittleEndianGPR, TrustedImm32(1));
                    emitLittleEndianCode();
                    auto done = jump();
                    isBigEndian.link(this);
                    emitBigEndianCode();
                    done.link(this);
                }
            } else if (data.byteSize == 4) {
                RELEASE_ASSERT(tempFPR != InvalidFPRReg);
                convertDoubleToFloat(valueFPR, tempFPR);

                auto emitLittleEndianCode = [&] {
                    storeFloat(tempFPR, baseIndex);
                };

                auto emitBigEndianCode = [&] {
                    moveFloatTo32(tempFPR, t3);
                    byteSwap32(t3);
                    store32(t3, baseIndex);
                };

                if (data.isLittleEndian == TriState::False)
                    emitBigEndianCode();
                else if (data.isLittleEndian == TriState::True)
                    emitLittleEndianCode();
                else {
                    RELEASE_ASSERT(isLittleEndianGPR != InvalidGPRReg);
                    auto isBigEndian = branchTest32(Zero, isLittleEndianGPR, TrustedImm32(1));
                    emitLittleEndianCode();
                    auto done = jump();
                    isBigEndian.link(this);
                    emitBigEndianCode();
                    done.link(this);
                }
            } else {
                RELEASE_ASSERT(data.byteSize == 8);
                RELEASE_ASSERT(valueFPR != InvalidFPRReg);

                auto emitLittleEndianCode = [&] {
                    storeDouble(valueFPR, baseIndex);
                };
                auto emitBigEndianCode = [&] {
                    moveDoubleTo64(valueFPR, t3);
                    byteSwap64(t3);
                    store64(t3, baseIndex);
                };

                if (data.isLittleEndian == TriState::False)
                    emitBigEndianCode();
                else if (data.isLittleEndian == TriState::True)
                    emitLittleEndianCode();
                else {
                    RELEASE_ASSERT(isLittleEndianGPR != InvalidGPRReg);
                    auto isBigEndian = branchTest32(Zero, isLittleEndianGPR, TrustedImm32(1));
                    emitLittleEndianCode();
                    auto done = jump();
                    isBigEndian.link(this);
                    emitBigEndianCode();
                    done.link(this);
                }
            }
        } else {
            switch (data.byteSize) {
            case 1:
                RELEASE_ASSERT(valueEdge.useKind() == Int32Use);
                RELEASE_ASSERT(valueGPR != InvalidGPRReg);
                store8(valueGPR, baseIndex);
                break;
            case 2: {
                RELEASE_ASSERT(valueEdge.useKind() == Int32Use);
                RELEASE_ASSERT(valueGPR != InvalidGPRReg);

                auto emitLittleEndianCode = [&] {
                    store16(valueGPR, baseIndex);
                };
                auto emitBigEndianCode = [&] {
                    move(valueGPR, t3);
                    byteSwap16(t3);
                    store16(t3, baseIndex);
                };

                if (data.isLittleEndian == TriState::False)
                    emitBigEndianCode();
                else if (data.isLittleEndian == TriState::True)
                    emitLittleEndianCode();
                else {
                    RELEASE_ASSERT(isLittleEndianGPR != InvalidGPRReg);
                    auto isBigEndian = branchTest32(Zero, isLittleEndianGPR, TrustedImm32(1));
                    emitLittleEndianCode();
                    auto done = jump();
                    isBigEndian.link(this);
                    emitBigEndianCode();
                    done.link(this);
                }
                break;
            }
            case 4: {
                RELEASE_ASSERT(valueEdge.useKind() == Int32Use || valueEdge.useKind() == Int52RepUse);

                auto emitLittleEndianCode = [&] {
                    store32(valueGPR, baseIndex);
                };

                auto emitBigEndianCode = [&] {
                    zeroExtend32ToWord(valueGPR, t3);
                    byteSwap32(t3);
                    store32(t3, baseIndex);
                };

                if (data.isLittleEndian == TriState::False)
                    emitBigEndianCode();
                else if (data.isLittleEndian == TriState::True)
                    emitLittleEndianCode();
                else {
                    RELEASE_ASSERT(isLittleEndianGPR != InvalidGPRReg);
                    auto isBigEndian = branchTest32(Zero, isLittleEndianGPR, TrustedImm32(1));
                    emitLittleEndianCode();
                    auto done = jump();
                    isBigEndian.link(this);
                    emitBigEndianCode();
                    done.link(this);
                }

                break;
            }
            case 8: {
                RELEASE_ASSERT(valueEdge.useKind() == HeapBigIntUse);
                RELEASE_ASSERT(valueGPR != InvalidGPRReg);

                toBigInt64(valueGPR, t3);

                if (data.isLittleEndian == TriState::False)
                    byteSwap64(t3);
                else if (data.isLittleEndian == TriState::Indeterminate) {
                    RELEASE_ASSERT(isLittleEndianGPR != InvalidGPRReg);
                    auto isLittleEndian = branchTest32(NonZero, isLittleEndianGPR, TrustedImm32(1));
                    byteSwap64(t3);
                    isLittleEndian.link(this);
                }
                store64(t3, baseIndex);

                break;
            }
            default:
                RELEASE_ASSERT_NOT_REACHED();
            }
        }

        noResult(node);
        break;
    }

    case ResolvePromiseFirstResolving:
        compileResolvePromiseFirstResolving(node);
        break;

    case RejectPromiseFirstResolving:
        compileRejectPromiseFirstResolving(node);
        break;

    case FulfillPromiseFirstResolving:
        compileFulfillPromiseFirstResolving(node);
        break;

    case NewResolvedPromise:
        compileNewResolvedPromise(node);
        break;

    case NewRejectedPromise:
        compileNewRejectedPromise(node);
        break;

    case PromiseResolve:
        compilePromiseResolve(node);
        break;

    case PromiseReject:
        compilePromiseReject(node);
        break;

    case PromiseThen:
        compilePromiseThen(node);
        break;

    case PerformPromiseThen:
        compilePerformPromiseThen(node);
        break;

    case PerformPromiseThenOneHandler:
        compilePerformPromiseThenOneHandler(node);
        break;

#if ENABLE(FTL_JIT)        
    case CheckTierUpInLoop: {
        Jump callTierUp = branchAdd32(PositiveOrZero, TrustedImm32(Options::ftlTierUpCounterIncrementForLoop()), Address(GPRInfo::jitDataRegister, JITData::offsetOfTierUpCounter()));
        BytecodeIndex bytecodeIndex = node->origin.semantic.bytecodeIndex();
        addSlowPathGenerator(slowPathCall(callTierUp, this, operationTriggerTierUpNowInLoop, SpillRegistersMode::NeedToSpill, ExceptionCheckRequirement::CheckNotNeeded, NoResult, TrustedImmPtr(&vm()), TrustedImm32(bytecodeIndex.asBits())));
        break;
    }
        
    case CheckTierUpAtReturn: {
        Jump callTierUp = branchAdd32(PositiveOrZero, TrustedImm32(Options::ftlTierUpCounterIncrementForReturn()), Address(GPRInfo::jitDataRegister, JITData::offsetOfTierUpCounter()));
        addSlowPathGenerator(slowPathCall(callTierUp, this, operationTriggerTierUpNow, SpillRegistersMode::NeedToSpill, ExceptionCheckRequirement::CheckNotNeeded, NoResult, TrustedImmPtr(&vm())));
        break;
    }
        
    case CheckTierUpAndOSREnter: {
        ASSERT(!node->origin.semantic.inlineCallFrame());

        GPRTemporary temp(this);
        GPRReg tempGPR = temp.gpr();

        BytecodeIndex bytecodeIndex = node->origin.semantic.bytecodeIndex();
        RefPtr jitCode = this->jitCode();
        auto triggerIterator = jitCode->tierUpEntryTriggers.find(bytecodeIndex);
        DFG_ASSERT(m_graph, node, triggerIterator != jitCode->tierUpEntryTriggers.end());
        JITCode::TriggerReason* forceEntryTrigger = &(jitCode->tierUpEntryTriggers.find(bytecodeIndex)->value);
        static_assert(!static_cast<uint8_t>(JITCode::TriggerReason::DontTrigger), "the JIT code assumes non-zero means 'enter'");
        static_assert(sizeof(JITCode::TriggerReason) == 1, "branchTest8 assumes this size");

        Jump forceOSREntry = branchTest8(NonZero, AbsoluteAddress(forceEntryTrigger));
        Jump overflowedCounter = branchAdd32(PositiveOrZero, TrustedImm32(Options::ftlTierUpCounterIncrementForLoop()), Address(GPRInfo::jitDataRegister, JITData::offsetOfTierUpCounter()));
        Label toNextOperation = label();

        Vector<SilentRegisterSavePlan> savePlans;
        silentSpillAllRegistersImpl(false, savePlans, tempGPR);

        unsigned streamIndex = m_stream.size();
        jitCode->bytecodeIndexToStreamIndex.add(bytecodeIndex, streamIndex);

        addSlowPathGeneratorLambda([=, this]() {
            forceOSREntry.link(this);
            overflowedCounter.link(this);

            silentSpill(savePlans);
            callOperationWithoutExceptionCheck(operationTriggerOSREntryNow, tempGPR, TrustedImmPtr(&vm()), TrustedImm32(bytecodeIndex.asBits()));

            if (savePlans.isEmpty())
                branchTestPtr(Zero, tempGPR).linkTo(toNextOperation, this);
            else {
                Jump osrEnter = branchTestPtr(NonZero, tempGPR);
                silentFill(savePlans);
                jump().linkTo(toNextOperation, this);
                osrEnter.link(this);
            }
            emitRestoreCalleeSaves();
            farJump(tempGPR, GPRInfo::callFrameRegister);
            // Silence our assertions here since this doesn't return to this function.
            m_underSilentSpill = false;
        });
        break;
    }

#else // ENABLE(FTL_JIT)
    case CheckTierUpInLoop:
    case CheckTierUpAtReturn:
    case CheckTierUpAndOSREnter:
        DFG_CRASH(m_graph, node, "Unexpected tier-up node"_s);
        break;
#endif // ENABLE(FTL_JIT)

    case FilterCallLinkStatus:
    case FilterGetByStatus:
    case FilterPutByStatus:
    case FilterInByStatus:
    case FilterDeleteByStatus:
    case FilterCheckPrivateBrandStatus:
    case FilterSetPrivateBrandStatus:
        m_interpreter.filterICStatus(node);
        noResult(node);
        break;

    case LastNodeType:
    case EntrySwitch:
    case InitializeEntrypointArguments:
    case Phi:
    case Upsilon:
    case ExtractOSREntryLocal:
    case AssertInBounds:
    case CheckInBounds:
    case CheckInBoundsInt52:
    case ArithIMul:
    case MultiGetByOffset:
    case MultiPutByOffset:
    case MultiDeleteByOffset:
    case FiatInt52:
    case CheckBadValue:
    case BottomValue:
    case PhantomNewObject:
    case PhantomNewArrayWithButterfly:
    case PhantomNewButterflyWithSize:
    case PhantomNewFunction:
    case PhantomNewGeneratorFunction:
    case PhantomNewAsyncFunction:
    case PhantomNewAsyncGeneratorFunction:
    case PhantomNewInternalFieldObject:
    case PhantomNewPromise:
    case PhantomCreateActivation:
    case PhantomNewRegExp:
    case GetMyArgumentByVal:
    case GetMyArgumentByValOutOfBounds:
    case GetVectorLength:
    case PutHint:
    case CheckStructureImmediate:
    case MaterializeNewArrayWithButterfly:
    case MaterializeCreateActivation:
    case MaterializeNewInternalFieldObject:
    case PutStack:
    case KillStack:
    case GetStack:
    case PhantomCreateRest:
    case PhantomSpread:
    case PhantomNewArrayWithSpread:
    case PhantomNewArrayBuffer:
    case IdentityWithProfile:
    case CPUIntrinsic:
    case CallWasm:
    case TailCallInlinedCallerWasm:
        DFG_CRASH(m_graph, node, "Unexpected node"_s);
        break;
    }

    if (!m_compileOkay)
        return;
    
    if (node->hasResult() && node->mustGenerate())
        use(node);
}

void SpeculativeJIT::moveTrueTo(GPRReg gpr)
{
    move(TrustedImm32(JSValue::ValueTrue), gpr);
}

void SpeculativeJIT::moveFalseTo(GPRReg gpr)
{
    move(TrustedImm32(JSValue::ValueFalse), gpr);
}

void SpeculativeJIT::blessBoolean(GPRReg gpr)
{
    or32(TrustedImm32(JSValue::ValueFalse), gpr);
}

void SpeculativeJIT::convertAnyInt(Edge valueEdge, GPRReg resultGPR, bool canIgnoreNegativeZero)
{
    JSValueOperand value(this, valueEdge, ManualOperandSpeculation);
    GPRTemporary scratch1(this);
    FPRTemporary scratch2(this);
    FPRTemporary scratch3(this);

    GPRReg valueGPR = value.gpr();
    GPRReg scratch1GPR = scratch1.gpr();
    FPRReg scratch2FPR = scratch2.fpr();
    FPRReg scratch3FPR = scratch3.fpr();

    JumpList failureCases;

    failureCases.append(branchIfNotNumber(valueGPR));
    Jump notInt32 = branchIfNotInt32(valueGPR);
    signExtend32ToPtr(valueGPR, resultGPR);
    auto done = jump();

    notInt32.link(this);
    unboxDouble(valueGPR, resultGPR, scratch2FPR);
    branchConvertDoubleToInt52(scratch2FPR, resultGPR, failureCases, scratch1GPR, scratch3FPR, canIgnoreNegativeZero);
    done.link(this);

    auto filter = SpecInt32Only | SpecAnyIntAsDouble;
    if (canIgnoreNegativeZero)
        filter |= SpecDoubleReal;
    m_interpreter.filter(valueEdge, filter);
    speculationCheck(BadType, JSValueSource(valueGPR), valueEdge.node(), failureCases);
}

void SpeculativeJIT::speculateAnyInt(Edge edge)
{
    if (!needsTypeCheck(edge, SpecInt32Only | SpecAnyIntAsDouble))
        return;

    constexpr bool canIgnoreNegativeZero = false;
    GPRTemporary temp(this);
    convertAnyInt(edge, temp.gpr(), canIgnoreNegativeZero);
}

void SpeculativeJIT::speculateInt32(Edge edge, GPRReg valueGPR)
{
    DFG_TYPE_CHECK(JSValueSource(valueGPR), edge, SpecInt32Only, branchIfNotInt32(valueGPR));
}

void SpeculativeJIT::speculateDoubleRepAnyInt(Edge edge)
{
    if (!needsTypeCheck(edge, SpecAnyIntAsDouble))
        return;

    SpeculateDoubleOperand value(this, edge);
    GPRTemporary result(this);
    GPRTemporary scratch1(this);
    FPRTemporary scratch2(this);

    FPRReg valueFPR = value.fpr();
    GPRReg resultGPR = result.gpr();
    GPRReg scratch1GPR = scratch1.gpr();
    FPRReg scratch2FPR = scratch2.fpr();

    JumpList failureCases;
    constexpr bool canIgnoreNegativeZero = false;
    branchConvertDoubleToInt52(valueFPR, resultGPR, failureCases, scratch1GPR, scratch2FPR, canIgnoreNegativeZero);
    DFG_TYPE_CHECK(JSValueSource(), edge, SpecAnyIntAsDouble, failureCases);
}

void SpeculativeJIT::compileArithRandom(Node* node)
{
    JSGlobalObject* globalObject = m_graph.globalObjectFor(node->origin.semantic);
    GPRTemporary temp1(this);
    GPRTemporary temp2(this);
    GPRTemporary temp3(this);
    FPRTemporary result(this);
    emitRandomThunk(globalObject, temp1.gpr(), temp2.gpr(), temp3.gpr(), result.fpr());
    doubleResult(result.fpr(), node);
}

void SpeculativeJIT::compileDateGetStorage(Node* node)
{
    SpeculateCellOperand base(this, node->child1());
    GPRTemporary result(this);

    GPRReg baseGPR = base.gpr();
    GPRReg resultGPR = result.gpr();

    speculateDateObject(node->child1(), baseGPR);

    load64(Address(baseGPR, node->isUTC() ? DateInstance::offsetOfCachedGregorianDateTimeUTC() : DateInstance::offsetOfCachedGregorianDateTime()), resultGPR);
    auto slowCase = branchTest64(Zero, resultGPR, TrustedImm64(PlainGregorianDateTime::validityMask));

    addSlowPathGenerator(slowPathCall(slowCase, this, node->isUTC() ? operationDateGetStorageUTC : operationDateGetStorage, NeedToSpill, ExceptionCheckRequirement::CheckNotNeeded, resultGPR, TrustedImmPtr(&vm()), baseGPR));

    storageResult(resultGPR, node);
}

void SpeculativeJIT::compileDateGetInt32OrNaN(Node* node)
{
    StorageOperand storage(this, node->child1());
    GPRTemporary result(this);

    GPRReg storageGPR = storage.gpr();
    GPRReg resultGPR = result.gpr();

    auto emitGetCodeWithCallback = [&] (unsigned fieldOffset, uint64_t fieldMask, unsigned fieldWidth, bool isSigned, auto callback) {
        moveTrustedValue(jsNaN(), resultGPR);
        auto isInvalid = branchTest64(Zero, storageGPR);

        if (isSigned) {
#if CPU(ARM64)
            UNUSED_PARAM(fieldMask);
            extractSignedBitfield64(storageGPR, TrustedImm32(fieldOffset), TrustedImm32(fieldWidth), resultGPR);
#else
            move(storageGPR, resultGPR);
            lshift64(TrustedImm32(64 - fieldWidth - fieldOffset), resultGPR);
            rshift64(TrustedImm32(64 - fieldWidth), resultGPR);
#endif
        } else {
#if CPU(ARM64)
            UNUSED_PARAM(fieldMask);
            extractUnsignedBitfield64(storageGPR, TrustedImm32(fieldOffset), TrustedImm32(fieldWidth), resultGPR);
#else
            move(storageGPR, resultGPR);
            urshift64(TrustedImm32(fieldOffset), resultGPR);
            and64(TrustedImm32(static_cast<int32_t>(fieldMask)), resultGPR);
#endif
        }
        callback(resultGPR);
        // A signed field arrives sign-extended across all 64 bits, and boxInt32 only ORs in the
        // number tag, so the high half has to be cleared or the boxed value is non-canonical.
        if (isSigned)
            zeroExtend32ToWord(resultGPR, resultGPR);
        boxInt32(resultGPR, resultGPR);

        isInvalid.link(this);
        jsValueResult(resultGPR, node);
    };

    auto emitGetCode = [&] (unsigned fieldOffset, uint64_t fieldMask, unsigned fieldWidth, bool isSigned) {
        emitGetCodeWithCallback(fieldOffset, fieldMask, fieldWidth, isSigned, [](GPRReg) { });
    };

    switch (node->intrinsic()) {
    case DatePrototypeGetFullYearIntrinsic:
    case DatePrototypeGetUTCFullYearIntrinsic:
        emitGetCode(PlainGregorianDateTime::yearOffset, PlainGregorianDateTime::yearMask, PlainGregorianDateTime::yearWidth, /* isSigned */ true);
        break;
    case DatePrototypeGetMonthIntrinsic:
    case DatePrototypeGetUTCMonthIntrinsic:
        emitGetCode(PlainGregorianDateTime::monthOffset, PlainGregorianDateTime::monthMask, PlainGregorianDateTime::monthWidth, /* isSigned */ false);
        break;
    case DatePrototypeGetDateIntrinsic:
    case DatePrototypeGetUTCDateIntrinsic:
        emitGetCode(PlainGregorianDateTime::monthDayOffset, PlainGregorianDateTime::monthDayMask, PlainGregorianDateTime::monthDayWidth, /* isSigned */ false);
        break;
    case DatePrototypeGetDayIntrinsic:
    case DatePrototypeGetUTCDayIntrinsic:
        emitGetCode(PlainGregorianDateTime::weekDayOffset, PlainGregorianDateTime::weekDayMask, PlainGregorianDateTime::weekDayWidth, /* isSigned */ false);
        break;
    case DatePrototypeGetHoursIntrinsic:
    case DatePrototypeGetUTCHoursIntrinsic:
        emitGetCode(PlainGregorianDateTime::hourOffset, PlainGregorianDateTime::hourMask, PlainGregorianDateTime::hourWidth, /* isSigned */ false);
        break;
    case DatePrototypeGetMinutesIntrinsic:
    case DatePrototypeGetUTCMinutesIntrinsic:
        emitGetCode(PlainGregorianDateTime::minuteOffset, PlainGregorianDateTime::minuteMask, PlainGregorianDateTime::minuteWidth, /* isSigned */ false);
        break;
    case DatePrototypeGetSecondsIntrinsic:
    case DatePrototypeGetUTCSecondsIntrinsic:
        emitGetCode(PlainGregorianDateTime::secondOffset, PlainGregorianDateTime::secondMask, PlainGregorianDateTime::secondWidth, /* isSigned */ false);
        break;

    case DatePrototypeGetTimezoneOffsetIntrinsic:
        emitGetCodeWithCallback(PlainGregorianDateTime::utcOffsetInMinuteOffset, PlainGregorianDateTime::utcOffsetInMinuteMask, PlainGregorianDateTime::utcOffsetInMinuteWidth, /* isSigned */ true, [&](GPRReg offsetGPR) {
            neg32(offsetGPR);
        });
        break;

    case DatePrototypeGetYearIntrinsic:
        emitGetCodeWithCallback(PlainGregorianDateTime::yearOffset, PlainGregorianDateTime::yearMask, PlainGregorianDateTime::yearWidth, /* isSigned */ true, [&](GPRReg yearGPR) {
            sub32(TrustedImm32(1900), yearGPR);
        });
        break;

    default:
        RELEASE_ASSERT_NOT_REACHED();
    }
}

// No time zone offset is ever a sub-second amount, so the local and UTC forms agree.
void SpeculativeJIT::compileDateGetMilliseconds(Node* node)
{
    SpeculateCellOperand base(this, node->child1());
    GPRTemporary result(this);
    FPRTemporary temp1(this);
    FPRTemporary temp2(this);
    FPRTemporary temp3(this);

    GPRReg baseGPR = base.gpr();
    GPRReg resultGPR = result.gpr();
    FPRReg temp1FPR = temp1.fpr();
    FPRReg temp2FPR = temp2.fpr();
    FPRReg temp3FPR = temp3.fpr();

    speculateDateObject(node->child1(), baseGPR);

    moveTrustedValue(jsNaN(), resultGPR);
    loadDouble(Address(baseGPR, DateInstance::offsetOfInternalNumber()), temp1FPR);
    auto isNaN = branchIfNaN(temp1FPR);

    move64ToDouble(TrustedImm64(std::bit_cast<uint64_t>(static_cast<double>(msPerSecond))), temp2FPR);
    divDouble(temp1FPR, temp2FPR, temp3FPR);
    floorDouble(temp3FPR, temp3FPR);
    mulDouble(temp3FPR, temp2FPR, temp3FPR);
    subDouble(temp1FPR, temp3FPR, temp1FPR);
    truncateDoubleToInt32(temp1FPR, resultGPR);
    boxInt32(resultGPR, resultGPR);

    isNaN.link(this);
    jsValueResult(resultGPR, node);
}

void SpeculativeJIT::compileDateGetTime(Node* node)
{
    SpeculateCellOperand base(this, node->child1());
    FPRTemporary result(this);

    GPRReg baseGPR = base.gpr();
    FPRReg resultFPR = result.fpr();

    speculateDateObject(node->child1(), baseGPR);

    loadDouble(Address(baseGPR, DateInstance::offsetOfInternalNumber()), resultFPR);
    doubleResult(resultFPR, node);
}

void SpeculativeJIT::compileDateSet(Node* node)
{
    SpeculateCellOperand base(this, node->child1());
    SpeculateDoubleOperand time(this, node->child2());

    FPRTemporary scratch1(this);
    FPRTemporary scratch2(this);
    FPRTemporary scratch3(this);
    FPRTemporary scratch4(this);

    GPRReg baseGPR = base.gpr();
    FPRReg timeFPR = time.fpr();
    FPRReg scratch1FPR = scratch1.fpr();
    FPRReg scratch2FPR = scratch2.fpr();
    FPRReg scratch3FPR = scratch3.fpr();
    FPRReg scratch4FPR = scratch4.fpr();

    speculateDateObject(node->child1(), baseGPR);

    roundTowardZeroDouble(timeFPR, scratch1FPR);
    moveZeroToDouble(scratch2FPR);
    addDouble(scratch2FPR, scratch1FPR);

    move64ToDouble(TrustedImm64(std::bit_cast<uint64_t>(static_cast<double>(WTF::maxECMAScriptTime))), scratch3FPR);
    move64ToDouble(TrustedImm64(std::bit_cast<uint64_t>(PNaN)), scratch4FPR);
    absDouble(timeFPR, scratch2FPR);
    moveDoubleConditionallyDouble(DoubleGreaterThanOrUnordered, scratch2FPR, scratch3FPR, scratch4FPR, scratch1FPR, scratch1FPR);

    storeDouble(scratch1FPR, Address(baseGPR, DateInstance::offsetOfInternalNumber()));
    store64(TrustedImm64(PlainGregorianDateTime::staleMarker().payload()), Address(baseGPR, DateInstance::offsetOfCachedGregorianDateTime()));
    store64(TrustedImm64(PlainGregorianDateTime::staleMarker().payload()), Address(baseGPR, DateInstance::offsetOfCachedGregorianDateTimeUTC()));
    doubleResult(scratch1FPR, node);
}

void SpeculativeJIT::compileGetByValWithThis(Node* node)
{
    JSValueOperand base(this, node->child1(), ManualOperandSpeculation);
    JSValueOperand thisValue(this, node->child2(), ManualOperandSpeculation);
    JSValueOperand property(this, node->child3(), ManualOperandSpeculation);

    GPRReg baseGPR = base.gpr();
    GPRReg thisValueGPR = thisValue.gpr();
    GPRReg propertyGPR = property.gpr();

    speculate(node, node->child1());
    speculate(node, node->child2());
    speculate(node, node->child3());

    flushRegisters();
    GPRFlushedCallResult result(this);
    GPRReg resultGPR = result.gpr();

    CodeOrigin codeOrigin = node->origin.semantic;
    CallSiteIndex callSite = recordCallSiteAndGenerateExceptionHandlingOSRExitIfNeeded(codeOrigin, m_stream.size());
    RegisterSet usedRegisters = this->usedRegisters();

    auto [ propertyCache, propertyCacheConstant ] = addPropertyInlineCache();
    shuffleRegisters<GPRReg, 3>(
        {
            baseGPR,
            propertyGPR,
            thisValueGPR,
        },
        {
            BaselineJITRegisters::GetByValWithThis::baseGPR,
            BaselineJITRegisters::GetByValWithThis::propertyGPR,
            BaselineJITRegisters::GetByValWithThis::thisGPR,
        });
    addPtr(TrustedImm32(JITData::offsetOfDummyArrayProfile()), GPRInfo::jitDataRegister, BaselineJITRegisters::GetByValWithThis::profileGPR);
    JITGetByValWithThisGenerator gen(
        codeBlock(), propertyCache, JITType::DFGJIT, codeOrigin, callSite, AccessType::GetByValWithThis, usedRegisters,
        BaselineJITRegisters::GetByValWithThis::baseGPR, BaselineJITRegisters::GetByValWithThis::propertyGPR, BaselineJITRegisters::GetByValWithThis::thisGPR, resultGPR, BaselineJITRegisters::GetByValWithThis::profileGPR, BaselineJITRegisters::GetByValWithThis::propertyCacheGPR);
    JumpList slowCases;
    if (!m_state.forNode(node->child1()).isType(SpecCell))
        slowCases.append(branchIfNotCell(BaselineJITRegisters::GetByValWithThis::baseGPR));

    WTF::visit([&](auto* propertyCache) {
        if (m_state.forNode(node->child3()).isType(SpecString))
            propertyCache->propertyIsString = true;
        else if (m_state.forNode(node->child3()).isType(SpecInt32Only))
            propertyCache->propertyIsInt32 = true;
        else if (m_state.forNode(node->child3()).isType(SpecSymbol))
            propertyCache->propertyIsSymbol = true;
    }, propertyCache);

    loadPropertyInlineCache(propertyCacheConstant, BaselineJITRegisters::GetByValWithThis::propertyCacheGPR);
    gen.generateDataICFastPath(*this);
    auto slowPath = slowPathICCall(
        slowCases, this, propertyCacheConstant, BaselineJITRegisters::GetByValWithThis::propertyCacheGPR, Address(BaselineJITRegisters::GetByValWithThis::propertyCacheGPR, HandlerPropertyInlineCache::offsetOfSlowOperation()), operationGetByValWithThisOptimize,
        resultGPR, BaselineJITRegisters::GetByValWithThis::baseGPR, BaselineJITRegisters::GetByValWithThis::propertyGPR, BaselineJITRegisters::GetByValWithThis::thisGPR, BaselineJITRegisters::GetByValWithThis::propertyCacheGPR, BaselineJITRegisters::GetByValWithThis::profileGPR);

    addGetByValWithThis(gen, slowPath.get());
    addSlowPathGenerator(WTF::move(slowPath));

    jsValueResult(resultGPR, node);
}

void SpeculativeJIT::compileGetById(Node* node, AccessType accessType)
{
    ASSERT(accessType == AccessType::GetById || accessType == AccessType::GetByIdDirect);
    CacheType cacheType = CacheType::GetByIdSelf;
    if (node->cacheableIdentifier() == Identifiers::lengthAtom())
        cacheType = CacheType::ArrayLength;
    else if (accessType == AccessType::GetById)
        cacheType = node->cacheType();

    switch (node->child1().useKind()) {
    case CellUse: {
        SpeculateCellOperand base(this, node->child1());

        GPRReg baseGPR { base.gpr() };

        flushRegisters();
        GPRFlushedCallResult result(this);
        GPRReg resultGPR = result.gpr();

        constexpr bool needsBaseCellCheck = false;
        cachedGetById(node, node->origin.semantic, baseGPR, resultGPR, node->cacheableIdentifier(), needsBaseCellCheck, accessType, cacheType);
        jsValueResult(resultGPR, node, DataFormatJS);
        break;
    }

    case UntypedUse: {
        JSValueOperand base(this, node->child1());

        GPRReg baseGPR = base.gpr();

        flushRegisters();
        GPRFlushedCallResult result(this);
        GPRReg resultGPR = result.gpr();

        constexpr bool needsBaseCellCheck = true;
        cachedGetById(node, node->origin.semantic, baseGPR, resultGPR, node->cacheableIdentifier(), needsBaseCellCheck, accessType, cacheType);
        jsValueResult(resultGPR, node, DataFormatJS);
        break;
    }

    default:
        DFG_CRASH(m_graph, node, "Bad use kind"_s);
        break;
    }
}

void SpeculativeJIT::compileDeleteById(Node* node)
{
    if (node->child1().useKind() == CellUse) {
        SpeculateCellOperand base(this, node->child1());

        GPRReg baseGPR = base.gpr();

        flushRegisters();
        GPRFlushedCallResult result(this);
        GPRReg resultGPR = result.gpr();

        CodeOrigin codeOrigin = node->origin.semantic;
        CallSiteIndex callSite = recordCallSiteAndGenerateExceptionHandlingOSRExitIfNeeded(codeOrigin, m_stream.size());
        RegisterSet usedRegisters = this->usedRegisters();

        auto [ propertyCache, propertyCacheConstant ] = addPropertyInlineCache();
        shuffleRegisters<GPRReg, 1>(
            {
                baseGPR,
            },
            {
                BaselineJITRegisters::DelById::baseGPR,
            });
        JITDelByIdGenerator gen(
            codeBlock(), propertyCache, JITType::DFGJIT, codeOrigin, callSite, node->ecmaMode().isStrict() ? AccessType::DeleteByIdStrict : AccessType::DeleteByIdSloppy, usedRegisters, node->cacheableIdentifier(),
            BaselineJITRegisters::DelById::baseGPR, resultGPR, BaselineJITRegisters::DelById::propertyCacheGPR);
        JumpList slowCases;

        auto* operation = node->ecmaMode().isStrict() ? operationDeleteByIdStrictOptimize : operationDeleteByIdSloppyOptimize;
        loadPropertyInlineCache(propertyCacheConstant, BaselineJITRegisters::DelById::propertyCacheGPR);
        gen.generateDataICFastPath(*this);
        ASSERT(!gen.propertyCache());
        auto slowPath = slowPathICCall(
            slowCases, this, propertyCacheConstant, BaselineJITRegisters::DelById::propertyCacheGPR, Address(BaselineJITRegisters::DelById::propertyCacheGPR, HandlerPropertyInlineCache::offsetOfSlowOperation()), operation,
            resultGPR, BaselineJITRegisters::DelById::baseGPR, BaselineJITRegisters::DelById::propertyCacheGPR);

        addDelById(gen, slowPath.get());
        addSlowPathGenerator(WTF::move(slowPath));

        unblessedBooleanResult(resultGPR, node);
        return;
    }

    // FIXME: We should use IC even if child1 is UntypedUse. In that case, we should emit write-barrier after the fast path of IC.
    // https://bugs.webkit.org/show_bug.cgi?id=209397
    ASSERT(node->child1().useKind() == UntypedUse);
    JSValueOperand base(this, node->child1());

    GPRReg baseGPR = base.gpr();

    flushRegisters();
    GPRFlushedCallResult result(this);
    GPRReg resultGPR = result.gpr();
    callOperation(node->ecmaMode().isStrict() ? operationDeleteByIdStrictGeneric : operationDeleteByIdSloppyGeneric, resultGPR, LinkableConstant::globalObject(*this, node), baseGPR, node->cacheableIdentifier().rawBits());

    unblessedBooleanResult(resultGPR, node);
}

void SpeculativeJIT::compileDeleteByVal(Node* node)
{
    if (node->child1().useKind() == CellUse) {
        SpeculateCellOperand base(this, node->child1());
        JSValueOperand key(this, node->child2(), ManualOperandSpeculation);

        GPRReg baseGPR = base.gpr();
        GPRReg keyGPR = key.gpr();

        speculate(node, node->child2());

        flushRegisters();
        GPRFlushedCallResult result(this);
        GPRReg resultGPR = result.gpr();

        CodeOrigin codeOrigin = node->origin.semantic;
        CallSiteIndex callSite = recordCallSiteAndGenerateExceptionHandlingOSRExitIfNeeded(codeOrigin, m_stream.size());
        RegisterSet usedRegisters = this->usedRegisters();

        auto [ propertyCache, propertyCacheConstant ] = addPropertyInlineCache();
        shuffleRegisters<GPRReg, 2>(
            {
                baseGPR,
                keyGPR,
            },
            {
                BaselineJITRegisters::DelByVal::baseGPR,
                BaselineJITRegisters::DelByVal::propertyGPR,
            });
        JITDelByValGenerator gen(
            codeBlock(), propertyCache, JITType::DFGJIT, codeOrigin, callSite, node->ecmaMode().isStrict() ? AccessType::DeleteByValStrict : AccessType::DeleteByValSloppy, usedRegisters,
            BaselineJITRegisters::DelByVal::baseGPR, BaselineJITRegisters::DelByVal::propertyGPR, resultGPR, BaselineJITRegisters::DelByVal::propertyCacheGPR);
        JumpList slowCases;

        auto* operation = node->ecmaMode().isStrict() ? operationDeleteByValStrictOptimize : operationDeleteByValSloppyOptimize;

        loadPropertyInlineCache(propertyCacheConstant, BaselineJITRegisters::DelByVal::propertyCacheGPR);
        gen.generateDataICFastPath(*this);
        ASSERT(!gen.propertyCache());
        auto slowPath = slowPathICCall(
            slowCases, this, propertyCacheConstant, BaselineJITRegisters::DelByVal::propertyCacheGPR, Address(BaselineJITRegisters::DelByVal::propertyCacheGPR, HandlerPropertyInlineCache::offsetOfSlowOperation()), operation,
            resultGPR, BaselineJITRegisters::DelByVal::baseGPR, BaselineJITRegisters::DelByVal::propertyGPR, BaselineJITRegisters::DelByVal::propertyCacheGPR);

        addDelByVal(gen, slowPath.get());
        addSlowPathGenerator(WTF::move(slowPath));

        unblessedBooleanResult(resultGPR, node);
        return;
    }

    // FIXME: We should use IC even if child1 is UntypedUse. In that case, we should emit write-barrier after the fast path of IC.
    // https://bugs.webkit.org/show_bug.cgi?id=209397
    JSValueOperand base(this, node->child1());
    JSValueOperand key(this, node->child2());

    GPRReg baseGPR = base.gpr();
    GPRReg keyGPR = key.gpr();

    flushRegisters();
    GPRFlushedCallResult result(this);
    GPRReg resultGPR = result.gpr();
    callOperation(node->ecmaMode().isStrict() ? operationDeleteByValStrictGeneric : operationDeleteByValSloppyGeneric, resultGPR, LinkableConstant::globalObject(*this, node), baseGPR, keyGPR);

    unblessedBooleanResult(resultGPR, node);
}

void SpeculativeJIT::compileInById(Node* node)
{
    SpeculateCellOperand base(this, node->child1());

    GPRReg baseGPR = base.gpr();

    flushRegisters();
    GPRFlushedCallResult result(this);
    GPRReg resultGPR = result.gpr();

    CodeOrigin codeOrigin = node->origin.semantic;
    CallSiteIndex callSite = recordCallSiteAndGenerateExceptionHandlingOSRExitIfNeeded(codeOrigin, m_stream.size());
    RegisterSet usedRegisters = this->usedRegisters();

    auto [ propertyCache, propertyCacheConstant ] = addPropertyInlineCache();
    shuffleRegisters<GPRReg, 1>(
        {
            baseGPR,
        },
        {
            BaselineJITRegisters::InById::baseGPR,
        });
    JITInByIdGenerator gen(
        codeBlock(), propertyCache, JITType::DFGJIT, codeOrigin, callSite, usedRegisters, node->cacheableIdentifier(),
        BaselineJITRegisters::InById::baseGPR, resultGPR, BaselineJITRegisters::InById::propertyCacheGPR);
    JumpList slowCases;

    loadPropertyInlineCache(propertyCacheConstant, BaselineJITRegisters::InById::propertyCacheGPR);
    gen.generateDataICFastPath(*this);
    ASSERT(!gen.propertyCache());
    auto slowPath = slowPathICCall(
        slowCases, this, propertyCacheConstant, BaselineJITRegisters::InById::propertyCacheGPR, Address(BaselineJITRegisters::InById::propertyCacheGPR, HandlerPropertyInlineCache::offsetOfSlowOperation()), operationInByIdOptimize,
        DontSpill, ExceptionCheckRequirement::CheckNeeded,
        resultGPR, BaselineJITRegisters::InById::baseGPR, BaselineJITRegisters::InById::propertyCacheGPR);

    addInById(gen, slowPath.get());
    addSlowPathGenerator(WTF::move(slowPath));
    addSlowPathGeneratorLambda([=, this]() mutable {
        gen.generateDataICSlowPath(*this);
    });

    blessedBooleanResult(resultGPR, node);
}

void SpeculativeJIT::compileInByVal(Node* node)
{
    SpeculateCellOperand base(this, node->child1());
    JSValueOperand key(this, node->child2());

    GPRReg baseGPR = base.gpr();
    GPRReg keyGPR = key.gpr();

    flushRegisters();
    GPRFlushedCallResult result(this);
    GPRReg resultGPR = result.gpr();

    CodeOrigin codeOrigin = node->origin.semantic;
    CallSiteIndex callSite = recordCallSiteAndGenerateExceptionHandlingOSRExitIfNeeded(codeOrigin, m_stream.size());
    RegisterSet usedRegisters = this->usedRegisters();

    auto [ propertyCache, propertyCacheConstant ] = addPropertyInlineCache();
    shuffleRegisters<GPRReg, 2>(
        {
            baseGPR,
            keyGPR,
        },
        {
            BaselineJITRegisters::InByVal::baseGPR,
            BaselineJITRegisters::InByVal::propertyGPR,
        });
    addPtr(TrustedImm32(JITData::offsetOfDummyArrayProfile()), GPRInfo::jitDataRegister, BaselineJITRegisters::InByVal::profileGPR);
    JITInByValGenerator gen(
        codeBlock(), propertyCache, JITType::DFGJIT, codeOrigin, callSite, AccessType::InByVal, usedRegisters,
        BaselineJITRegisters::InByVal::baseGPR, BaselineJITRegisters::InByVal::propertyGPR, resultGPR, BaselineJITRegisters::InByVal::profileGPR, BaselineJITRegisters::InByVal::propertyCacheGPR);
    JumpList slowCases;

    loadPropertyInlineCache(propertyCacheConstant, BaselineJITRegisters::InByVal::propertyCacheGPR);
    gen.generateDataICFastPath(*this);
    ASSERT(!gen.propertyCache());
    auto slowPath = slowPathICCall(
        slowCases, this, propertyCacheConstant, BaselineJITRegisters::InByVal::propertyCacheGPR, Address(BaselineJITRegisters::InByVal::propertyCacheGPR, HandlerPropertyInlineCache::offsetOfSlowOperation()), operationInByValOptimize,
        DontSpill, ExceptionCheckRequirement::CheckNeeded,
        resultGPR, BaselineJITRegisters::InByVal::baseGPR, BaselineJITRegisters::InByVal::propertyGPR, BaselineJITRegisters::InByVal::propertyCacheGPR, BaselineJITRegisters::InByVal::profileGPR);

    addInByVal(gen, slowPath.get());
    addSlowPathGenerator(WTF::move(slowPath));

    blessedBooleanResult(resultGPR, node);
}

void SpeculativeJIT::compileHasPrivate(Node* node, AccessType type)
{
    SpeculateCellOperand base(this, node->child1());
    SpeculateCellOperand propertyOrBrand(this, node->child2());

    GPRReg baseGPR = base.gpr();
    GPRReg propertyOrBrandGPR = propertyOrBrand.gpr();

    speculateSymbol(node->child2(), propertyOrBrandGPR);

    flushRegisters();
    GPRFlushedCallResult result(this);
    GPRReg resultGPR = result.gpr();

    CodeOrigin codeOrigin = node->origin.semantic;
    CallSiteIndex callSite = recordCallSiteAndGenerateExceptionHandlingOSRExitIfNeeded(codeOrigin, m_stream.size());
    RegisterSet usedRegisters = this->usedRegisters();

    auto [ propertyCache, propertyCacheConstant ] = addPropertyInlineCache();
    shuffleRegisters<GPRReg, 2>(
        {
            baseGPR,
            propertyOrBrandGPR,
        },
        {
            BaselineJITRegisters::InByVal::baseGPR,
            BaselineJITRegisters::InByVal::propertyGPR,
        });
    addPtr(TrustedImm32(JITData::offsetOfDummyArrayProfile()), GPRInfo::jitDataRegister, BaselineJITRegisters::InByVal::profileGPR);
    JITInByValGenerator gen(
        codeBlock(), propertyCache, JITType::DFGJIT, codeOrigin, callSite, type, usedRegisters,
        BaselineJITRegisters::InByVal::baseGPR, BaselineJITRegisters::InByVal::propertyGPR, resultGPR, BaselineJITRegisters::InByVal::profileGPR, BaselineJITRegisters::InByVal::propertyCacheGPR);
    JumpList slowCases;

    WTF::visit([&](auto* propertyCache) {
        propertyCache->propertyIsSymbol = true;
    }, propertyCache);

    loadPropertyInlineCache(propertyCacheConstant, BaselineJITRegisters::InByVal::propertyCacheGPR);
    gen.generateDataICFastPath(*this);
    ASSERT(!gen.propertyCache());
    auto slowPath = slowPathICCall(
        slowCases, this, propertyCacheConstant, BaselineJITRegisters::InByVal::propertyCacheGPR, Address(BaselineJITRegisters::InByVal::propertyCacheGPR, HandlerPropertyInlineCache::offsetOfSlowOperation()), type == AccessType::HasPrivateName ? operationHasPrivateNameOptimize : operationHasPrivateBrandOptimize,
        DontSpill, ExceptionCheckRequirement::CheckNeeded,
        resultGPR, BaselineJITRegisters::InByVal::baseGPR, BaselineJITRegisters::InByVal::propertyGPR, BaselineJITRegisters::InByVal::propertyCacheGPR);

    addInByVal(gen, slowPath.get());
    addSlowPathGenerator(WTF::move(slowPath));

    blessedBooleanResult(resultGPR, node);
}

void SpeculativeJIT::compileHasPrivateName(Node* node)
{
    compileHasPrivate(node, AccessType::HasPrivateName);
}

void SpeculativeJIT::compileHasPrivateBrand(Node* node)
{
    compileHasPrivate(node, AccessType::HasPrivateBrand);
}

void SpeculativeJIT::compilePutByVal(Node* node)
{
    ArrayMode arrayMode = node->arrayMode().modeForPut();
    Edge child1 = m_graph.varArgChild(node, 0);
    Edge child2 = m_graph.varArgChild(node, 1);
    Edge child3 = m_graph.varArgChild(node, 2);
    Edge child4 = m_graph.varArgChild(node, 3);

    switch (arrayMode.type()) {
    case Array::AnyTypedArray:
    case Array::ForceExit:
    case Array::SelectUsingArguments:
    case Array::SelectUsingPredictions:
    case Array::Unprofiled:
    case Array::String:
    case Array::DirectArguments:
    case Array::ScopedArguments:
    case Array::Undecided:
        DFG_CRASH(m_graph, node, "Bad array mode type"_s);
        break;
    case Array::BigInt64Array:
    case Array::BigUint64Array:
    case Array::Generic: {
        DFG_ASSERT(m_graph, node, node->op() == PutByVal || node->op() == PutByValDirect, node->op());
        if (m_graph.m_slowPutByVal.contains(node) || (child1.useKind() != CellUse && child1.useKind() != KnownCellUse)) {
            if (child1.useKind() == CellUse || child1.useKind() == KnownCellUse) {
                if (child2.useKind() == StringUse) {
                    compilePutByValForCellWithString(node);
                    break;
                }

                if (child2.useKind() == SymbolUse) {
                    compilePutByValForCellWithSymbol(node);
                    break;
                }
            }

            JSValueOperand base(this, child1);
            JSValueOperand property(this, child2);
            JSValueOperand value(this, child3);
            GPRReg baseGPR = base.gpr();
            GPRReg propertyGPR = property.gpr();
            GPRReg valueGPR = value.gpr();

            flushRegisters();
            if (node->op() == PutByValDirect)
                callOperation(node->ecmaMode().isStrict() ? operationDirectPutByValStrictGeneric : operationDirectPutByValSloppyGeneric, LinkableConstant::globalObject(*this, node), baseGPR, propertyGPR, valueGPR);
            else
                callOperation(node->ecmaMode().isStrict() ? operationPutByValStrictGeneric : operationPutByValSloppyGeneric, LinkableConstant::globalObject(*this, node), baseGPR, propertyGPR, valueGPR);

            noResult(node);
            break;
        }

        JSValueOperand base(this, child1, ManualOperandSpeculation);
        JSValueOperand property(this, child2, ManualOperandSpeculation);
        JSValueOperand value(this, child3, ManualOperandSpeculation);
        GPRReg baseGPR = base.gpr();
        GPRReg propertyGPR = property.gpr();
        GPRReg valueGPR = value.gpr();

        speculate(node, child1);
        speculate(node, child2);
        speculate(node, child3);

        flushRegisters();

        bool isDirect = node->op() == PutByValDirect;
        ECMAMode ecmaMode = node->ecmaMode();
        CodeOrigin codeOrigin = node->origin.semantic;
        CallSiteIndex callSite = recordCallSiteAndGenerateExceptionHandlingOSRExitIfNeeded(codeOrigin, m_stream.size());
        RegisterSet usedRegisters = this->usedRegisters();

        auto [ propertyCache, propertyCacheConstant ] = addPropertyInlineCache();
        shuffleRegisters<GPRReg, 3>(
            {
                baseGPR,
                propertyGPR,
                valueGPR,
            },
            {
                BaselineJITRegisters::PutByVal::baseGPR,
                BaselineJITRegisters::PutByVal::propertyGPR,
                BaselineJITRegisters::PutByVal::valueGPR,
            });
        addPtr(TrustedImm32(JITData::offsetOfDummyArrayProfile()), GPRInfo::jitDataRegister, BaselineJITRegisters::PutByVal::profileGPR);
        JITPutByValGenerator gen(
            codeBlock(), propertyCache, JITType::DFGJIT, codeOrigin, callSite, isDirect ? (ecmaMode.isStrict() ? AccessType::PutByValDirectStrict : AccessType::PutByValDirectSloppy) : (ecmaMode.isStrict() ? AccessType::PutByValStrict : AccessType::PutByValSloppy), usedRegisters,
            BaselineJITRegisters::PutByVal::baseGPR, BaselineJITRegisters::PutByVal::propertyGPR, BaselineJITRegisters::PutByVal::valueGPR, BaselineJITRegisters::PutByVal::profileGPR, BaselineJITRegisters::PutByVal::propertyCacheGPR);
        JumpList slowCases;

        WTF::visit([&](auto* propertyCache) {
            if (m_state.forNode(child2).isType(SpecString))
                propertyCache->propertyIsString = true;
            else if (m_state.forNode(child2).isType(SpecInt32Only))
                propertyCache->propertyIsInt32 = true;
            else if (m_state.forNode(child2).isType(SpecSymbol))
                propertyCache->propertyIsSymbol = true;
        }, propertyCache);

        auto operation = isDirect ? (ecmaMode.isStrict() ? operationDirectPutByValStrictOptimize : operationDirectPutByValSloppyOptimize) : (ecmaMode.isStrict() ? operationPutByValStrictOptimize : operationPutByValSloppyOptimize);
        loadPropertyInlineCache(propertyCacheConstant, BaselineJITRegisters::PutByVal::propertyCacheGPR);
        gen.generateDataICFastPath(*this);
        auto slowPath = slowPathICCall(
            slowCases, this, propertyCacheConstant, BaselineJITRegisters::PutByVal::propertyCacheGPR, Address(BaselineJITRegisters::PutByVal::propertyCacheGPR, HandlerPropertyInlineCache::offsetOfSlowOperation()), operation,
            NoResult, BaselineJITRegisters::PutByVal::baseGPR, BaselineJITRegisters::PutByVal::propertyGPR, BaselineJITRegisters::PutByVal::valueGPR, BaselineJITRegisters::PutByVal::propertyCacheGPR, BaselineJITRegisters::PutByVal::profileGPR);

        addPutByVal(gen, slowPath.get());
        addSlowPathGenerator(WTF::move(slowPath));

        noResult(node);
        break;
    }
    case Array::Int32: {
        speculateInt32(child3);
        [[fallthrough]];
    }
    case Array::Contiguous: {
        compileContiguousPutByVal(node);
        break;
    }
    case Array::Double: {
        compileDoublePutByVal(node);
        break;
    }
    case Array::ArrayStorage:
    case Array::SlowPutArrayStorage: {
        SpeculateCellOperand base(this, child1);
        SpeculateStrictInt32Operand property(this, child2);
        JSValueOperand value(this, child3);
        StorageOperand storage(this, child4);

        GPRReg baseReg = base.gpr();
        GPRReg propertyReg = property.gpr();
        GPRReg valueGPR = value.gpr();
        GPRReg storageReg = storage.gpr();

        if (node->op() == PutByValDirectResolved) {
            // Store the value to the array.
            GPRReg propertyReg = property.gpr();
            storeValue(valueGPR, BaseIndex(storageReg, propertyReg, TimesEight, ArrayStorage::vectorOffset()));
            noResult(node);
            break;
        }

        GPRTemporary temporary;
        GPRReg temporaryReg = temporaryRegisterForPutByVal(temporary, node);

        JumpList slowCases;

        Jump beyondArrayBounds = branch32(AboveOrEqual, propertyReg, Address(storageReg, ArrayStorage::vectorLengthOffset()));
        if (!arrayMode.isOutOfBounds())
            speculationCheck(OutOfBounds, JSValueSource(), nullptr, beyondArrayBounds);
        else
            slowCases.append(beyondArrayBounds);

        // Check if we're writing to a hole; if so increment m_numValuesInVector.
        if (arrayMode.isInBounds()) {
            speculationCheck(
                StoreToHole, JSValueSource(), nullptr,
                branchIfEmpty(BaseIndex(storageReg, propertyReg, TimesEight, ArrayStorage::vectorOffset())));
        } else {
            Jump notHoleValue = branchIfNotEmpty(BaseIndex(storageReg, propertyReg, TimesEight, ArrayStorage::vectorOffset()));
            if (arrayMode.isSlowPut()) {
                // This is sort of strange. If we wanted to optimize this code path, we would invert
                // the above branch. But it's simply not worth it since this only happens if we're
                // already having a bad time.
                slowCases.append(jump());
            } else {
                add32(TrustedImm32(1), Address(storageReg, ArrayStorage::numValuesInVectorOffset()));

                // If we're writing to a hole we might be growing the array;
                Jump lengthDoesNotNeedUpdate = branch32(Below, propertyReg, Address(storageReg, ArrayStorage::lengthOffset()));
                add32(TrustedImm32(1), propertyReg, temporaryReg);
                store32(temporaryReg, Address(storageReg, ArrayStorage::lengthOffset()));

                lengthDoesNotNeedUpdate.link(this);
            }
            notHoleValue.link(this);
        }

        // Store the value to the array.
        storeValue(valueGPR, BaseIndex(storageReg, propertyReg, TimesEight, ArrayStorage::vectorOffset()));

        base.use();
        property.use();
        value.use();
        storage.use();

        if (!slowCases.empty()) {
            addSlowPathGenerator(slowPathCall(
                slowCases, this,
                node->ecmaMode().isStrict() ?
                    (node->op() == PutByValDirect ? operationPutByValDirectBeyondArrayBoundsStrict : operationPutByValBeyondArrayBoundsStrict) :
                    (node->op() == PutByValDirect ? operationPutByValDirectBeyondArrayBoundsSloppy : operationPutByValBeyondArrayBoundsSloppy),
                NoResult, LinkableConstant::globalObject(*this, node), baseReg, propertyReg, valueGPR));
        }

        noResult(node, UseChildrenCalledExplicitly);
        break;
    }
    case Array::Int8Array:
    case Array::Int16Array:
    case Array::Int32Array:
    case Array::Uint8Array:
    case Array::Uint8ClampedArray:
    case Array::Uint16Array:
    case Array::Uint32Array:
    case Array::Float16Array:
    case Array::Float32Array:
    case Array::Float64Array: {
        TypedArrayType type = arrayMode.typedArrayType();
        if (isInt(type))
            compilePutByValForIntTypedArray(node, type);
        else
            compilePutByValForFloatTypedArray(node, type);
    } }
}

void SpeculativeJIT::compileGetPrivateNameByVal(Node* node, GPRReg baseGPR, GPRReg propertyGPR)
{
    DFG_ASSERT(m_graph, node, node->op() == GetPrivateName);
    DFG_ASSERT(m_graph, node, m_graph.child(node, 1).useKind() == SymbolUse);

    speculateSymbol(m_graph.child(node, 1));

    flushRegisters();
    GPRFlushedCallResult result(this);
    GPRReg resultGPR = result.gpr();

    CodeOrigin codeOrigin = node->origin.semantic;
    CallSiteIndex callSite = recordCallSiteAndGenerateExceptionHandlingOSRExitIfNeeded(codeOrigin, m_stream.size());
    RegisterSet usedRegisters = this->usedRegisters();

    auto [ propertyCache, propertyCacheConstant ] = addPropertyInlineCache();
    shuffleRegisters<GPRReg, 2>(
        {
            baseGPR,
            propertyGPR,
        },
        {
            BaselineJITRegisters::GetByVal::baseGPR,
            BaselineJITRegisters::GetByVal::propertyGPR,
        });
    addPtr(TrustedImm32(JITData::offsetOfDummyArrayProfile()), GPRInfo::jitDataRegister, BaselineJITRegisters::GetByVal::profileGPR);
    JITGetByValGenerator gen(
        codeBlock(), propertyCache, JITType::DFGJIT, codeOrigin, callSite, AccessType::GetPrivateName, usedRegisters,
        BaselineJITRegisters::GetByVal::baseGPR, BaselineJITRegisters::GetByVal::propertyGPR, resultGPR, BaselineJITRegisters::GetByVal::profileGPR, BaselineJITRegisters::GetByVal::propertyCacheGPR);
    JumpList slowCases;
    if (!m_state.forNode(m_graph.child(node, 0)).isType(SpecCell))
        slowCases.append(branchIfNotCell(BaselineJITRegisters::GetByVal::baseGPR));

    WTF::visit([&](auto* propertyCache) {
        propertyCache->propertyIsSymbol = true;
    }, propertyCache);

    loadPropertyInlineCache(propertyCacheConstant, BaselineJITRegisters::GetByVal::propertyCacheGPR);
    gen.generateDataICFastPath(*this);
    auto slowPath = slowPathICCall(
        slowCases, this, propertyCacheConstant, BaselineJITRegisters::GetByVal::propertyCacheGPR, Address(BaselineJITRegisters::GetByVal::propertyCacheGPR, HandlerPropertyInlineCache::offsetOfSlowOperation()), operationGetPrivateNameOptimize,
        result.gpr(), BaselineJITRegisters::GetByVal::baseGPR, BaselineJITRegisters::GetByVal::propertyGPR, BaselineJITRegisters::GetByVal::propertyCacheGPR);

    addGetByVal(gen, slowPath.get());
    addSlowPathGenerator(WTF::move(slowPath));

    jsValueResult(result.gpr(), node, DataFormatJS);
}

void SpeculativeJIT::compileGetPrivateNameById(Node* node)
{
    switch (m_graph.child(node, 0).useKind()) {
    case CellUse: {
        SpeculateCellOperand base(this, m_graph.child(node, 0));

        GPRReg baseGPR { base.gpr() };

        flushRegisters();
        GPRFlushedCallResult result(this);
        GPRReg resultGPR = result.gpr();

        constexpr bool needsBaseCellCheck = false;
        cachedGetById(node, node->origin.semantic, baseGPR, resultGPR, node->cacheableIdentifier(), needsBaseCellCheck, AccessType::GetPrivateNameById, CacheType::GetByIdSelf);
        jsValueResult(resultGPR, node, DataFormatJS);
        break;
    }

    case UntypedUse: {
        JSValueOperand base(this, m_graph.child(node, 0));

        GPRReg baseGPR = base.gpr();

        flushRegisters();
        GPRFlushedCallResult result(this);
        GPRReg resultGPR = result.gpr();

        constexpr bool needsBaseCellCheck = true;
        cachedGetById(node, node->origin.semantic, baseGPR, resultGPR, node->cacheableIdentifier(), needsBaseCellCheck, AccessType::GetPrivateNameById, CacheType::GetByIdSelf);
        jsValueResult(resultGPR, node, DataFormatJS);
        break;
    }

    default:
        DFG_CRASH(m_graph, node, "Bad use kind"_s);
        break;
    }
}

void SpeculativeJIT::compilePutPrivateName(Node* node)
{
    Edge& child1 = node->child1();
    Edge& child2 = node->child2();
    Edge& child3 = node->child3();
    if (m_graph.m_slowPutByVal.contains(node) || (child1.useKind() != CellUse && child1.useKind() != KnownCellUse)) {
        ASSERT(child1.useKind() == UntypedUse);
        JSValueOperand base(this, child1);
        SpeculateCellOperand propertyValue(this, child2);
        JSValueOperand value(this, child3);

        GPRReg valueGPR = value.gpr();
        GPRReg baseGPR = base.gpr();

        GPRReg propertyGPR = propertyValue.gpr();

        speculateSymbol(child2, propertyGPR);

        flushRegisters();
        auto operation = node->privateFieldPutKind().isDefine() ? operationPutByValDefinePrivateFieldGeneric : operationPutByValSetPrivateFieldGeneric;
        callOperation(operation, LinkableConstant::globalObject(*this, node), baseGPR, propertyGPR, valueGPR);

        noResult(node);
        return;
    }

    SpeculateCellOperand base(this, child1);
    SpeculateCellOperand propertyValue(this, child2);
    JSValueOperand value(this, child3);

    GPRReg baseGPR = base.gpr();
    GPRReg propertyGPR = propertyValue.gpr();
    GPRReg valueGPR = value.gpr();

    speculateSymbol(child2, propertyGPR);

    flushRegisters();

    CodeOrigin codeOrigin = node->origin.semantic;
    CallSiteIndex callSite = recordCallSiteAndGenerateExceptionHandlingOSRExitIfNeeded(codeOrigin, m_stream.size());
    RegisterSet usedRegisters = this->usedRegisters();

    auto [ propertyCache, propertyCacheConstant ] = addPropertyInlineCache();
    shuffleRegisters<GPRReg, 3>(
        {
            baseGPR,
            propertyGPR,
            valueGPR,
        },
        {
            BaselineJITRegisters::PutByVal::baseGPR,
            BaselineJITRegisters::PutByVal::propertyGPR,
            BaselineJITRegisters::PutByVal::valueGPR,
        });
    addPtr(TrustedImm32(JITData::offsetOfDummyArrayProfile()), GPRInfo::jitDataRegister, BaselineJITRegisters::PutByVal::profileGPR);
    JITPutByValGenerator gen(
        codeBlock(), propertyCache, JITType::DFGJIT, codeOrigin, callSite, node->privateFieldPutKind().isDefine() ? AccessType::DefinePrivateNameByVal : AccessType::SetPrivateNameByVal, usedRegisters,
        BaselineJITRegisters::PutByVal::baseGPR, BaselineJITRegisters::PutByVal::propertyGPR, BaselineJITRegisters::PutByVal::valueGPR, BaselineJITRegisters::PutByVal::profileGPR, BaselineJITRegisters::PutByVal::propertyCacheGPR);
    JumpList slowCases;

    WTF::visit([&](auto* propertyCache) {
        propertyCache->propertyIsSymbol = true;
    }, propertyCache);

    auto operation = node->privateFieldPutKind().isDefine() ? operationPutByValDefinePrivateFieldOptimize : operationPutByValSetPrivateFieldOptimize;
    loadPropertyInlineCache(propertyCacheConstant, BaselineJITRegisters::PutByVal::propertyCacheGPR);
    gen.generateDataICFastPath(*this);
    auto slowPath = slowPathICCall(
        slowCases, this, propertyCacheConstant, BaselineJITRegisters::PutByVal::propertyCacheGPR, Address(BaselineJITRegisters::PutByVal::propertyCacheGPR, HandlerPropertyInlineCache::offsetOfSlowOperation()), operation,
        NoResult, BaselineJITRegisters::PutByVal::baseGPR, BaselineJITRegisters::PutByVal::propertyGPR, BaselineJITRegisters::PutByVal::valueGPR, BaselineJITRegisters::PutByVal::propertyCacheGPR, BaselineJITRegisters::PutByVal::profileGPR);

    addPutByVal(gen, slowPath.get());
    addSlowPathGenerator(WTF::move(slowPath));

    noResult(node);
}

void SpeculativeJIT::compileCheckPrivateBrand(Node* node)
{
    ASSERT(node->child1().useKind() == CellUse);
    SpeculateCellOperand base(this, node->child1());
    SpeculateCellOperand brandValue(this, node->child2());

    GPRReg baseGPR = base.gpr();
    GPRReg brandGPR = brandValue.gpr();

    speculateSymbol(node->child2(), brandGPR);

    flushRegisters();

    CodeOrigin codeOrigin = node->origin.semantic;
    CallSiteIndex callSite = recordCallSiteAndGenerateExceptionHandlingOSRExitIfNeeded(codeOrigin, m_stream.size());
    RegisterSet usedRegisters = this->usedRegisters();

    auto [ propertyCache, propertyCacheConstant ] = addPropertyInlineCache();
    shuffleRegisters<GPRReg, 2>(
        {
            baseGPR,
            brandGPR,
        },
        {
            BaselineJITRegisters::PrivateBrand::baseGPR,
            BaselineJITRegisters::PrivateBrand::propertyGPR,
        });
    JITPrivateBrandAccessGenerator gen(
        codeBlock(), propertyCache, JITType::DFGJIT, codeOrigin, callSite, AccessType::CheckPrivateBrand, usedRegisters,
        BaselineJITRegisters::PrivateBrand::baseGPR, BaselineJITRegisters::PrivateBrand::propertyGPR, BaselineJITRegisters::PrivateBrand::propertyCacheGPR);
    JumpList slowCases;

    WTF::visit([&](auto* propertyCache) {
        propertyCache->propertyIsSymbol = true;
    }, propertyCache);

    loadPropertyInlineCache(propertyCacheConstant, BaselineJITRegisters::PrivateBrand::propertyCacheGPR);
    gen.generateDataICFastPath(*this);
    auto slowPath = slowPathICCall(
        slowCases, this, propertyCacheConstant, BaselineJITRegisters::PrivateBrand::propertyCacheGPR, Address(BaselineJITRegisters::PrivateBrand::propertyCacheGPR, HandlerPropertyInlineCache::offsetOfSlowOperation()), operationCheckPrivateBrandOptimize, NoResult,
        BaselineJITRegisters::PrivateBrand::baseGPR, BaselineJITRegisters::PrivateBrand::propertyGPR, BaselineJITRegisters::PrivateBrand::propertyCacheGPR);

    addPrivateBrandAccess(gen, slowPath.get());
    addSlowPathGenerator(WTF::move(slowPath));

    noResult(node);
}

void SpeculativeJIT::compileSetPrivateBrand(Node* node)
{
    ASSERT(node->child1().useKind() == CellUse);
    SpeculateCellOperand base(this, node->child1());
    SpeculateCellOperand brandValue(this, node->child2());

    GPRReg baseGPR = base.gpr();
    GPRReg brandGPR = brandValue.gpr();

    speculateSymbol(node->child2(), brandGPR);

    flushRegisters();

    CodeOrigin codeOrigin = node->origin.semantic;
    CallSiteIndex callSite = recordCallSiteAndGenerateExceptionHandlingOSRExitIfNeeded(codeOrigin, m_stream.size());
    RegisterSet usedRegisters = this->usedRegisters();

    auto [ propertyCache, propertyCacheConstant ] = addPropertyInlineCache();
    shuffleRegisters<GPRReg, 2>(
        {
            baseGPR,
            brandGPR,
        },
        {
            BaselineJITRegisters::PrivateBrand::baseGPR,
            BaselineJITRegisters::PrivateBrand::propertyGPR,
        });
    JITPrivateBrandAccessGenerator gen(
        codeBlock(), propertyCache, JITType::DFGJIT, codeOrigin, callSite, AccessType::SetPrivateBrand, usedRegisters,
        BaselineJITRegisters::PrivateBrand::baseGPR, BaselineJITRegisters::PrivateBrand::propertyGPR, BaselineJITRegisters::PrivateBrand::propertyCacheGPR);
    JumpList slowCases;

    WTF::visit([&](auto* propertyCache) {
        propertyCache->propertyIsSymbol = true;
    }, propertyCache);

    loadPropertyInlineCache(propertyCacheConstant, BaselineJITRegisters::PrivateBrand::propertyCacheGPR);
    gen.generateDataICFastPath(*this);
    auto slowPath = slowPathICCall(
        slowCases, this, propertyCacheConstant, BaselineJITRegisters::PrivateBrand::propertyCacheGPR, Address(BaselineJITRegisters::PrivateBrand::propertyCacheGPR, HandlerPropertyInlineCache::offsetOfSlowOperation()), operationSetPrivateBrandOptimize, NoResult,
        BaselineJITRegisters::PrivateBrand::baseGPR, BaselineJITRegisters::PrivateBrand::propertyGPR, BaselineJITRegisters::PrivateBrand::propertyCacheGPR);

    addPrivateBrandAccess(gen, slowPath.get());
    addSlowPathGenerator(WTF::move(slowPath));

    noResult(node);
}

void SpeculativeJIT::compileInstanceOf(Node* node)
{
    auto compileInstanceOfForCells =[&](GPRReg valueGPR, GPRReg prototypeGPR, GPRReg resultGPR, bool needsPrototypeCellCheck) {

        bool prototypeIsKnownObject = m_state.forNode(node->child2()).isType(SpecObject | ~SpecCell);
        CodeOrigin codeOrigin = node->origin.semantic;
        CallSiteIndex callSiteIndex = recordCallSiteAndGenerateExceptionHandlingOSRExitIfNeeded(codeOrigin, m_stream.size());
        RegisterSet usedRegisters = this->usedRegisters();

        auto [ propertyCache, propertyCacheConstant ] = addPropertyInlineCache();
        shuffleRegisters<GPRReg, 2>(
            {
                valueGPR,
                prototypeGPR,
            },
            {
                BaselineJITRegisters::Instanceof::valueGPR,
                BaselineJITRegisters::Instanceof::protoGPR,
            });
        JITInstanceOfGenerator gen(
            codeBlock(), propertyCache, JITType::DFGJIT, node->origin.semantic, callSiteIndex, usedRegisters, resultGPR,
            BaselineJITRegisters::Instanceof::valueGPR, BaselineJITRegisters::Instanceof::protoGPR, BaselineJITRegisters::Instanceof::propertyCacheGPR, prototypeIsKnownObject);
        JumpList slowCases;
        if (needsPrototypeCellCheck)
            slowCases.append(branchIfNotCell(BaselineJITRegisters::Instanceof::protoGPR));

        loadPropertyInlineCache(propertyCacheConstant, BaselineJITRegisters::Instanceof::propertyCacheGPR);
        gen.generateDataICFastPath(*this);
        auto slowPath = slowPathICCall(slowCases, this, propertyCacheConstant, BaselineJITRegisters::Instanceof::propertyCacheGPR, Address(BaselineJITRegisters::Instanceof::propertyCacheGPR, HandlerPropertyInlineCache::offsetOfSlowOperation()), operationInstanceOfOptimize, resultGPR, BaselineJITRegisters::Instanceof::valueGPR, BaselineJITRegisters::Instanceof::protoGPR, BaselineJITRegisters::Instanceof::propertyCacheGPR);

        addInstanceOf(gen, slowPath.get());
        addSlowPathGenerator(WTF::move(slowPath));
    };

    if (node->child1().useKind() == CellUse
        && node->child2().useKind() == CellUse) {
        SpeculateCellOperand value(this, node->child1());
        SpeculateCellOperand prototype(this, node->child2());

        GPRReg valueGPR = value.gpr();
        GPRReg prototypeGPR = prototype.gpr();

        flushRegisters();
        GPRFlushedCallResult result(this);
        GPRReg resultGPR = result.gpr();

        compileInstanceOfForCells(valueGPR, prototypeGPR, resultGPR, false);

        blessedBooleanResult(resultGPR, node);
        return;
    }

    DFG_ASSERT(m_graph, node, node->child1().useKind() == UntypedUse);
    DFG_ASSERT(m_graph, node, node->child2().useKind() == UntypedUse);

    JSValueOperand value(this, node->child1());
    JSValueOperand prototype(this, node->child2());

    GPRReg valueGPR = value.gpr();
    GPRReg prototypeGPR = prototype.gpr();

    flushRegisters();
    GPRFlushedCallResult result(this);
    GPRReg resultGPR = result.gpr();

    Jump isCell = branchIfCell(valueGPR);
    moveFalseTo(resultGPR);
    Jump done = jump();

    isCell.link(this);
    compileInstanceOfForCells(valueGPR, prototypeGPR, resultGPR, true);

    done.link(this);
    blessedBooleanResult(resultGPR, node);
}

void SpeculativeJIT::compileInstanceOfMegamorphic(Node* node)
{
    SpeculateCellOperand value(this, node->child1());
    SpeculateCellOperand prototype(this, node->child2());
    GPRTemporary scratch1(this);
    GPRTemporary scratch2(this);

    GPRReg valueGPR = value.gpr();
    GPRReg prototypeGPR = prototype.gpr();
    GPRReg scratch1GPR = scratch1.gpr();
    GPRReg scratch2GPR = scratch2.gpr();

    JumpList slowCases;
    JumpList done;

    if (!m_state.forNode(node->child2()).isType(SpecObject))
        slowCases.append(branchIfNotObject(prototypeGPR));

    move(valueGPR, scratch1GPR);

    CCallHelpers::Label loop(this);
    emitLoadPrototype(scratch1GPR, scratch2GPR, slowCases);
    auto isInstance = branchPtr(Equal, scratch2GPR, prototypeGPR);
    move(scratch2GPR, scratch1GPR);
    branchIfCell(scratch1GPR).linkTo(loop, this);

    moveFalseTo(scratch1GPR);
    done.append(jump());

    isInstance.link(this);
    moveTrueTo(scratch1GPR);

    addSlowPathGenerator(slowPathCall(slowCases, this, operationInstanceOfGeneric, scratch1GPR, LinkableConstant::globalObject(*this, node), valueGPR, prototypeGPR));

    done.link(this);
    blessedBooleanResult(scratch1GPR, node);
}

void SpeculativeJIT::cachedPutById(Node*, CodeOrigin codeOrigin, GPRReg baseGPR, GPRReg valueGPR, CacheableIdentifier identifier, AccessType accessType)
{
    CallSiteIndex callSite = recordCallSiteAndGenerateExceptionHandlingOSRExitIfNeeded(codeOrigin, m_stream.size());
    RegisterSet usedRegisters = this->usedRegisters();

    auto [ propertyCache, propertyCacheConstant ] = addPropertyInlineCache();
    shuffleRegisters<GPRReg, 2>(
        {
            baseGPR,
            valueGPR,
        },
        {
            BaselineJITRegisters::PutById::baseGPR,
            BaselineJITRegisters::PutById::valueGPR,
        });
    JITPutByIdGenerator gen(
        codeBlock(), propertyCache, JITType::DFGJIT, codeOrigin, callSite, usedRegisters, identifier,
        BaselineJITRegisters::PutById::baseGPR, BaselineJITRegisters::PutById::valueGPR, BaselineJITRegisters::PutById::propertyCacheGPR,
        BaselineJITRegisters::PutById::scratch1GPR, accessType);
    JumpList slowCases;
    auto* operation = appropriatePutByIdOptimizeFunction(accessType);
    loadPropertyInlineCache(propertyCacheConstant, BaselineJITRegisters::PutById::propertyCacheGPR);
    gen.generateDataICFastPath(*this);
    auto slowPath = slowPathICCall(slowCases, this, propertyCacheConstant, BaselineJITRegisters::PutById::propertyCacheGPR, Address(BaselineJITRegisters::PutById::propertyCacheGPR, HandlerPropertyInlineCache::offsetOfSlowOperation()), operation, NoResult, BaselineJITRegisters::PutById::valueGPR, BaselineJITRegisters::PutById::baseGPR, BaselineJITRegisters::PutById::propertyCacheGPR);

    addPutById(gen, slowPath.get());
    addSlowPathGenerator(WTF::move(slowPath));
    addSlowPathGeneratorLambda([=, this]() mutable {
        gen.generateDataICSlowPath(*this);
    });
}

void SpeculativeJIT::compilePutPrivateNameById(Node* node)
{
    SpeculateCellOperand base(this, node->child1());
    JSValueOperand value(this, node->child2());

    GPRReg valueGPR = value.gpr();
    GPRReg baseGPR = base.gpr();

    flushRegisters();

    // We emit property check during DFG generation, so we don't need
    // to check it here.
    cachedPutById(node, node->origin.semantic, baseGPR, valueGPR, node->cacheableIdentifier(), node->privateFieldPutKind().isDefine() ? AccessType::DefinePrivateNameById : AccessType::SetPrivateNameById);

    noResult(node);
}

void SpeculativeJIT::compilePutById(Node* node)
{
    SpeculateCellOperand base(this, node->child1());
    JSValueOperand value(this, node->child2());

    GPRReg baseGPR = base.gpr();
    GPRReg valueGPR = value.gpr();

    flushRegisters();

    cachedPutById(node, node->origin.semantic, baseGPR, valueGPR, node->cacheableIdentifier(), node->ecmaMode().isStrict() ? AccessType::PutByIdStrict : AccessType::PutByIdSloppy);

    noResult(node);
}

void SpeculativeJIT::compilePutByIdDirect(Node* node)
{
    SpeculateCellOperand base(this, node->child1());
    JSValueOperand value(this, node->child2());

    GPRReg baseGPR = base.gpr();
    GPRReg valueGPR = value.gpr();

    flushRegisters();

    cachedPutById(node, node->origin.semantic, baseGPR, valueGPR, node->cacheableIdentifier(), node->ecmaMode().isStrict() ? AccessType::PutByIdDirectStrict : AccessType::PutByIdDirectSloppy);

    noResult(node);
}

void SpeculativeJIT::compileGetByIdMegamorphic(Node* node)
{
    SpeculateCellOperand base(this, node->child1());
    GPRTemporary scratch1(this);
    GPRTemporary scratch2(this);
    GPRTemporary scratch3(this);
    GPRTemporary scratch4(this);

    GPRReg baseGPR = base.gpr();
    GPRReg scratch1GPR = scratch1.gpr();
    GPRReg scratch2GPR = scratch2.gpr();
    GPRReg scratch3GPR = scratch3.gpr();
    GPRReg scratch4GPR = scratch4.gpr();

    UniquedStringImpl* uid = node->cacheableIdentifier().uid();
    JSGlobalObject* globalObject = m_graph.globalObjectFor(node->origin.semantic);

    move(baseGPR, scratch4GPR);
    auto notString = branchIfNotString(scratch4GPR);
    loadLinkableConstant(LinkableConstant(*this, globalObject->stringPrototype()), scratch4GPR);
    notString.link(this);
    JumpList slowCases = loadMegamorphicProperty(vm(), scratch4GPR, InvalidGPRReg, uid, scratch3GPR, scratch1GPR, scratch2GPR, scratch3GPR);
    addSlowPathGenerator(slowPathCall(slowCases, this, operationGetByIdMegamorphicGeneric, scratch3GPR, LinkableConstant::globalObject(*this, node), baseGPR, node->cacheableIdentifier().rawBits()));
    jsValueResult(scratch3GPR, node);
}

void SpeculativeJIT::compileGetByIdWithThisMegamorphic(Node* node)
{
    SpeculateCellOperand base(this, node->child1());
    JSValueOperand thisValue(this, node->child2());
    GPRTemporary scratch1(this);
    GPRTemporary scratch2(this);
    GPRTemporary scratch3(this);

    GPRReg baseGPR = base.gpr();
    GPRReg thisValueGPR = thisValue.gpr();
    GPRReg scratch1GPR = scratch1.gpr();
    GPRReg scratch2GPR = scratch2.gpr();
    GPRReg scratch3GPR = scratch3.gpr();

    UniquedStringImpl* uid = node->cacheableIdentifier().uid();
    JumpList slowCases = loadMegamorphicProperty(vm(), baseGPR, InvalidGPRReg, uid, scratch3GPR, scratch1GPR, scratch2GPR, scratch3GPR);
    addSlowPathGenerator(slowPathCall(slowCases, this, operationGetByIdWithThisMegamorphicGeneric, scratch3GPR, LinkableConstant::globalObject(*this, node), baseGPR, thisValueGPR, node->cacheableIdentifier().rawBits()));
    jsValueResult(scratch3GPR, node);
}

void SpeculativeJIT::compileGetByValMegamorphic(Node* node)
{
    SpeculateCellOperand base(this, m_graph.child(node, 0));
    UseKind subscriptUseKind = m_graph.child(node, 1).useKind();
    std::optional<SpeculateCellOperand> subscriptAsCell;
    std::optional<JSValueOperand> subscriptAsValue;
    GPRReg subscriptGPR;
    if (subscriptUseKind == UntypedUse) {
        subscriptAsValue.emplace(this, m_graph.child(node, 1));
        subscriptGPR = subscriptAsValue->gpr();
    } else {
        ASSERT(subscriptUseKind == StringUse || subscriptUseKind == SymbolUse);
        subscriptAsCell.emplace(this, m_graph.child(node, 1));
        subscriptGPR = subscriptAsCell->gpr();
    }
    GPRTemporary scratch1(this);
    GPRTemporary scratch2(this);
    GPRTemporary scratch3(this);
    GPRTemporary scratch4(this);

    GPRReg baseGPR = base.gpr();
    GPRReg scratch1GPR = scratch1.gpr();
    GPRReg scratch2GPR = scratch2.gpr();
    GPRReg scratch3GPR = scratch3.gpr();
    GPRReg scratch4GPR = scratch4.gpr();

    bool propertyIsString = subscriptUseKind == StringUse;
    bool propertyIsSymbol = subscriptUseKind == SymbolUse;
    if (propertyIsString)
        speculateString(m_graph.child(node, 1), subscriptGPR);
    else if (propertyIsSymbol)
        speculateSymbol(m_graph.child(node, 1), subscriptGPR);
    else {
        auto& subscriptValue = m_state.forNode(m_graph.child(node, 1));
        if (subscriptValue.isType(SpecString))
            propertyIsString = true;
        else if (subscriptValue.isType(SpecSymbol))
            propertyIsSymbol = true;
    }

    JumpList slowCases = loadCacheableIdentifierImpl(subscriptGPR, scratch4GPR, propertyIsString, propertyIsSymbol, !propertyIsSymbol && canBeRope(m_graph.child(node, 1)));

    JSGlobalObject* globalObject = m_graph.globalObjectFor(node->origin.semantic);
    move(baseGPR, scratch1GPR);
    auto notString = branchIfNotString(baseGPR);
    loadLinkableConstant(LinkableConstant(*this, globalObject->stringPrototype()), scratch1GPR);
    notString.link(this);
    slowCases.append(loadMegamorphicProperty(vm(), baseGPR, scratch1GPR, scratch4GPR, nullptr, scratch3GPR, scratch1GPR, scratch2GPR, scratch3GPR));
    addSlowPathGenerator(slowPathCall(slowCases, this, operationGetByValMegamorphicGeneric, scratch3GPR, LinkableConstant::globalObject(*this, node), baseGPR, subscriptGPR));
    jsValueResult(scratch3GPR, node);
}

void SpeculativeJIT::compileGetByValWithThisMegamorphic(Node* node)
{
    SpeculateCellOperand base(this, m_graph.child(node, 0));
    JSValueOperand thisValue(this, m_graph.child(node, 1));
    JSValueOperand subscript(this, m_graph.child(node, 2));
    GPRTemporary scratch1(this);
    GPRTemporary scratch2(this);
    GPRTemporary scratch3(this);
    GPRTemporary scratch4(this);

    GPRReg baseGPR = base.gpr();
    GPRReg subscriptGPR = subscript.gpr();
    GPRReg thisValueGPR = thisValue.gpr();
    GPRReg scratch1GPR = scratch1.gpr();
    GPRReg scratch2GPR = scratch2.gpr();
    GPRReg scratch3GPR = scratch3.gpr();
    GPRReg scratch4GPR = scratch4.gpr();

    JumpList slowCases;

    slowCases.append(branchIfNotCell(subscriptGPR));
    slowCases.append(branchIfNotString(subscriptGPR));
    loadPtr(Address(subscriptGPR, JSString::offsetOfValue()), scratch4GPR);
    slowCases.append(branchIfNotAtomStringImpl(subscriptGPR, scratch4GPR, canBeRope(m_graph.child(node, 2))));

    slowCases.append(loadMegamorphicProperty(vm(), baseGPR, scratch4GPR, nullptr, scratch3GPR, scratch1GPR, scratch2GPR, scratch3GPR));
    addSlowPathGenerator(slowPathCall(slowCases, this, operationGetByValWithThisMegamorphicGeneric, scratch3GPR, LinkableConstant::globalObject(*this, node), baseGPR, subscriptGPR, thisValueGPR));
    jsValueResult(scratch3GPR, node);
}

void SpeculativeJIT::compileInByIdMegamorphic(Node* node)
{
    SpeculateCellOperand base(this, node->child1());
    GPRTemporary scratch1(this);
    GPRTemporary scratch2(this);
    GPRTemporary scratch3(this);

    GPRReg baseGPR = base.gpr();
    GPRReg scratch1GPR = scratch1.gpr();
    GPRReg scratch2GPR = scratch2.gpr();
    GPRReg scratch3GPR = scratch3.gpr();

    UniquedStringImpl* uid = node->cacheableIdentifier().uid();
    JumpList slowCases = hasMegamorphicProperty(vm(), baseGPR, InvalidGPRReg, uid, scratch3GPR, scratch1GPR, scratch2GPR, scratch3GPR);
    addSlowPathGenerator(slowPathCall(slowCases, this, operationInByIdMegamorphicGeneric, scratch3GPR, LinkableConstant::globalObject(*this, node), baseGPR, node->cacheableIdentifier().rawBits()));
    jsValueResult(scratch3GPR, node);
}

void SpeculativeJIT::compileInByValMegamorphic(Node* node)
{
    SpeculateCellOperand base(this, m_graph.child(node, 0));
    UseKind subscriptUseKind = m_graph.child(node, 1).useKind();
    std::optional<SpeculateCellOperand> subscriptAsCell;
    std::optional<JSValueOperand> subscriptAsValue;
    GPRReg subscriptGPR;
    if (subscriptUseKind == UntypedUse) {
        subscriptAsValue.emplace(this, m_graph.child(node, 1));
        subscriptGPR = subscriptAsValue->gpr();
    } else {
        ASSERT(subscriptUseKind == StringUse || subscriptUseKind == SymbolUse);
        subscriptAsCell.emplace(this, m_graph.child(node, 1));
        subscriptGPR = subscriptAsCell->gpr();
    }
    GPRTemporary scratch1(this);
    GPRTemporary scratch2(this);
    GPRTemporary scratch3(this);
    GPRTemporary scratch4(this);

    GPRReg baseGPR = base.gpr();
    GPRReg scratch1GPR = scratch1.gpr();
    GPRReg scratch2GPR = scratch2.gpr();
    GPRReg scratch3GPR = scratch3.gpr();
    GPRReg scratch4GPR = scratch4.gpr();

    bool propertyIsString = subscriptUseKind == StringUse;
    bool propertyIsSymbol = subscriptUseKind == SymbolUse;
    if (propertyIsString)
        speculateString(m_graph.child(node, 1), subscriptGPR);
    else if (propertyIsSymbol)
        speculateSymbol(m_graph.child(node, 1), subscriptGPR);
    else {
        auto& subscriptValue = m_state.forNode(m_graph.child(node, 1));
        if (subscriptValue.isType(SpecString))
            propertyIsString = true;
        else if (subscriptValue.isType(SpecSymbol))
            propertyIsSymbol = true;
    }

    JumpList slowCases = loadCacheableIdentifierImpl(subscriptGPR, scratch4GPR, propertyIsString, propertyIsSymbol, !propertyIsSymbol && canBeRope(m_graph.child(node, 1)));

    slowCases.append(hasMegamorphicProperty(vm(), baseGPR, scratch4GPR, nullptr, scratch3GPR, scratch1GPR, scratch2GPR, scratch3GPR));
    addSlowPathGenerator(slowPathCall(slowCases, this, operationInByValMegamorphicGeneric, scratch3GPR, LinkableConstant::globalObject(*this, node), baseGPR, subscriptGPR));
    jsValueResult(scratch3GPR, node);
}

void SpeculativeJIT::compileFunctionBind(Node* node)
{
    SpeculateCellOperand target(this, m_graph.child(node, 0));
    JSValueOperand boundThis(this, m_graph.child(node, 1));
    JSValueOperand arg0(this, m_graph.child(node, 2));
    JSValueOperand arg1(this, m_graph.child(node, 3));
    JSValueOperand arg2(this, m_graph.child(node, 4));

    GPRReg targetGPR = target.gpr();
    GPRReg boundThisGPR = boundThis.gpr();
    GPRReg arg0GPR = arg0.gpr();
    GPRReg arg1GPR = arg1.gpr();
    GPRReg arg2GPR = arg2.gpr();

    speculateObject(m_graph.child(node, 0), targetGPR);

    GPRFlushedCallResult result(this);
    GPRReg resultGPR = result.gpr();
    flushRegisters();
    callOperation(operationFunctionBind, resultGPR, LinkableConstant::globalObject(*this, node), targetGPR, boundThisGPR, arg0GPR, arg1GPR, arg2GPR);
    cellResult(resultGPR, node);
}

void SpeculativeJIT::compileNewBoundFunction(Node* node)
{
    JSGlobalObject* globalObject = m_graph.globalObjectFor(node->origin.semantic);

    SpeculateCellOperand target(this, m_graph.child(node, 0));
    JSValueOperand boundThis(this, m_graph.child(node, 1));
    JSValueOperand arg0(this, m_graph.child(node, 2));
    JSValueOperand arg1(this, m_graph.child(node, 3));
    JSValueOperand arg2(this, m_graph.child(node, 4));
    GPRTemporary result(this);
    GPRTemporary scratch1(this);
    GPRTemporary scratch2(this);

    GPRReg targetGPR = target.gpr();
    GPRReg boundThisGPR = boundThis.gpr();
    GPRReg arg0GPR = arg0.gpr();
    GPRReg arg1GPR = arg1.gpr();
    GPRReg arg2GPR = arg2.gpr();
    GPRReg resultGPR = result.gpr();
    GPRReg scratch1GPR = scratch1.gpr();
    GPRReg scratch2GPR = scratch2.gpr();

    speculateObject(m_graph.child(node, 0), targetGPR);

    NativeExecutable* executable = node->castOperand<NativeExecutable*>();

    RegisteredStructure structure = m_graph.registerStructure(globalObject->boundFunctionStructure());

    JumpList slowPath;

    auto butterfly = TrustedImmPtr(nullptr);
    emitAllocateJSObjectWithKnownSize<JSBoundFunction>(resultGPR, TrustedImmPtr(structure), butterfly, scratch1GPR, scratch2GPR, slowPath, sizeof(JSBoundFunction), SlowAllocationResult::UndefinedBehavior);
    storeLinkableConstant(LinkableConstant::globalObject(*this, node), Address(resultGPR, JSCallee::offsetOfScopeChain()));
    storeLinkableConstant(LinkableConstant(*this, executable), Address(resultGPR, JSBoundFunction::offsetOfExecutableOrRareData()));
    storeValue(targetGPR, Address(resultGPR, JSBoundFunction::offsetOfTargetFunction()));
    storeValue(boundThisGPR, Address(resultGPR, JSBoundFunction::offsetOfBoundThis()));
    storeValue(arg0GPR, Address(resultGPR, JSBoundFunction::offsetOfBoundArgs() + sizeof(WriteBarrier<Unknown>) * 0));
    storeValue(arg1GPR, Address(resultGPR, JSBoundFunction::offsetOfBoundArgs() + sizeof(WriteBarrier<Unknown>) * 1));
    storeValue(arg2GPR, Address(resultGPR, JSBoundFunction::offsetOfBoundArgs() + sizeof(WriteBarrier<Unknown>) * 2));
    storePtr(TrustedImmPtr(nullptr), Address(resultGPR, JSBoundFunction::offsetOfNameMayBeNull()));
    store64(TrustedImm64(std::bit_cast<uint64_t>(PNaN)), Address(resultGPR, JSBoundFunction::offsetOfLength()));
    store32(TrustedImm32(node->numberOfBoundArguments()), Address(resultGPR, JSBoundFunction::offsetOfBoundArgsLength()));
    store8(TrustedImm32(static_cast<uint8_t>(TriState::Indeterminate)), Address(resultGPR, JSBoundFunction::offsetOfCanConstruct()));
    mutatorFence(vm());

    addSlowPathGenerator(slowPathCall(slowPath, this, operationNewBoundFunction, resultGPR, LinkableConstant::globalObject(*this, node), targetGPR, boundThisGPR, arg0GPR, arg1GPR, arg2GPR));
    cellResult(resultGPR, node);
}

void SpeculativeJIT::compileEnumeratorPutByVal(Node* node)
{
    Edge baseEdge = m_graph.varArgChild(node, 0);
    auto generate = [&] (GPRReg baseGPR) {
        JumpList doneCases;
        JumpList recoverGenericCase;

        JSValueOperand property(this, m_graph.varArgChild(node, 1));
        JSValueOperand value(this, m_graph.varArgChild(node, 2));
        SpeculateStrictInt32Operand index(this, m_graph.varArgChild(node, 4));
        SpeculateStrictInt32Operand mode(this, m_graph.varArgChild(node, 5));
        SpeculateCellOperand enumerator(this, m_graph.varArgChild(node, 6));
        GPRTemporary scratch(this);
        GPRTemporary storageTemporary(this);

        GPRReg valueGPR = value.gpr();
        GPRReg propertyGPR = property.gpr();
        GPRReg modeGPR = mode.gpr();
        GPRReg indexGPR = index.gpr();
        GPRReg enumeratorGPR = enumerator.gpr();
        GPRReg scratchGPR = scratch.gpr();
        GPRReg storageGPR = storageTemporary.gpr();

        flushRegisters();

        ECMAMode ecmaMode = node->ecmaMode();

        JumpList notFastNamedCases;
        // FIXME: Maybe we should have a better way to represent IndexedMode+OwnStructureMode?
        bool indexedAndOwnStructureMode = m_graph.varArgChild(node, 1).node() == m_graph.varArgChild(node, 4).node();
        JumpList& genericOrRecoverCase = indexedAndOwnStructureMode ? recoverGenericCase : notFastNamedCases;

        // FIXME: We shouldn't generate this code if we know base is not an object.
        notFastNamedCases.append(branchTest32(NonZero, modeGPR, TrustedImm32(JSPropertyNameEnumerator::IndexedMode | JSPropertyNameEnumerator::GenericMode)));
        {
            if (!m_state.forNode(baseEdge).isType(SpecCell))
                genericOrRecoverCase.append(branchIfNotCell(baseGPR));

            // Check the structure
            // FIXME: If we know there's only one structure for base we can just embed it here.
            load32(Address(baseGPR, JSCell::structureIDOffset()), scratchGPR);

            genericOrRecoverCase.append(branch32(NotEqual, scratchGPR, Address(enumeratorGPR, JSPropertyNameEnumerator::cachedStructureIDForNamesAndOffsetsOffset())));
            emitNonNullDecodeZeroExtendedStructureID(scratchGPR, scratchGPR);
            genericOrRecoverCase.append(branchTest32(NonZero, Address(scratchGPR, Structure::bitFieldOffset()), TrustedImm32(Structure::s_hasReadOnlyOrGetterSetterPropertiesExcludingProtoBits | Structure::s_isWatchingReplacementBits | Structure::s_anyImmutablePropertiesBits)));

            // Compute the offset
            // If index is less than the enumerator's cached inline storage, then it's an inline access
            Jump outOfLineAccess = branch32(AboveOrEqual,
                indexGPR, Address(enumeratorGPR, JSPropertyNameEnumerator::cachedInlineCapacityOffset()));

            storeValue(valueGPR, BaseIndex(baseGPR, indexGPR, TimesEight, JSObject::offsetOfInlineStorage()));

            doneCases.append(jump());

            // Otherwise it's out of line
            outOfLineAccess.link(this);
            move(indexGPR, scratchGPR);
            sub32(Address(enumeratorGPR, JSPropertyNameEnumerator::cachedInlineCapacityOffset()), scratchGPR);
            neg32(scratchGPR);
            signExtend32ToPtr(scratchGPR, scratchGPR);
            loadPtr(Address(baseGPR, JSObject::butterflyOffset()), storageGPR);
            constexpr intptr_t offsetOfFirstProperty = offsetInButterfly(firstOutOfLineOffset) * static_cast<intptr_t>(sizeof(EncodedJSValue));
            storeValue(valueGPR, BaseIndex(storageGPR, scratchGPR, TimesEight, offsetOfFirstProperty));
            doneCases.append(jump());
        }

        notFastNamedCases.link(this);
        {
            CodeOrigin codeOrigin = node->origin.semantic;
            CallSiteIndex callSite = recordCallSiteAndGenerateExceptionHandlingOSRExitIfNeeded(codeOrigin, m_stream.size());
            RegisterSet usedRegisters = this->usedRegisters();

            auto [ propertyCache, propertyCacheConstant ] = addPropertyInlineCache();
            shuffleRegisters<GPRReg, 3>(
                {
                    baseGPR,
                    propertyGPR,
                    valueGPR,
                },
                {
                    BaselineJITRegisters::PutByVal::baseGPR,
                    BaselineJITRegisters::PutByVal::propertyGPR,
                    BaselineJITRegisters::PutByVal::valueGPR,
                });
            addPtr(TrustedImm32(JITData::offsetOfDummyArrayProfile()), GPRInfo::jitDataRegister, BaselineJITRegisters::PutByVal::profileGPR);
            JITPutByValGenerator gen(
                codeBlock(), propertyCache, JITType::DFGJIT, codeOrigin, callSite, ecmaMode.isStrict() ? AccessType::PutByValStrict : AccessType::PutByValSloppy, usedRegisters,
                BaselineJITRegisters::PutByVal::baseGPR, BaselineJITRegisters::PutByVal::propertyGPR, BaselineJITRegisters::PutByVal::valueGPR, BaselineJITRegisters::PutByVal::profileGPR, BaselineJITRegisters::PutByVal::propertyCacheGPR);
            JumpList slowCases;

            WTF::visit([&](auto* propertyCache) {
                if (m_state.forNode(m_graph.varArgChild(node, 1)).isType(SpecString))
                    propertyCache->propertyIsString = true;
                else if (m_state.forNode(m_graph.varArgChild(node, 1)).isType(SpecInt32Only))
                    propertyCache->propertyIsInt32 = true;
                else if (m_state.forNode(m_graph.varArgChild(node, 1)).isType(SpecSymbol))
                    propertyCache->propertyIsSymbol = true;
            }, propertyCache);

            auto operation = ecmaMode.isStrict() ? operationPutByValStrictOptimize : operationPutByValSloppyOptimize;
            loadPropertyInlineCache(propertyCacheConstant, BaselineJITRegisters::PutByVal::propertyCacheGPR);
            gen.generateDataICFastPath(*this);
            auto slowPath = slowPathICCall(
                slowCases, this, propertyCacheConstant, BaselineJITRegisters::PutByVal::propertyCacheGPR, Address(BaselineJITRegisters::PutByVal::propertyCacheGPR, HandlerPropertyInlineCache::offsetOfSlowOperation()), operation,
                NoResult, BaselineJITRegisters::PutByVal::baseGPR, BaselineJITRegisters::PutByVal::propertyGPR, BaselineJITRegisters::PutByVal::valueGPR, BaselineJITRegisters::PutByVal::propertyCacheGPR, BaselineJITRegisters::PutByVal::profileGPR);

            addPutByVal(gen, slowPath.get());
            addSlowPathGenerator(WTF::move(slowPath));
        }

        if (!recoverGenericCase.empty()) {
            addSlowPathGenerator(slowPathCall(recoverGenericCase, this, operationEnumeratorRecoverNameAndPutByVal, NoResult, LinkableConstant::globalObject(*this, node), baseGPR, valueGPR, TrustedImm32(ecmaMode.isStrict()), indexGPR, enumeratorGPR));
        }

        doneCases.link(this);
    };

    if (isCell(baseEdge.useKind())) {
        // Use manual operand speculation since Fixup may have picked a UseKind more restrictive than CellUse.
        SpeculateCellOperand base(this, baseEdge, ManualOperandSpeculation);
        speculate(node, baseEdge);
        generate(base.gpr());
    } else {
        JSValueOperand base(this, baseEdge);
        generate(base.gpr());
    }
    noResult(node);
}

void SpeculativeJIT::compilePutByIdMegamorphic(Node* node)
{
    SpeculateCellOperand base(this, m_graph.child(node, 0));
    JSValueOperand value(this, m_graph.child(node, 1));
    GPRTemporary scratch1(this);
    GPRTemporary scratch2(this);
    GPRTemporary scratch3(this);

    GPRReg baseGPR = base.gpr();
    GPRReg valueGPR = value.gpr();
    GPRReg scratch1GPR = scratch1.gpr();
    GPRReg scratch2GPR = scratch2.gpr();
    GPRReg scratch3GPR = scratch3.gpr();

    UniquedStringImpl* uid = node->cacheableIdentifier().uid();
    auto [slow, reallocating] = storeMegamorphicProperty(vm(), baseGPR, InvalidGPRReg, uid, valueGPR, scratch1GPR, scratch2GPR, scratch3GPR);

    addSlowPathGenerator(slowPathCall(slow, this, node->ecmaMode().isStrict() ? operationPutByIdStrictMegamorphicGeneric : operationPutByIdSloppyMegamorphicGeneric, NoResult, LinkableConstant::globalObject(*this, node), valueGPR, baseGPR, node->cacheableIdentifier().rawBits()));
    addSlowPathGenerator(slowPathCall(reallocating, this, operationPutByMegamorphicReallocating, NoResult, TrustedImmPtr(&vm()), baseGPR, valueGPR, scratch3GPR));
    noResult(node);
}

void SpeculativeJIT::compilePutByValMegamorphic(Node* node)
{
    SpeculateCellOperand base(this, m_graph.child(node, 0));
    UseKind subscriptUseKind = m_graph.child(node, 1).useKind();
    std::optional<SpeculateCellOperand> subscriptAsCell;
    std::optional<JSValueOperand> subscriptAsValue;
    GPRReg subscriptGPR;
    if (subscriptUseKind == UntypedUse) {
        subscriptAsValue.emplace(this, m_graph.child(node, 1));
        subscriptGPR = subscriptAsValue->gpr();
    } else {
        ASSERT(subscriptUseKind == StringUse || subscriptUseKind == SymbolUse);
        subscriptAsCell.emplace(this, m_graph.child(node, 1));
        subscriptGPR = subscriptAsCell->gpr();
    }
    JSValueOperand value(this, m_graph.child(node, 2));
    GPRTemporary scratch1(this);
    GPRTemporary scratch2(this);
    GPRTemporary scratch3(this);
    GPRTemporary scratch4(this);

    GPRReg baseGPR = base.gpr();
    GPRReg valueGPR = value.gpr();
    GPRReg scratch1GPR = scratch1.gpr();
    GPRReg scratch2GPR = scratch2.gpr();
    GPRReg scratch3GPR = scratch3.gpr();
    GPRReg scratch4GPR = scratch4.gpr();

    bool propertyIsString = subscriptUseKind == StringUse;
    bool propertyIsSymbol = subscriptUseKind == SymbolUse;
    if (propertyIsString)
        speculateString(m_graph.child(node, 1), subscriptGPR);
    else if (propertyIsSymbol)
        speculateSymbol(m_graph.child(node, 1), subscriptGPR);
    else {
        auto& subscriptValue = m_state.forNode(m_graph.child(node, 1));
        if (subscriptValue.isType(SpecString))
            propertyIsString = true;
        else if (subscriptValue.isType(SpecSymbol))
            propertyIsSymbol = true;
    }

    JumpList slowCases = loadCacheableIdentifierImpl(subscriptGPR, scratch4GPR, propertyIsString, propertyIsSymbol, !propertyIsSymbol && canBeRope(m_graph.child(node, 1)));

    auto [slow, reallocating] = storeMegamorphicProperty(vm(), baseGPR, scratch4GPR, nullptr, valueGPR, scratch1GPR, scratch2GPR, scratch3GPR);
    slowCases.append(WTF::move(slow));

    addSlowPathGenerator(slowPathCall(slowCases, this, node->ecmaMode().isStrict() ? operationPutByValStrictMegamorphicGeneric : operationPutByValSloppyMegamorphicGeneric, NoResult, LinkableConstant::globalObject(*this, node), baseGPR, subscriptGPR, valueGPR));
    addSlowPathGenerator(slowPathCall(reallocating, this, operationPutByMegamorphicReallocating, NoResult, TrustedImmPtr(&vm()), baseGPR, valueGPR, scratch3GPR));
    noResult(node);
}

void SpeculativeJIT::compileCreateClonedArguments(Node* node)
{
    if (m_graph.isWatchingHavingABadTimeWatchpoint(node)) {
        JSGlobalObject* globalObject = m_graph.globalObjectFor(node->origin.semantic);

        GPRTemporary storage(this);
        GPRTemporary result(this);
        GPRTemporary size(this);
        GPRTemporary scratch(this);
        GPRTemporary scratch2(this);

        GPRReg storageGPR = storage.gpr();
        GPRReg resultGPR = result.gpr();
        GPRReg sizeGPR = size.gpr();
        GPRReg scratchGPR = scratch.gpr();
        GPRReg scratch2GPR = scratch2.gpr();

        JumpList slowCases;

        emitGetArgumentCount(node->origin.semantic, sizeGPR);

        move(TrustedImmPtr(nullptr), storageGPR);
        slowCases.append(branch32(AboveOrEqual, sizeGPR, TrustedImm32(MAX_STORAGE_VECTOR_LENGTH)));

        {
            // ClonedArguments' butterfly requires property storage for "length".
            size_t outOfLineCapacity = globalObject->clonedArgumentsStructure()->outOfLineCapacity();
            static_assert((1U << 3) == sizeof(JSValue));
            lshift32(sizeGPR, TrustedImm32(3), scratchGPR);
            add32(TrustedImm32(sizeof(IndexingHeader) + outOfLineCapacity * sizeof(JSValue)), scratchGPR, scratch2GPR);
            emitAllocateVariableSized(storageGPR, vm().auxiliarySpace(), scratch2GPR, scratchGPR, resultGPR, slowCases);
            addPtr(TrustedImm32(sizeof(IndexingHeader) + outOfLineCapacity * sizeof(JSValue)), storageGPR);
            static_assert(Butterfly::offsetOfPublicLength() + static_cast<ptrdiff_t>(sizeof(uint32_t)) == Butterfly::offsetOfVectorLength());
            storePair32(sizeGPR, sizeGPR, storageGPR, TrustedImm32(Butterfly::offsetOfPublicLength()));
            emitInitializeOutOfLineStorage(storageGPR, outOfLineCapacity, scratchGPR);
        }

        emitAllocateJSObject<ClonedArguments>(resultGPR, TrustedImmPtr(m_graph.registerStructure(globalObject->clonedArgumentsStructure())), storageGPR, scratchGPR, scratch2GPR, slowCases, SlowAllocationResult::UndefinedBehavior);

        emitGetCallee(node->origin.semantic, scratchGPR);
        storePtr(scratchGPR, Address(resultGPR, ClonedArguments::offsetOfCallee()));
        boxInt32(sizeGPR, scratchGPR);
        storeValue(scratchGPR, Address(storageGPR, offsetRelativeToBase(clonedArgumentsLengthPropertyOffset)));

        emitGetArgumentStart(node->origin.semantic, scratchGPR);
        Jump done = branchTest32(Zero, sizeGPR);
        Label loop = label();
        sub32(TrustedImm32(1), sizeGPR);
        loadValue(BaseIndex(scratchGPR, sizeGPR, TimesEight), scratch2GPR);
        storeValue(scratch2GPR, BaseIndex(storageGPR, sizeGPR, TimesEight));
        branchTest32(NonZero, sizeGPR).linkTo(loop, this);
        done.link(this);

        mutatorFence(vm());

        Vector<SilentRegisterSavePlan> savePlans;
        silentSpillAllRegistersImpl(false, savePlans, resultGPR);
        auto doneFromSlowPath = label();
        addSlowPathGeneratorLambda([=, this, savePlans = WTF::move(savePlans), slowCases = WTF::move(slowCases)] () {
            slowCases.link(this);
            silentSpill(savePlans);

            setupArgument(5, [&] (GPRReg destGPR) { move(storageGPR, destGPR); });
            setupArgument(4, [&] (GPRReg destGPR) { emitGetCallee(node->origin.semantic, destGPR); });
            setupArgument(3, [&] (GPRReg destGPR) { emitGetArgumentCount(node->origin.semantic, destGPR); });
            setupArgument(2, [&] (GPRReg destGPR) { emitGetArgumentStart(node->origin.semantic, destGPR); });
            setupArgument(
                1, [&] (GPRReg destGPR) {
                    loadLinkableConstant(LinkableConstant(*this, globalObject->clonedArgumentsStructure()), destGPR);
                });
            setupArgument(
                0, [&] (GPRReg destGPR) {
                    loadLinkableConstant(LinkableConstant::globalObject(*this, node), destGPR);
                });

            appendCall(operationCreateClonedArguments);
            std::optional<GPRReg> exception = tryHandleOrGetExceptionUnderSilentSpill<decltype(operationCreateClonedArguments)>(savePlans, resultGPR);
            setupResults(resultGPR);
            silentFill(savePlans);

            if (exception)
                exceptionCheck(*exception);

            jump().linkTo(doneFromSlowPath, this);
        });

        cellResult(resultGPR, node);
        return;
    }

    GPRFlushedCallResult result(this);
    GPRReg resultGPR = result.gpr();
    flushRegisters();

    JSGlobalObject* globalObject = m_graph.globalObjectFor(node->origin.semantic);

    // We set up the arguments ourselves, because we have the whole register file and we can
    // set them up directly into the argument registers.

    // Arguments: 0:JSGlobalObject*, 1:structure, 2:start, 3:length, 4:callee, 5:butterfly
    setupArgument(5, [&] (GPRReg destGPR) { move(TrustedImm32(0), destGPR); });
    setupArgument(4, [&] (GPRReg destGPR) { emitGetCallee(node->origin.semantic, destGPR); });
    setupArgument(3, [&] (GPRReg destGPR) { emitGetArgumentCount(node->origin.semantic, destGPR); });
    setupArgument(2, [&] (GPRReg destGPR) { emitGetArgumentStart(node->origin.semantic, destGPR); });
    setupArgument(
        1, [&] (GPRReg destGPR) {
            loadLinkableConstant(LinkableConstant(*this, globalObject->clonedArgumentsStructure()), destGPR);
        });
    setupArgument(
        0, [&] (GPRReg destGPR) {
            loadLinkableConstant(LinkableConstant::globalObject(*this, node), destGPR);
        });

    appendCall(operationCreateClonedArguments);
    operationExceptionCheck<decltype(operationCreateClonedArguments)>();
    setupResults(resultGPR);

    cellResult(resultGPR, node);
}

void SpeculativeJIT::unboxNumberAsDouble(Node* node, FPRReg boxedFPR, FPRReg resultFPR, GPRReg scratchGPR)
{
    ASSERT(boxedFPR != resultFPR);

    if (!m_compileOkay)
        return;

    move64ToDouble(GPRInfo::numberTagRegister, resultFPR);
    add64(boxedFPR, resultFPR, resultFPR);

    Jump fuzzJump = emitOSRExitFuzzCheck();
    Jump notDouble = branchIfNaN(resultFPR);
    OSRExitJumpPlaceholder notNumber = speculationCheck(BadType, JSValueSource { }, node);
    Label done = label();
    addSlowPathGeneratorLambda([=, this] {
        notDouble.link(this);
        moveDoubleTo64(boxedFPR, scratchGPR);
        Jump notInt32 = branchIfNotInt32(scratchGPR);
        convertInt32ToDouble(scratchGPR, resultFPR);
        jump().linkTo(done, this);

        notInt32.link(this);
        JumpList notNumberJumps(branchIfNotNumber(scratchGPR));
        if (fuzzJump.isSet())
            notNumberJumps.append(fuzzJump);
        notNumber.fill(this, notNumberJumps);
        jump().linkTo(done, this);
    });
}

void SpeculativeJIT::boxDoubleAsDouble(Edge valueEdge, FPRReg inputFPR, FPRReg resultFPR)
{
    ASSERT(inputFPR != fpTempRegister && resultFPR != fpTempRegister);
    if (m_state.forNode(valueEdge).couldBeType(SpecDoubleImpureNaN)) {
        purifyNaN(inputFPR, resultFPR);
        inputFPR = resultFPR;
    }
    move64ToDouble(GPRInfo::numberTagRegister, fpTempRegister);
    sub64(inputFPR, fpTempRegister, resultFPR);
}

void SpeculativeJIT::compileMapStorage(Node* node)
{
    SpeculateCellOperand map(this, node->child1());
    GPRTemporary result(this);

    GPRReg mapGPR = map.gpr();
    GPRReg resultGPR = result.gpr();

    if (node->child1().useKind() == MapObjectUse) {
        speculateMapObject(node->child1(), mapGPR);
        loadPtr(Address(mapGPR, JSMap::offsetOfStorage()), resultGPR);
    } else if (node->child1().useKind() == SetObjectUse) {
        speculateSetObject(node->child1(), mapGPR);
        loadPtr(Address(mapGPR, JSSet::offsetOfStorage()), resultGPR);
    } else
        RELEASE_ASSERT_NOT_REACHED();

    jsValueResult(resultGPR, node);
}

void SpeculativeJIT::compileMapIteratorNext(Node* node)
{
    bool isMapIterator = node->child2().useKind() == MapObjectUse;

    // Storage may be empty (raw zero) on the very first iteration; load as JSValue
    // and treat the raw bits as a pointer for null/sentinel testing.
    JSValueOperand storage(this, node->child1());
    SpeculateCellOperand iteratedObject(this, node->child2());
    SpeculateInt32Operand currentEntry(this, node->child3());

    GPRTemporary newStorage(this);
    GPRTemporary newEntry(this);
    GPRTemporary scratch1(this);
    GPRTemporary scratch2(this);

    GPRReg storageGPR = storage.gpr();
    GPRReg iteratedObjectGPR = iteratedObject.gpr();
    GPRReg currentEntryGPR = currentEntry.gpr();
    GPRReg newStorageGPR = newStorage.gpr();
    GPRReg newEntryGPR = newEntry.gpr();
    GPRReg scratchGPR1 = scratch1.gpr();
    GPRReg scratchGPR2 = scratch2.gpr();

    if (isMapIterator)
        speculateMapObject(node->child2(), iteratedObjectGPR);
    else
        speculateSetObject(node->child2(), iteratedObjectGPR);

    uint8_t entrySize = isMapIterator ? JSMap::Helper::EntrySize : JSSet::Helper::EntrySize;
    uint32_t capacityIndex = isMapIterator ? JSMap::Helper::capacityIndex() : JSSet::Helper::capacityIndex();
    uint32_t hashTableStartIndex = isMapIterator ? JSMap::Helper::hashTableStartIndex() : JSSet::Helper::hashTableStartIndex();
    uint32_t aliveEntryCountIndex = isMapIterator ? JSMap::Helper::aliveEntryCountIndex() : JSSet::Helper::aliveEntryCountIndex();
    auto storageOffset = isMapIterator ? JSMap::offsetOfStorage() : JSSet::offsetOfStorage();

    JITCompiler::JumpList slowCases;
    JITCompiler::JumpList markClosed;
    JITCompiler::JumpList doneCases;

    auto storageEmpty = branchTestPtr(JITCompiler::Zero, storageGPR);
    auto returnSentinel = branchLinkableConstant(JITCompiler::Equal, storageGPR, LinkableConstant(*this, vm().orderedHashTableSentinel()));

    // Check if storage is obsolete
    load64(Address(storageGPR, JSCellButterfly::offsetOfData() + aliveEntryCountIndex * sizeof(uint64_t)), scratchGPR2);
    slowCases.append(branchIfNotInt32(scratchGPR2));

    // Fast path: iterate to find next non-deleted entry.
    move(currentEntryGPR, newEntryGPR);
    load32(Address(storageGPR, JSCellButterfly::offsetOfData() + capacityIndex * sizeof(uint64_t)), scratchGPR1);
    add32(TrustedImm32(hashTableStartIndex), scratchGPR1);
    if (entrySize == 3) {
        lshift32(newEntryGPR, TrustedImm32(1), scratchGPR2);
        add32(newEntryGPR, scratchGPR2);
    } else if (entrySize == 2)
        add32(newEntryGPR, newEntryGPR, scratchGPR2);
    add32(scratchGPR2, scratchGPR1);

    auto loopStart = label();
    load64(BaseIndex(storageGPR, scratchGPR1, TimesEight, JSCellButterfly::offsetOfData()), scratchGPR2);
    markClosed.append(branchTest64(JITCompiler::Zero, scratchGPR2));

    add32(TrustedImm32(1), newEntryGPR);
    add32(TrustedImm32(entrySize), scratchGPR1);
    branchLinkableConstant(JITCompiler::Equal, scratchGPR2, LinkableConstant(*this, vm().orderedHashTableDeletedValue())).linkTo(loopStart, this);

    // Found a valid entry: storage unchanged, newEntry holds advanced position.
    move(storageGPR, newStorageGPR);
    doneCases.append(jump());

    // Closed because of empty initial map or end of table.
    storageEmpty.link(this);
    loadPtr(Address(iteratedObjectGPR, storageOffset), scratchGPR1);
    slowCases.append(branchTest64(JITCompiler::NonZero, scratchGPR1));

    markClosed.link(this);
    loadLinkableConstant(LinkableConstant(*this, vm().orderedHashTableSentinel()), newStorageGPR);
    move(TrustedImm32(0), newEntryGPR);
    doneCases.append(jump());

    returnSentinel.link(this);
    move(storageGPR, newStorageGPR);
    move(TrustedImm32(0), newEntryGPR);

    doneCases.link(this);
    auto doneLabel = label();

    if (!slowCases.empty()) {
        Vector<SilentRegisterSavePlan> savePlans;
        silentSpillAllRegistersImpl(false, savePlans, newStorageGPR, newEntryGPR);

        addSlowPathGeneratorLambda([=, this, slowCases = WTF::move(slowCases), savePlans = WTF::move(savePlans)] () mutable {
            slowCases.link(this);
            silentSpill(savePlans);
            setupArguments<decltype(operationMapIteratorNext)>(TrustedImmPtr(&vm()), storageGPR, iteratedObjectGPR, currentEntryGPR);
            appendCallSetResult(isMapIterator ? operationMapIteratorNext : operationSetIteratorNext, newStorageGPR, newEntryGPR);
            silentFill(savePlans);
            jump().linkTo(doneLabel, this);
        });
    }

    useChildren(node);
    cellTupleResultWithoutUsingChildren(newStorageGPR, node, 0);
    strictInt32TupleResultWithoutUsingChildren(newEntryGPR, node, 1);
}

void SpeculativeJIT::compileStringIteratorNext(Node* node)
{
    SpeculateCellOperand string(this, node->child1());
    SpeculateStrictInt32Operand position(this, node->child2());
    GPRTemporary resultValue(this);
    GPRTemporary resultPosition(this);

    GPRReg stringGPR = string.gpr();
    GPRReg positionGPR = position.gpr();
    GPRReg resultValueGPR = resultValue.gpr();
    GPRReg resultPositionGPR = resultPosition.gpr();

    bool isStringIteratorNextWithUndefined = node->op() == StringIteratorNextWithUndefined;

    speculateString(node->child1(), stringGPR);

    VM& vm = this->vm();
    JumpList slowCases;
    JumpList doneCases;

    // Inline only characters up to maxSingleCharacterString, which are cached single-character strings.
    // Ropes and larger characters fall back to operationStringIteratorNext.
    loadPtr(Address(stringGPR, JSString::offsetOfValue()), resultValueGPR);
    slowCases.append(branchIfRopeStringImpl(resultValueGPR));
    load32(Address(resultValueGPR, StringImpl::lengthMemoryOffset()), resultPositionGPR);

    // position >= length is an unsigned compare, which also catches position == doneIndex (-1).
    Jump isDone = branch32(AboveOrEqual, positionGPR, resultPositionGPR);

    loadPtr(Address(resultValueGPR, StringImpl::dataOffset()), resultPositionGPR);
    Jump is16Bit = branchTest64(Zero, Address(resultValueGPR, StringImpl::stateOffset()), TrustedImm32(StringImpl::flagIs8Bit()));

    load8(BaseIndex(resultPositionGPR, positionGPR, TimesOne), resultValueGPR);
    Label haveCharacter = label();
    move(TrustedImmPtr(vm.smallStrings.singleCharacterStrings()), resultPositionGPR);
    loadPtr(BaseIndex(resultPositionGPR, resultValueGPR, ScalePtr), resultValueGPR);
    add32(TrustedImm32(1), positionGPR, resultPositionGPR);
    doneCases.append(jump());

    is16Bit.link(this);
    load16(BaseIndex(resultPositionGPR, positionGPR, TimesTwo), resultValueGPR);
    slowCases.append(branch32(Above, resultValueGPR, TrustedImm32(maxSingleCharacterString)));
    jump().linkTo(haveCharacter, this);

    isDone.link(this);
    if (isStringIteratorNextWithUndefined)
        move(TrustedImm64(JSValue::encode(jsUndefined())), resultValueGPR);
    else
        loadLinkableConstant(LinkableConstant(*this, jsEmptyString(vm)), resultValueGPR);
    move(TrustedImm32(JSStringIterator::doneIndex), resultPositionGPR);

    doneCases.link(this);

    Vector<SilentRegisterSavePlan> savePlans;
    silentSpillAllRegistersImpl(false, savePlans, resultValueGPR, resultPositionGPR);
    Label doneOperationCall = label();
    addSlowPathGeneratorLambda([=, this, savePlans = WTF::move(savePlans), slowCases = WTF::move(slowCases)]() mutable {
        slowCases.link(this);
        silentSpill(savePlans);
        setupArguments<decltype(operationStringIteratorNext)>(LinkableConstant::globalObject(*this, node), stringGPR, positionGPR);
        appendCall(operationStringIteratorNext);
        std::optional<GPRReg> exceptionReg = tryHandleOrGetExceptionUnderSilentSpill<decltype(operationStringIteratorNext)>(savePlans, resultValueGPR, resultPositionGPR);
        setupResults(resultValueGPR, resultPositionGPR);
        if (isStringIteratorNextWithUndefined) {
            auto notDone = branch32(NotEqual, resultPositionGPR, TrustedImm32(JSStringIterator::doneIndex));
            move(TrustedImm64(JSValue::encode(jsUndefined())), resultValueGPR);
            notDone.link(this);
        }
        silentFill(savePlans);
        if (exceptionReg)
            exceptionCheck(*exceptionReg);
        jump().linkTo(doneOperationCall, this);
    });

    useChildren(node);
    if (isStringIteratorNextWithUndefined)
        jsValueTupleResultWithoutUsingChildren(resultValueGPR, node, 0);
    else
        cellTupleResultWithoutUsingChildren(resultValueGPR, node, 0);
    strictInt32TupleResultWithoutUsingChildren(resultPositionGPR, node, 1);
}

// JSPromise inline allocation puts the flags in the high 16 bits of the 64-bit slot.
static_assert(CompactPointerTuple<JSCell*, uint16_t>::maxNumberOfBitsInPointer == 48,
    "JSPromise JIT initialization assumes a 48-bit pointer / 16-bit type packing");

void SpeculativeJIT::compileCreatePromise(Node* node)
{
    JSGlobalObject* globalObject = m_graph.globalObjectFor(node->origin.semantic);

    SpeculateCellOperand callee(this, node->child1());
    GPRTemporary result(this);
    GPRTemporary structure(this);
    GPRTemporary scratch1(this);
    GPRTemporary scratch2(this);

    GPRReg calleeGPR = callee.gpr();
    GPRReg resultGPR = result.gpr();
    GPRReg structureGPR = structure.gpr();
    GPRReg scratch1GPR = scratch1.gpr();
    GPRReg scratch2GPR = scratch2.gpr();
    // Rare data is only used to access the allocator & structure
    // We can avoid using an additional GPR this way
    GPRReg rareDataGPR = structureGPR;

    move(TrustedImmPtr(m_graph.registerStructure(globalObject->promiseStructure())), structureGPR);
    auto fastPromisePath = branchLinkableConstant(Equal, calleeGPR, LinkableConstant(*this, globalObject->promiseConstructor()));

    JumpList slowCases;

    slowCases.append(branchIfNotFunction(calleeGPR));
    loadPtr(Address(calleeGPR, JSFunction::offsetOfExecutableOrRareData()), rareDataGPR);
    slowCases.append(branchTestPtr(Zero, rareDataGPR, TrustedImm32(JSFunction::rareDataTag)));
    load32(Address(rareDataGPR, FunctionRareData::offsetOfInternalFunctionAllocationProfile() + InternalFunctionAllocationProfile::offsetOfStructureID() - JSFunction::rareDataTag), structureGPR);
    slowCases.append(branchTest32(Zero, structureGPR));
    emitNonNullDecodeZeroExtendedStructureID(structureGPR, structureGPR);
    move(TrustedImmPtr(JSPromise::info()), scratch1GPR);
    slowCases.append(branchPtr(NotEqual, scratch1GPR, Address(structureGPR, Structure::classInfoOffset())));
    loadLinkableConstant(LinkableConstant::globalObject(*this, node), scratch1GPR);
    slowCases.append(branchPtr(NotEqual, scratch1GPR, Address(structureGPR, Structure::realmOffset())));

    fastPromisePath.link(this);
    auto butterfly = TrustedImmPtr(nullptr);
    emitAllocateJSObjectWithKnownSize<JSPromise>(resultGPR, structureGPR, butterfly, scratch1GPR, scratch2GPR, slowCases, sizeof(JSPromise), SlowAllocationResult::UndefinedBehavior);
    store64(TrustedImm64(0), Address(resultGPR, JSPromise::offsetOfPacked()));
    storeTrustedValue(JSValue(), Address(resultGPR, JSPromise::offsetOfSlot()));
    mutatorFence(vm());

    addSlowPathGenerator(slowPathCall(slowCases, this, operationCreatePromise, resultGPR, LinkableConstant::globalObject(*this, node), calleeGPR));

    cellResult(resultGPR, node);
}

void SpeculativeJIT::compileNewPromise(Node* node)
{
    GPRTemporary result(this);
    GPRTemporary scratch1(this);
    GPRTemporary scratch2(this);

    GPRReg resultGPR = result.gpr();
    GPRReg scratch1GPR = scratch1.gpr();
    GPRReg scratch2GPR = scratch2.gpr();

    JumpList slowCases;
    FrozenValue* structure = m_graph.freezeStrong(node->structure().get());
    auto butterfly = TrustedImmPtr(nullptr);
    emitAllocateJSObjectWithKnownSize<JSPromise>(resultGPR, TrustedImmPtr(structure), butterfly, scratch1GPR, scratch2GPR, slowCases, sizeof(JSPromise), SlowAllocationResult::UndefinedBehavior);
    store64(TrustedImm64(0), Address(resultGPR, JSPromise::offsetOfPacked()));
    storeTrustedValue(JSValue(), Address(resultGPR, JSPromise::offsetOfSlot()));
    mutatorFence(vm());

    addSlowPathGenerator(slowPathCall(slowCases, this, operationNewPromise, resultGPR, TrustedImmPtr(&vm()), TrustedImmPtr(structure)));
    cellResult(resultGPR, node);
}

void SpeculativeJIT::compileNewResolvedPromise(Node* node)
{
    JSGlobalObject* globalObject = m_graph.globalObjectFor(node->origin.semantic);
    if (node->isResolvedValueKnownNonThenable() || !(m_state.forNode(node->child1()).m_type & SpecObject)) {
        JSValueOperand argument(this, node->child1());

        GPRTemporary result(this);
        GPRTemporary scratch1(this);
        GPRTemporary scratch2(this);

        GPRReg argumentGPR = argument.gpr();
        GPRReg resultGPR = result.gpr();
        GPRReg scratch1GPR = scratch1.gpr();
        GPRReg scratch2GPR = scratch2.gpr();

        JumpList slowCases;

        auto structure = m_graph.registerStructure(globalObject->promiseStructure());
        auto butterfly = TrustedImmPtr(nullptr);
        emitAllocateJSObjectWithKnownSize<JSPromise>(resultGPR, TrustedImmPtr(structure), butterfly, scratch1GPR, scratch2GPR, slowCases, sizeof(JSPromise), SlowAllocationResult::UndefinedBehavior);
        store64(TrustedImm64((static_cast<uint64_t>(JSPromise::Status::Fulfilled) | JSPromise::isFirstResolvingFunctionCalledFlag) << CompactPointerTuple<JSCell*, uint16_t>::maxNumberOfBitsInPointer), Address(resultGPR, JSPromise::offsetOfPacked()));
        storeValue(argumentGPR, Address(resultGPR, JSPromise::offsetOfSlot()));
        mutatorFence(vm());

        addSlowPathGenerator(slowPathCall(slowCases, this, operationNewResolvedPromise, resultGPR, LinkableConstant::globalObject(*this, node), argumentGPR));

        cellResult(resultGPR, node);
        return;
    }

    JSValueOperand argument(this, node->child1());
    GPRReg argumentGPR = argument.gpr();

    flushRegisters();
    GPRFlushedCallResult result(this);
    GPRReg resultGPR = result.gpr();
    callOperation(operationNewResolvedPromise, resultGPR, LinkableConstant::globalObject(*this, node), argumentGPR);
    cellResult(resultGPR, node);
}

void SpeculativeJIT::compileArrayUnshift(Node* node)
{
    ASSERT(node->arrayMode().isJSArray());

    Edge& storageEdge = m_graph.varArgChild(node, 0);
    Edge& arrayEdge = m_graph.varArgChild(node, 1);
    unsigned elementOffset = 2;
    unsigned elementCount = node->numChildren() - elementOffset;
    ASSERT(elementCount >= 1);

    SpeculateCellOperand base(this, arrayEdge);
    StorageOperand storage(this, storageEdge);
    GPRTemporary storageLength(this);

    GPRReg baseGPR = base.gpr();
    GPRReg storageGPR = storage.gpr();
    GPRReg storageLengthGPR = storageLength.gpr();

    switch (node->arrayMode().type()) {
    case Array::Int32:
    case Array::Contiguous: {
        if (elementCount == 1) {
            Edge& valueEdge = m_graph.varArgChild(node, elementOffset);
            JSValueOperand value(this, valueEdge, ManualOperandSpeculation);
            GPRReg valueGPR = value.gpr();
            if (node->arrayMode().type() == Array::Int32) {
                ASSERT(valueEdge.useKind() == Int32Use);
                speculateInt32(valueEdge);
            }

            GPRTemporary tmp(this);
            GPRReg tmpGPR = tmp.gpr();

            JumpList slowCases;
            load32(Address(storageGPR, Butterfly::offsetOfPublicLength()), storageLengthGPR);
            slowCases.append(branch32(AboveOrEqual, storageLengthGPR, TrustedImm32(2)));

            Jump emptyCase = branchTest32(Zero, storageLengthGPR);

            slowCases.append(branch32(Below, Address(storageGPR, Butterfly::offsetOfVectorLength()), TrustedImm32(2)));
            load64(Address(storageGPR), tmpGPR);
            slowCases.append(branchIfEmpty(tmpGPR));
            store64(tmpGPR, Address(storageGPR, sizeof(JSValue)));
            Jump lengthOneDone = jump();

            emptyCase.link(this);
            slowCases.append(branch32(Below, Address(storageGPR, Butterfly::offsetOfVectorLength()), TrustedImm32(1)));

            lengthOneDone.link(this);
            store64(valueGPR, Address(storageGPR));
            add32(TrustedImm32(1), storageLengthGPR);
            store32(storageLengthGPR, Address(storageGPR, Butterfly::offsetOfPublicLength()));
            boxInt32(storageLengthGPR, storageLengthGPR);

            addSlowPathGenerator(slowPathCall(slowCases, this, operationArrayUnshift, storageLengthGPR, LinkableConstant::globalObject(*this, node), baseGPR, valueGPR));

            jsValueResult(storageLengthGPR, node);
            return;
        }

        if (node->arrayMode().type() == Array::Int32) {
            for (unsigned i = 0; i < elementCount; ++i) {
                Edge element = m_graph.varArgChild(node, i + elementOffset);
                ASSERT(element.useKind() == Int32Use);
                speculateInt32(element);
            }
        }

        size_t scratchSize = sizeof(EncodedJSValue) * elementCount;
        ScratchBuffer* scratchBuffer = vm().scratchBufferForSize(scratchSize);
        GPRTemporary buffer(this);
        GPRReg bufferGPR = buffer.gpr();
        move(TrustedImmPtr(static_cast<EncodedJSValue*>(scratchBuffer->dataBuffer())), bufferGPR);

        for (unsigned i = 0; i < elementCount; ++i) {
            Edge& element = m_graph.varArgChild(node, i + elementOffset);
            JSValueOperand value(this, element, ManualOperandSpeculation);
            GPRReg valueGPR = value.gpr();
            storeValue(valueGPR, Address(bufferGPR, sizeof(EncodedJSValue) * i));
            value.use();
        }

        base.use();
        storage.use();

        flushRegisters();
        callOperation(operationArrayUnshiftMultiple, storageLengthGPR, LinkableConstant::globalObject(*this, node), baseGPR, bufferGPR, TrustedImm32(elementCount));
        exceptionCheck();

        jsValueResult(storageLengthGPR, node, DataFormatJS, UseChildrenCalledExplicitly);
        return;
    }

    case Array::Double: {
        if (elementCount == 1) {
            Edge& valueEdge = m_graph.varArgChild(node, elementOffset);
            speculate(node, valueEdge);
            SpeculateDoubleOperand value(this, valueEdge);
            FPRReg valueFPR = value.fpr();

            FPRTemporary existing(this);
            FPRReg existingFPR = existing.fpr();

            JumpList slowCases;
            load32(Address(storageGPR, Butterfly::offsetOfPublicLength()), storageLengthGPR);
            slowCases.append(branch32(AboveOrEqual, storageLengthGPR, TrustedImm32(2)));

            Jump emptyCase = branchTest32(Zero, storageLengthGPR);

            slowCases.append(branch32(Below, Address(storageGPR, Butterfly::offsetOfVectorLength()), TrustedImm32(2)));
            loadDouble(Address(storageGPR), existingFPR);
            slowCases.append(branchIfNaN(existingFPR));
            storeDouble(existingFPR, Address(storageGPR, sizeof(double)));
            Jump lengthOneDone = jump();

            emptyCase.link(this);
            slowCases.append(branch32(Below, Address(storageGPR, Butterfly::offsetOfVectorLength()), TrustedImm32(1)));

            lengthOneDone.link(this);
            storeDouble(valueFPR, Address(storageGPR));
            add32(TrustedImm32(1), storageLengthGPR);
            store32(storageLengthGPR, Address(storageGPR, Butterfly::offsetOfPublicLength()));
            boxInt32(storageLengthGPR, storageLengthGPR);

            addSlowPathGenerator(slowPathCall(slowCases, this, operationArrayUnshiftDouble, storageLengthGPR, LinkableConstant::globalObject(*this, node), baseGPR, valueFPR));

            jsValueResult(storageLengthGPR, node);
            return;
        }

        for (unsigned i = 0; i < elementCount; ++i) {
            Edge element = m_graph.varArgChild(node, i + elementOffset);
            ASSERT(element.useKind() == DoubleRepRealUse);
            speculate(node, element);
        }

        size_t scratchSize = sizeof(double) * elementCount;
        ScratchBuffer* scratchBuffer = vm().scratchBufferForSize(scratchSize);
        GPRTemporary buffer(this);
        GPRReg bufferGPR = buffer.gpr();
        move(TrustedImmPtr(static_cast<EncodedJSValue*>(scratchBuffer->dataBuffer())), bufferGPR);

        for (unsigned i = 0; i < elementCount; ++i) {
            Edge& element = m_graph.varArgChild(node, i + elementOffset);
            SpeculateDoubleOperand value(this, element);
            FPRReg valueFPR = value.fpr();
            storeDouble(valueFPR, Address(bufferGPR, sizeof(double) * i));
            value.use();
        }

        base.use();
        storage.use();

        flushRegisters();
        callOperation(operationArrayUnshiftDoubleMultiple, storageLengthGPR, LinkableConstant::globalObject(*this, node), baseGPR, bufferGPR, TrustedImm32(elementCount));
        exceptionCheck();

        jsValueResult(storageLengthGPR, node, DataFormatJS, UseChildrenCalledExplicitly);
        return;
    }

    default:
        DFG_CRASH(m_graph, node, "Bad array mode"_s);
        break;
    }
}

static IndexingType arrayModeToIndexingType(ArrayModes oneArrayMode)
{
    switch (oneArrayMode) {
    case asArrayModesIgnoringTypedArrays(ArrayWithInt32):
        return ArrayWithInt32;
    case asArrayModesIgnoringTypedArrays(ArrayWithDouble):
        return ArrayWithDouble;
    case asArrayModesIgnoringTypedArrays(ArrayWithContiguous):
        return ArrayWithContiguous;
    case asArrayModesIgnoringTypedArrays(CopyOnWriteArrayWithInt32):
        return CopyOnWriteArrayWithInt32;
    case asArrayModesIgnoringTypedArrays(CopyOnWriteArrayWithDouble):
        return CopyOnWriteArrayWithDouble;
    case asArrayModesIgnoringTypedArrays(CopyOnWriteArrayWithContiguous):
        return CopyOnWriteArrayWithContiguous;

    default:
        RELEASE_ASSERT_NOT_REACHED();
        return ArrayWithContiguous;
    }
}

static TypedArrayType arrayModeToTypedArrayType(ArrayModes oneArrayMode)
{
    switch (oneArrayMode) {
    case Int8ArrayMode:
        return TypeInt8;
    case Int16ArrayMode:
        return TypeInt16;
    case Int32ArrayMode:
        return TypeInt32;
    case Uint8ArrayMode:
        return TypeUint8;
    case Uint8ClampedArrayMode:
        return TypeUint8Clamped;
    case Uint16ArrayMode:
        return TypeUint16;
    case Uint32ArrayMode:
        return TypeUint32;
    case Float32ArrayMode:
        return TypeFloat32;
    case Float64ArrayMode:
        return TypeFloat64;
    default:
        RELEASE_ASSERT_NOT_REACHED();
        return TypeFloat64;
    }
}

void SpeculativeJIT::compileMultiGetByVal(Node* node)
{
    // Mostly similar to FTL MultiGetByVal handling. FTL picks Int32 / Int52 results in ValueRepReduction from the
    // uses; here FixupPhase picks them from the prediction and the array modes.

    constexpr ArrayModes arrayModesForJSArray = ALL_ARRAY_ARRAY_MODES;
    constexpr ArrayModes arrayModesForTypedArrays = ALL_TYPED_ARRAY_MODES;

    ArrayMode arrayMode = node->arrayMode();
    ArrayModes arrayModes = node->multiGetByValData().m_arrayModes;

    Edge& baseEdge = m_graph.child(node, 0);
    Edge& indexEdge = m_graph.child(node, 1);

    SpeculateCellOperand base(this, baseEdge);
    SpeculateStrictInt32Operand index(this, indexEdge);
    GPRTemporary scratch1(this);
    GPRTemporary scratch2(this);
    GPRTemporary result(this);

    GPRReg baseGPR = base.gpr();
    GPRReg indexGPR = index.gpr();
    GPRReg scratch1GPR = scratch1.gpr();
    GPRReg scratch2GPR = scratch2.gpr();
    GPRReg resultGPR = result.gpr();

    bool needsFPR = node->hasDoubleResult() || (arrayModes & (asArrayModesIgnoringTypedArrays(ArrayWithDouble) | Float32ArrayMode | Float64ArrayMode | Uint32ArrayMode));
    std::optional<FPRTemporary> fprTemp;
    FPRReg resultFPR = InvalidFPRReg;
    if (needsFPR) {
        fprTemp.emplace(this);
        resultFPR = fprTemp->fpr();
    }

    bool needsPNaNFPR = node->hasDoubleResult()
        && arrayMode.isInBoundsSaneChain()
        && (arrayModes & asArrayModesIgnoringTypedArrays(ArrayWithDouble));
    std::optional<FPRTemporary> pNaNFPRTemp;
    FPRReg pNaNFPR = InvalidFPRReg;
    if (needsPNaNFPR) {
        pNaNFPRTemp.emplace(this);
        pNaNFPR = pNaNFPRTemp->fpr();
        move64ToDouble(TrustedImm64(std::bit_cast<uint64_t>(PNaN)), pNaNFPR);
    }

    std::optional<FPRTemporary> int52ScratchFPRTemp;
    FPRReg int52ScratchFPR = InvalidFPRReg;
    if (node->hasInt52Result() && (arrayModes & asArrayModesIgnoringTypedArrays(ArrayWithDouble))) {
        int52ScratchFPRTemp.emplace(this);
        int52ScratchFPR = int52ScratchFPRTemp->fpr();
    }

    JumpList doneCases;
    JumpList bailoutCases;
    JumpList jsArraySlowCases;
    JumpList jsArrayUndefinedCases;
    JumpList typedArrayUndefinedCases;

    if (arrayModes & arrayModesForJSArray) {
        load8(Address(baseGPR, JSCell::indexingTypeAndMiscOffset()), scratch1GPR);
        and32(TrustedImm32(IndexingTypeMask), scratch1GPR);

        auto handleJSArrayLoad = [&](IndexingType expectedType) {
            loadPtr(Address(baseGPR, JSObject::butterflyOffset()), scratch2GPR);
            Jump outOfBounds = branch32(AboveOrEqual, indexGPR, Address(scratch2GPR, Butterfly::offsetOfPublicLength()));

            if (arrayMode.isInBounds()) {
                speculationCheck(OutOfBounds, JSValueSource(baseGPR), nullptr, outOfBounds);

                if (expectedType == ArrayWithDouble) {
                    loadDouble(BaseIndex(scratch2GPR, indexGPR, TimesEight), resultFPR);
                    if (arrayMode.isInBoundsSaneChain()) {
                        ASSERT(!node->hasInt52Result() && !node->hasInt32Result());
                        if (node->hasDoubleResult())
                            moveDoubleConditionallyDouble(DoubleNotEqualOrUnordered, resultFPR, resultFPR, pNaNFPR, resultFPR, resultFPR);
                        else {
                            boxDouble(resultFPR, resultGPR);
                            move(TrustedImm64(JSValue::encode(jsUndefined())), scratch1GPR);
                            moveConditionallyDouble(DoubleNotEqualOrUnordered, resultFPR, resultFPR, scratch1GPR, resultGPR, resultGPR);
                        }
                    } else {
                        speculationCheck(LoadFromHole, JSValueSource(baseGPR), nullptr, branchIfNaN(resultFPR));
                        if (node->hasInt52Result()) {
                            // CSE can give this result to the uses of another load of the same element, and those may observe -0.
                            constexpr bool canIgnoreNegativeZero = false;
                            JumpList failureCases;
                            branchConvertDoubleToInt52(resultFPR, resultGPR, failureCases, scratch1GPR, int52ScratchFPR, canIgnoreNegativeZero);
                            speculationCheck(Int52Overflow, JSValueSource(baseGPR), nullptr, failureCases);
                        } else {
                            RELEASE_ASSERT(!node->hasInt32Result());
                            if (!node->hasDoubleResult())
                                boxDouble(resultFPR, resultGPR);
                        }
                    }
                } else {
                    load64(BaseIndex(scratch2GPR, indexGPR, TimesEight), resultGPR);
                    if (arrayMode.isInBoundsSaneChain()) {
                        ASSERT(!node->hasInt52Result() && !node->hasInt32Result());
                        move(TrustedImm64(JSValue::encode(jsUndefined())), scratch1GPR);
                        moveConditionally64(Equal, resultGPR, TrustedImm32(0), scratch1GPR, resultGPR, resultGPR);
                    } else {
                        speculationCheck(LoadFromHole, JSValueSource(baseGPR), nullptr, branchIfEmpty(resultGPR));
                        if (node->hasInt52Result()) {
                            ASSERT(expectedType == ArrayWithInt32);
                            signExtend32ToPtr(resultGPR, resultGPR);
                        } else if (node->hasInt32Result()) {
                            ASSERT(expectedType == ArrayWithInt32);
                            zeroExtend32ToWord(resultGPR, resultGPR);
                        }
                    }
                }
                doneCases.append(jump());
                return;
            }

            ASSERT(!node->hasDoubleResult() && !node->hasInt52Result() && !node->hasInt32Result());
            JumpList& slowJumps = arrayMode.isOutOfBoundsSaneChain() ? jsArrayUndefinedCases : jsArraySlowCases;
            slowJumps.append(outOfBounds);

            if (expectedType == ArrayWithDouble) {
                loadDouble(BaseIndex(scratch2GPR, indexGPR, TimesEight), resultFPR);
                slowJumps.append(branchIfNaN(resultFPR));
                boxDouble(resultFPR, resultGPR);
            } else {
                load64(BaseIndex(scratch2GPR, indexGPR, TimesEight), resultGPR);
                slowJumps.append(branchIfEmpty(resultGPR));
            }
            doneCases.append(jump());
        };

        for (unsigned i = 0; i < sizeof(ArrayModes) * CHAR_BIT; ++i) {
            ArrayModes oneArrayMode = 1ULL << i;
            if (!((arrayModes & arrayModesForJSArray) & oneArrayMode))
                continue;

            IndexingType expectedType = arrayModeToIndexingType(oneArrayMode);
            Jump notMatching = branch32(NotEqual, scratch1GPR, TrustedImm32(expectedType));
            handleJSArrayLoad(expectedType);
            notMatching.link(this);
        }
    }

    if (arrayModes & arrayModesForTypedArrays) {
        unsigned typedArrayPopCount = std::popcount(arrayModes & arrayModesForTypedArrays);
        if (typedArrayPopCount > 1)
            bailoutCases.append(branchIfNotType(baseGPR, JSTypeRange { static_cast<JSType>(FirstTypedArrayType), static_cast<JSType>(LastTypedArrayTypeExcludingDataView) }));

        std::optional<TypedArrayType> singleTypedArrayType;
        if (typedArrayPopCount == 1)
            singleTypedArrayType = arrayModeToTypedArrayType(arrayModes & arrayModesForTypedArrays);

        if (singleTypedArrayType) {
            JSType jsType = typeForTypedArrayType(*singleTypedArrayType);
            Jump notMatching = branch8(NotEqual, Address(baseGPR, JSCell::typeInfoTypeOffset()), TrustedImm32(jsType));
            bailoutCases.append(notMatching);
        }

        if (!arrayMode.mayBeResizableOrGrowableSharedTypedArray()) {
            if (!m_graph.isNeverResizableOrGrowableSharedTypedArrayIncludingDataView(m_state.forNode(baseEdge)))
                speculationCheck(UnexpectedResizableArrayBufferView, JSValueSource(baseGPR), node, branchTest8(NonZero, Address(baseGPR, JSArrayBufferView::offsetOfMode()), TrustedImm32(isResizableOrGrowableSharedMode)));
#if USE(LARGE_TYPED_ARRAYS)
            load64(Address(baseGPR, JSArrayBufferView::offsetOfLength()), scratch1GPR);
#else
            load32(Address(baseGPR, JSArrayBufferView::offsetOfLength()), scratch1GPR);
#endif
        } else
            loadTypedArrayLength(baseGPR, scratch1GPR, scratch2GPR, scratch1GPR, singleTypedArrayType);

        Jump typedArrayOutOfBounds;
#if USE(LARGE_TYPED_ARRAYS)
        signExtend32ToPtr(indexGPR, scratch2GPR);
        typedArrayOutOfBounds = branch64(AboveOrEqual, scratch2GPR, scratch1GPR);
#else
        typedArrayOutOfBounds = branch32(AboveOrEqual, indexGPR, scratch1GPR);
#endif

        if (arrayMode.isOutOfBounds()) {
            ASSERT(!node->hasDoubleResult() && !node->hasInt52Result() && !node->hasInt32Result());
            typedArrayUndefinedCases.append(typedArrayOutOfBounds);
        } else
            speculationCheck(OutOfBounds, JSValueSource(baseGPR), nullptr, typedArrayOutOfBounds);

        loadPtr(Address(baseGPR, JSArrayBufferView::offsetOfVector()), scratch2GPR);
        cageTypedArrayStorage(baseGPR, scratch2GPR);

        auto handleTypedArrayLoad = [&](TypedArrayType type) {
            if (isInt(type)) {
                ASSERT(!node->hasDoubleResult());
                loadFromIntTypedArray(scratch2GPR, indexGPR, scratch1GPR, type);
                if (node->hasInt52Result()) {
                    if (JSC::isSigned(type))
                        signExtend32ToPtr(scratch1GPR, resultGPR);
                    else
                        zeroExtend32ToWord(scratch1GPR, resultGPR);
                    doneCases.append(jump());
                    return;
                }
                if (node->hasInt32Result()) {
                    ASSERT(elementSize(type) < 4 || JSC::isSigned(type));
                    zeroExtend32ToWord(scratch1GPR, resultGPR);
                    doneCases.append(jump());
                    return;
                }
                if (elementSize(type) < 4 || JSC::isSigned(type))
                    boxInt32(scratch1GPR, resultGPR);
                else if (node->shouldSpeculateInt32()) {
                    speculationCheck(ExitKind::Overflow, JSValueSource(), nullptr, branch32(LessThan, scratch1GPR, TrustedImm32(0)));
                    boxInt32(scratch1GPR, resultGPR);
                } else {
                    convertUInt32ToDouble(scratch1GPR, resultFPR);
                    boxDouble(resultFPR, resultGPR);
                }
                doneCases.append(jump());
                return;
            }

            ASSERT(isFloat(type));
            ASSERT(!node->hasInt52Result() && !node->hasInt32Result());
            switch (type) {
            case TypeFloat32:
                loadFloat(BaseIndex(scratch2GPR, indexGPR, TimesFour), resultFPR);
                convertFloatToDouble(resultFPR, resultFPR);
                break;
            case TypeFloat64:
                loadDouble(BaseIndex(scratch2GPR, indexGPR, TimesEight), resultFPR);
                break;
            default:
                RELEASE_ASSERT_NOT_REACHED();
            }
            if (!node->hasDoubleResult()) {
                purifyNaN(resultFPR, resultFPR);
                boxDouble(resultFPR, resultGPR);
            }
            doneCases.append(jump());
        };

        if (singleTypedArrayType)
            handleTypedArrayLoad(*singleTypedArrayType);
        else {
            // scratch1GPR is free here — its previous use as the typed-array length is over.
            load8(Address(baseGPR, JSCell::typeInfoTypeOffset()), scratch1GPR);
            for (unsigned i = 0; i < sizeof(ArrayModes) * CHAR_BIT; ++i) {
                ArrayModes oneArrayMode = 1ULL << i;
                if (!((arrayModes & arrayModesForTypedArrays) & oneArrayMode))
                    continue;
                TypedArrayType type = arrayModeToTypedArrayType(oneArrayMode);
                JSType jsType = typeForTypedArrayType(type);
                Jump notMatching = branch32(NotEqual, scratch1GPR, TrustedImm32(jsType));
                handleTypedArrayLoad(type);
                notMatching.link(this);
            }
        }
    }

    bailoutCases.append(jump());
    speculationCheck(BadIndexingType, JSValueSource(baseGPR), nullptr, bailoutCases);

    if (!jsArrayUndefinedCases.empty()) {
        jsArrayUndefinedCases.link(this);
        speculationCheck(NegativeIndex, JSValueSource(baseGPR), nullptr, branch32(LessThan, indexGPR, TrustedImm32(0)));
        // Fall through to the typedArrayUndefinedCases handler below (or directly to the move).
    }

    if (!typedArrayUndefinedCases.empty() || !jsArrayUndefinedCases.empty()) {
        typedArrayUndefinedCases.link(this);
        move(TrustedImm64(JSValue::encode(jsUndefined())), resultGPR);
        // Fall through to doneCases.link(this).
    }

    doneCases.link(this);

    if (!jsArraySlowCases.empty())
        addSlowPathGenerator(slowPathCall(jsArraySlowCases, this, operationGetByValObjectInt, resultGPR, LinkableConstant::globalObject(*this, node), baseGPR, indexGPR));

    if (node->hasDoubleResult())
        doubleResult(resultFPR, node);
    else if (node->hasInt52Result())
        strictInt52Result(resultGPR, node);
    else if (node->hasInt32Result())
        strictInt32Result(resultGPR, node);
    else
        jsValueResult(resultGPR, node);
}

void SpeculativeJIT::compileMultiPutByVal(Node* node)
{
    constexpr ArrayModes arrayModesForJSArray = ALL_ARRAY_ARRAY_MODES;
    constexpr ArrayModes arrayModesForTypedArrays = ALL_TYPED_ARRAY_MODES;

    ArrayMode arrayMode = node->arrayMode().modeForPut();
    ArrayModes arrayModes = node->multiPutByValData().m_arrayModes;

    Edge& baseEdge = m_graph.child(node, 0);
    Edge& indexEdge = m_graph.child(node, 1);
    Edge& valueEdge = m_graph.child(node, 2);

    SpeculateCellOperand base(this, baseEdge);
    SpeculateStrictInt32Operand index(this, indexEdge);
    SpeculateInt32Operand value(this, valueEdge);
    GPRTemporary scratch1(this);
    GPRTemporary scratch2(this);

    GPRReg baseGPR = base.gpr();
    GPRReg indexGPR = index.gpr();
    GPRReg valueGPR = value.gpr();
    GPRReg scratch1GPR = scratch1.gpr();
    GPRReg scratch2GPR = scratch2.gpr();

    // lengthScratch is only used when extending publicLength on the OOB JSArray store fast path.
    bool needsLengthScratch = (arrayModes & arrayModesForJSArray) && !arrayMode.isInBounds();
    std::optional<GPRTemporary> lengthScratch;
    GPRReg lengthScratchGPR = InvalidGPRReg;
    if (needsLengthScratch) {
        lengthScratch.emplace(this);
        lengthScratchGPR = lengthScratch->gpr();
    }

    // Boxed Int32 is needed by JSArray Int32 / Contiguous fast paths, and by the
    // operationPutByValBeyondArrayBounds slow path (which any OOB JSArray mode reaches).
    // Pure ArrayWithDouble in-bounds doesn't read the boxed value.
    constexpr ArrayModes nonDoubleJSArrayModes = asArrayModesIgnoringTypedArrays(ArrayWithInt32) | asArrayModesIgnoringTypedArrays(ArrayWithContiguous);
    bool needsBoxedValue = (arrayModes & nonDoubleJSArrayModes) || ((arrayModes & arrayModesForJSArray) && arrayMode.isOutOfBounds());
    GPRReg boxedValueGPR = InvalidGPRReg;
    std::optional<GPRTemporary> boxedValueScratch;
    if (needsBoxedValue) {
        boxedValueScratch.emplace(this);
        boxedValueGPR = boxedValueScratch->gpr();
        boxInt32(valueGPR, boxedValueGPR);
    }

    bool needsDoubleValue = arrayModes & (asArrayModesIgnoringTypedArrays(ArrayWithDouble) | Float32ArrayMode | Float64ArrayMode);
    FPRReg doubleValueFPR = InvalidFPRReg;
    std::optional<FPRTemporary> doubleValueScratch;
    if (needsDoubleValue) {
        doubleValueScratch.emplace(this);
        doubleValueFPR = doubleValueScratch->fpr();
        convertInt32ToDouble(valueGPR, doubleValueFPR);
    }

    bool needsFloatScratch = arrayModes & Float32ArrayMode;
    FPRReg floatScratchFPR = InvalidFPRReg;
    std::optional<FPRTemporary> floatScratch;
    if (needsFloatScratch) {
        floatScratch.emplace(this);
        floatScratchFPR = floatScratch->fpr();
    }

    JumpList doneCases;
    JumpList bailoutCases;
    JumpList jsArraySlowCases;

    if (arrayModes & arrayModesForJSArray) {
        load8(Address(baseGPR, JSCell::indexingTypeAndMiscOffset()), scratch1GPR);
        and32(TrustedImm32(IndexingModeMask), scratch1GPR);

        auto handleJSArrayStore = [&](IndexingType expectedMode) {
            loadPtr(Address(baseGPR, JSObject::butterflyOffset()), scratch2GPR);

            if (arrayMode.isInBounds())
                speculationCheck(OutOfBounds, JSValueSource(baseGPR), nullptr, branch32(AboveOrEqual, indexGPR, Address(scratch2GPR, Butterfly::offsetOfPublicLength())));
            else {
                Jump inBoundsCase = branch32(Below, indexGPR, Address(scratch2GPR, Butterfly::offsetOfPublicLength()));

                Jump outOfVector = branch32(AboveOrEqual, indexGPR, Address(scratch2GPR, Butterfly::offsetOfVectorLength()));
                if (arrayMode.isOutOfBounds())
                    jsArraySlowCases.append(outOfVector);
                else
                    speculationCheck(OutOfBounds, JSValueSource(baseGPR), nullptr, outOfVector);

                add32(TrustedImm32(1), indexGPR, lengthScratchGPR);
                store32(lengthScratchGPR, Address(scratch2GPR, Butterfly::offsetOfPublicLength()));

                inBoundsCase.link(this);
            }

            if (expectedMode == ArrayWithDouble || expectedMode == CopyOnWriteArrayWithDouble)
                storeDouble(doubleValueFPR, BaseIndex(scratch2GPR, indexGPR, TimesEight));
            else
                store64(boxedValueGPR, BaseIndex(scratch2GPR, indexGPR, TimesEight));

            doneCases.append(jump());
        };

        for (unsigned i = 0; i < sizeof(ArrayModes) * CHAR_BIT; ++i) {
            ArrayModes oneArrayMode = 1ULL << i;
            if (!((arrayModes & arrayModesForJSArray) & oneArrayMode))
                continue;
            IndexingType indexingMode = arrayModeToIndexingType(oneArrayMode);
            Jump notMatching = branch32(NotEqual, scratch1GPR, TrustedImm32(indexingMode));
            handleJSArrayStore(indexingMode);
            notMatching.link(this);
        }
    }

    if (arrayModes & arrayModesForTypedArrays) {
        unsigned typedArrayPopCount = std::popcount(arrayModes & arrayModesForTypedArrays);
        if (typedArrayPopCount > 1)
            bailoutCases.append(branchIfNotType(baseGPR, JSTypeRange { static_cast<JSType>(FirstTypedArrayType), static_cast<JSType>(LastTypedArrayTypeExcludingDataView) }));

        std::optional<TypedArrayType> singleTypedArrayType;
        if (typedArrayPopCount == 1)
            singleTypedArrayType = arrayModeToTypedArrayType(arrayModes & arrayModesForTypedArrays);

        if (singleTypedArrayType) {
            JSType jsType = typeForTypedArrayType(*singleTypedArrayType);
            Jump notMatching = branch8(NotEqual, Address(baseGPR, JSCell::typeInfoTypeOffset()), TrustedImm32(jsType));
            bailoutCases.append(notMatching);
        }

        if (!arrayMode.mayBeResizableOrGrowableSharedTypedArray()) {
            if (!m_graph.isNeverResizableOrGrowableSharedTypedArrayIncludingDataView(m_state.forNode(baseEdge)))
                speculationCheck(UnexpectedResizableArrayBufferView, JSValueSource(baseGPR), node, branchTest8(NonZero, Address(baseGPR, JSArrayBufferView::offsetOfMode()), TrustedImm32(isResizableOrGrowableSharedMode)));
#if USE(LARGE_TYPED_ARRAYS)
            load64(Address(baseGPR, JSArrayBufferView::offsetOfLength()), scratch1GPR);
#else
            load32(Address(baseGPR, JSArrayBufferView::offsetOfLength()), scratch1GPR);
#endif
        } else
            loadTypedArrayLength(baseGPR, scratch1GPR, scratch2GPR, scratch1GPR, singleTypedArrayType);

        Jump typedArrayOutOfBounds;
#if USE(LARGE_TYPED_ARRAYS)
        signExtend32ToPtr(indexGPR, scratch2GPR);
        typedArrayOutOfBounds = branch64(AboveOrEqual, scratch2GPR, scratch1GPR);
#else
        typedArrayOutOfBounds = branch32(AboveOrEqual, indexGPR, scratch1GPR);
#endif

        if (arrayMode.isOutOfBounds())
            doneCases.append(typedArrayOutOfBounds);
        else
            speculationCheck(OutOfBounds, JSValueSource(baseGPR), nullptr, typedArrayOutOfBounds);

        loadPtr(Address(baseGPR, JSArrayBufferView::offsetOfVector()), scratch2GPR);
        cageTypedArrayStorage(baseGPR, scratch2GPR);

        auto handleTypedArrayStore = [&](TypedArrayType type) {
            if (isInt(type)) {
                if (type == TypeUint8Clamped) {
                    compileClampIntegerToByte(valueGPR, scratch1GPR);
                    store8(scratch1GPR, BaseIndex(scratch2GPR, indexGPR, TimesOne));
                } else {
                    switch (elementSize(type)) {
                    case 1:
                        store8(valueGPR, BaseIndex(scratch2GPR, indexGPR, TimesOne));
                        break;
                    case 2:
                        store16(valueGPR, BaseIndex(scratch2GPR, indexGPR, TimesTwo));
                        break;
                    case 4:
                        store32(valueGPR, BaseIndex(scratch2GPR, indexGPR, TimesFour));
                        break;
                    default:
                        RELEASE_ASSERT_NOT_REACHED();
                    }
                }
                doneCases.append(jump());
                return;
            }

            ASSERT(isFloat(type));
            switch (type) {
            case TypeFloat32:
                convertDoubleToFloat(doubleValueFPR, floatScratchFPR);
                storeFloat(floatScratchFPR, BaseIndex(scratch2GPR, indexGPR, TimesFour));
                break;
            case TypeFloat64:
                storeDouble(doubleValueFPR, BaseIndex(scratch2GPR, indexGPR, TimesEight));
                break;
            default:
                RELEASE_ASSERT_NOT_REACHED();
            }
            doneCases.append(jump());
        };

        if (singleTypedArrayType)
            handleTypedArrayStore(*singleTypedArrayType);
        else {
            // scratch1GPR is free here — its previous use as the typed-array length is over.
            load8(Address(baseGPR, JSCell::typeInfoTypeOffset()), scratch1GPR);
            for (unsigned i = 0; i < sizeof(ArrayModes) * CHAR_BIT; ++i) {
                ArrayModes oneArrayMode = 1ULL << i;
                if (!((arrayModes & arrayModesForTypedArrays) & oneArrayMode))
                    continue;
                TypedArrayType type = arrayModeToTypedArrayType(oneArrayMode);
                JSType jsType = typeForTypedArrayType(type);
                Jump notMatching = branch32(NotEqual, scratch1GPR, TrustedImm32(jsType));
                handleTypedArrayStore(type);
                notMatching.link(this);
            }
        }
    }

    bailoutCases.append(jump());
    speculationCheck(BadIndexingType, JSValueSource(baseGPR), nullptr, bailoutCases);

    doneCases.link(this);

    if (!jsArraySlowCases.empty()) {
        auto* op = node->ecmaMode().isStrict() ? operationPutByValBeyondArrayBoundsStrict : operationPutByValBeyondArrayBoundsSloppy;
        addSlowPathGenerator(slowPathCall(jsArraySlowCases, this, op, NoResult, LinkableConstant::globalObject(*this, node), baseGPR, indexGPR, boxedValueGPR));
    }

    noResult(node);
}

#if USE(BUN_JSC_ADDITIONS)

void SpeculativeJIT::compileBufferRead(Node* node)
{
    Edge& baseEdge = m_graph.varArgChild(node, 0);
    Edge& offsetEdge = m_graph.varArgChild(node, 1);
    Edge& storageEdge = m_graph.varArgChild(node, 2);
    DataViewData data = node->bufferAccessData();
    ASSERT(data.byteSize == 1 || data.isLittleEndian != TriState::Indeterminate);

    SpeculateCellOperand base(this, baseEdge);
    SpeculateStrictInt32Operand offset(this, offsetEdge);
    StorageOperand storage(this, storageEdge);
    GPRReg baseGPR = base.gpr();
    GPRReg offsetGPR = offset.gpr();
    GPRReg storageGPR = storage.gpr();

    GPRTemporary temp1(this);
    GPRTemporary temp2(this);
    GPRReg t1 = temp1.gpr();
    GPRReg t2 = temp2.gpr();

    if (node->arrayMode().mayBeResizableOrGrowableSharedTypedArray())
        loadTypedArrayLength(baseGPR, t1, t2, t1, TypeUint8);
    else {
        if (!m_graph.isNeverResizableOrGrowableSharedTypedArrayIncludingDataView(m_state.forNode(baseEdge)))
            speculationCheck(UnexpectedResizableArrayBufferView, JSValueSource(baseGPR), node, branchTest8(NonZero, Address(baseGPR, JSArrayBufferView::offsetOfMode()), TrustedImm32(isResizableOrGrowableSharedMode)));
#if USE(LARGE_TYPED_ARRAYS)
        load64(Address(baseGPR, JSArrayBufferView::offsetOfLength()), t1);
#else
        load32(Address(baseGPR, JSArrayBufferView::offsetOfLength()), t1);
#endif
    }

    speculationCheck(OutOfBounds, JSValueSource(), node, branch32(LessThan, offsetGPR, TrustedImm32(0)));
    zeroExtend32ToWord(offsetGPR, t2);
    if (data.byteSize > 1)
        add64(TrustedImm32(data.byteSize - 1), t2);
    speculationCheck(OutOfBounds, JSValueSource(), node, branch64(AboveOrEqual, t2, t1));

    zeroExtend32ToWord(offsetGPR, t1);
    auto address = BaseIndex(storageGPR, t1, TimesOne);
    bool isBigEndian = data.isLittleEndian == TriState::False;

    if (node->op() == BufferReadInt) {
        switch (data.byteSize) {
        case 1:
            if (data.isSigned)
                load8SignedExtendTo32(address, t2);
            else
                load8(address, t2);
            strictInt32Result(t2, node);
            break;
        case 2:
            if (isBigEndian) {
                load16(address, t2);
                byteSwap16(t2);
                if (data.isSigned)
                    signExtend16To32(t2, t2);
            } else if (data.isSigned)
                load16SignedExtendTo32(address, t2);
            else
                load16(address, t2);
            strictInt32Result(t2, node);
            break;
        case 4:
            load32(address, t2);
            if (isBigEndian)
                byteSwap32(t2);
            if (data.isSigned)
                strictInt32Result(t2, node);
            else
                strictInt52Result(t2, node);
            break;
        case 8: {
            load64(address, t2);
            if (isBigEndian)
                byteSwap64(t2);
            GPRTemporary result(this);
            GPRTemporary scratch(this);
            GPRReg resultGPR = result.gpr();
            GPRReg scratchGPR = scratch.gpr();

            JumpList slowCases;
            emitAllocateJSBigInt64(vm(), resultGPR, t2, scratchGPR, t1, TrustedImmPtr(m_graph.registerStructure(vm().bigIntStructure.get())), data.isSigned, slowCases);
            if (data.isSigned)
                addSlowPathGenerator(slowPathCall(slowCases, this, operationInt64ToBigInt, resultGPR, LinkableConstant::globalObject(*this, node), t2));
            else
                addSlowPathGenerator(slowPathCall(slowCases, this, operationUInt64ToBigInt, resultGPR, LinkableConstant::globalObject(*this, node), t2));
            jsValueResult(resultGPR, node);
            break;
        }
        default:
            RELEASE_ASSERT_NOT_REACHED();
        }
        return;
    }

    ASSERT(node->op() == BufferReadFloat);
    FPRTemporary result(this);
    FPRReg resultFPR = result.fpr();
    switch (data.byteSize) {
    case 4:
        if (isBigEndian) {
            load32(address, t2);
            byteSwap32(t2);
            move32ToFloat(t2, resultFPR);
        } else
            loadFloat(address, resultFPR);
        convertFloatToDouble(resultFPR, resultFPR);
        break;
    case 8:
        if (isBigEndian) {
            load64(address, t2);
            byteSwap64(t2);
            move64ToDouble(t2, resultFPR);
        } else
            loadDouble(address, resultFPR);
        break;
    default:
        RELEASE_ASSERT_NOT_REACHED();
    }
    doubleResult(resultFPR, node);
}

void SpeculativeJIT::compileBufferWrite(Node* node)
{
    Edge& baseEdge = m_graph.varArgChild(node, 0);
    Edge& offsetEdge = m_graph.varArgChild(node, 1);
    Edge& valueEdge = m_graph.varArgChild(node, 2);
    Edge& storageEdge = m_graph.varArgChild(node, 3);
    DataViewData data = node->bufferAccessData();
    ASSERT(data.byteSize == 1 || data.isLittleEndian != TriState::Indeterminate);

    SpeculateCellOperand base(this, baseEdge);
    SpeculateStrictInt32Operand offset(this, offsetEdge);
    StorageOperand storage(this, storageEdge);
    GPRReg baseGPR = base.gpr();
    GPRReg offsetGPR = offset.gpr();
    GPRReg storageGPR = storage.gpr();

    std::optional<SpeculateInt32Operand> int32Value;
    std::optional<SpeculateStrictInt52Operand> int52Value;
    std::optional<SpeculateDoubleOperand> doubleValue;
    std::optional<SpeculateCellOperand> bigIntValue;
    std::optional<FPRTemporary> fprTemporary;
    GPRReg valueGPR = InvalidGPRReg;
    FPRReg valueFPR = InvalidFPRReg;
    FPRReg tempFPR = InvalidFPRReg;
    switch (valueEdge.useKind()) {
    case Int32Use:
        int32Value.emplace(this, valueEdge);
        valueGPR = int32Value->gpr();
        break;
    case Int52RepUse:
        int52Value.emplace(this, valueEdge);
        valueGPR = int52Value->gpr();
        break;
    case DoubleRepUse:
        doubleValue.emplace(this, valueEdge);
        valueFPR = doubleValue->fpr();
        if (data.byteSize == 4) {
            fprTemporary.emplace(this);
            tempFPR = fprTemporary->fpr();
        }
        break;
    case HeapBigIntUse:
        bigIntValue.emplace(this, valueEdge);
        valueGPR = bigIntValue->gpr();
        speculateHeapBigInt(valueEdge, valueGPR);
        break;
    default:
        RELEASE_ASSERT_NOT_REACHED();
    }

    GPRTemporary temp1(this);
    GPRTemporary temp2(this);
    GPRTemporary temp3(this);
    GPRReg t1 = temp1.gpr();
    GPRReg t2 = temp2.gpr();
    GPRReg t3 = temp3.gpr();

    if (node->arrayMode().mayBeResizableOrGrowableSharedTypedArray())
        loadTypedArrayLength(baseGPR, t1, t2, t1, TypeUint8);
    else {
        if (!m_graph.isNeverResizableOrGrowableSharedTypedArrayIncludingDataView(m_state.forNode(baseEdge)))
            speculationCheck(UnexpectedResizableArrayBufferView, JSValueSource(baseGPR), node, branchTest8(NonZero, Address(baseGPR, JSArrayBufferView::offsetOfMode()), TrustedImm32(isResizableOrGrowableSharedMode)));
#if USE(LARGE_TYPED_ARRAYS)
        load64(Address(baseGPR, JSArrayBufferView::offsetOfLength()), t1);
#else
        load32(Address(baseGPR, JSArrayBufferView::offsetOfLength()), t1);
#endif
    }

    speculationCheck(OutOfBounds, JSValueSource(), node, branch32(LessThan, offsetGPR, TrustedImm32(0)));
    zeroExtend32ToWord(offsetGPR, t2);
    if (data.byteSize > 1)
        add64(TrustedImm32(data.byteSize - 1), t2);
    speculationCheck(OutOfBounds, JSValueSource(), node, branch64(AboveOrEqual, t2, t1));

    if (!data.isFloatingPoint) {
        switch (data.byteSize) {
        case 1:
            RELEASE_ASSERT(valueEdge.useKind() == Int32Use);
            speculationCheck(OutOfBounds, JSValueSource(), node, branch32(LessThan, valueGPR, TrustedImm32(data.isSigned ? -0x80 : 0)));
            speculationCheck(OutOfBounds, JSValueSource(), node, branch32(GreaterThan, valueGPR, TrustedImm32(data.isSigned ? 0x7f : 0xff)));
            break;
        case 2:
            RELEASE_ASSERT(valueEdge.useKind() == Int32Use);
            speculationCheck(OutOfBounds, JSValueSource(), node, branch32(LessThan, valueGPR, TrustedImm32(data.isSigned ? -0x8000 : 0)));
            speculationCheck(OutOfBounds, JSValueSource(), node, branch32(GreaterThan, valueGPR, TrustedImm32(data.isSigned ? 0x7fff : 0xffff)));
            break;
        case 4:
            if (data.isSigned)
                RELEASE_ASSERT(valueEdge.useKind() == Int32Use);
            else {
                RELEASE_ASSERT(valueEdge.useKind() == Int52RepUse);
                speculationCheck(OutOfBounds, JSValueSource(), node, branch64(Above, valueGPR, TrustedImm64(0xffffffffLL)));
            }
            break;
        case 8: {
            RELEASE_ASSERT(valueEdge.useKind() == HeapBigIntUse);
            speculationCheck(OutOfBounds, JSValueSource(), node, branch32(Above, Address(valueGPR, JSBigInt::offsetOfLength()), TrustedImm32(1)));
            load8(Address(valueGPR, JSCell::typeInfoFlagsOffset()), t1);
            and32(TrustedImm32(TypeInfoPerCellBit), t1);
            if (data.isSigned) {
                toBigInt64(valueGPR, t2);
                auto isZero = branchTest64(Zero, t2);
                compare32(NotEqual, t1, TrustedImm32(0), t1);
                compare64(LessThan, t2, TrustedImm32(0), t3);
                speculationCheck(OutOfBounds, JSValueSource(), node, branch32(NotEqual, t1, t3));
                isZero.link(this);
            } else {
                speculationCheck(OutOfBounds, JSValueSource(), node, branchTest32(NonZero, t1));
                toBigInt64(valueGPR, t2);
            }
            break;
        }
        default:
            RELEASE_ASSERT_NOT_REACHED();
        }
    }

    zeroExtend32ToWord(offsetGPR, t1);
    auto address = BaseIndex(storageGPR, t1, TimesOne);
    bool isBigEndian = data.isLittleEndian == TriState::False;

    if (data.isFloatingPoint) {
        RELEASE_ASSERT(valueEdge.useKind() == DoubleRepUse);
        RELEASE_ASSERT(valueFPR != InvalidFPRReg);
        if (data.byteSize == 4) {
            RELEASE_ASSERT(tempFPR != InvalidFPRReg);
            convertDoubleToFloat(valueFPR, tempFPR);
            if (isBigEndian) {
                moveFloatTo32(tempFPR, t2);
                byteSwap32(t2);
                store32(t2, address);
            } else
                storeFloat(tempFPR, address);
        } else {
            RELEASE_ASSERT(data.byteSize == 8);
            if (isBigEndian) {
                moveDoubleTo64(valueFPR, t2);
                byteSwap64(t2);
                store64(t2, address);
            } else
                storeDouble(valueFPR, address);
        }
    } else {
        RELEASE_ASSERT(valueGPR != InvalidGPRReg);
        switch (data.byteSize) {
        case 1:
            store8(valueGPR, address);
            break;
        case 2:
            if (isBigEndian) {
                move(valueGPR, t2);
                byteSwap16(t2);
                store16(t2, address);
            } else
                store16(valueGPR, address);
            break;
        case 4:
            if (isBigEndian) {
                zeroExtend32ToWord(valueGPR, t2);
                byteSwap32(t2);
                store32(t2, address);
            } else
                store32(valueGPR, address);
            break;
        case 8:
            if (isBigEndian)
                byteSwap64(t2);
            store64(t2, address);
            break;
        default:
            RELEASE_ASSERT_NOT_REACHED();
        }
    }

    noResult(node);
}

#endif // USE(BUN_JSC_ADDITIONS)

void SpeculativeJIT::emitFirstCharacterBitmapMatch(const uint8_t* bitmap, GPRReg characterGPR, GPRReg scratch1GPR, GPRReg scratch2GPR, JumpList& matchMaybeCases)
{
    move(TrustedImmPtr(bitmap), scratch1GPR);
#if CPU(ARM64)
    extractUnsignedBitfield32(characterGPR, TrustedImm32(6), TrustedImm32(2), scratch2GPR);
    load64(BaseIndex(scratch1GPR, scratch2GPR, TimesEight), scratch2GPR);
    urshift64(characterGPR, scratch2GPR);
    matchMaybeCases.append(branchTest64(NonZero, scratch2GPR, TrustedImm32(1)));
#else
    urshift32(characterGPR, TrustedImm32(6), scratch2GPR);
    load64(BaseIndex(scratch1GPR, scratch2GPR, TimesEight), scratch2GPR);
    matchMaybeCases.append(branchTestBit64(NonZero, scratch2GPR, characterGPR));
#endif
}

void SpeculativeJIT::emitRegExpAnchoredFirstCharacterFilterGuards(const uint8_t* bitmap, GPRReg argumentGPR, GPRReg scratch1GPR, GPRReg scratch2GPR, GPRReg scratch3GPR, JumpList& slowCases)
{
    ASSERT(noOverlap(argumentGPR, scratch1GPR, scratch2GPR, scratch3GPR));

    emitLoad8BitStringCharactersAndLength(argumentGPR, true, scratch1GPR, scratch2GPR, slowCases);

    // An anchored pattern that reaches here cannot match empty, so delegate an empty string.
    slowCases.append(branchTest32(Zero, scratch2GPR));

    load8(Address(scratch1GPR), scratch2GPR);
    emitFirstCharacterBitmapMatch(bitmap, scratch2GPR, scratch1GPR, scratch3GPR, slowCases);
}

void SpeculativeJIT::emitRegExpStickyFirstCharacterFilterGuards(const uint8_t* bitmap, GPRReg baseGPR, GPRReg argumentGPR, GPRReg scratch1GPR, GPRReg scratch2GPR, GPRReg scratch3GPR, JumpList& slowCases)
{
    ASSERT(noOverlap(baseGPR, scratch1GPR, scratch2GPR, scratch3GPR));
    ASSERT(noOverlap(argumentGPR, scratch1GPR, scratch2GPR, scratch3GPR));

    // The string must be a resolved 8-bit string.
    loadPtr(Address(argumentGPR, JSString::offsetOfValue()), scratch1GPR);
    slowCases.append(branchIfRopeStringImpl(scratch1GPR));
    slowCases.append(branchTest64(Zero, Address(scratch1GPR, StringImpl::stateOffset()), TrustedImm32(StringImpl::flagIs8Bit())));

    // lastIndex must be writable so the inline no-match path can reset it to 0.
    slowCases.append(branchTest32(NonZero, Address(baseGPR, RegExpObject::offsetOfRegExpAndFlags()), TrustedImm32(RegExpObject::lastIndexIsNotWritableFlag)));

    load64(Address(baseGPR, RegExpObject::offsetOfLastIndex()), scratch2GPR);
    slowCases.append(branchIfNotInt32(scratch2GPR));
    zeroExtend32ToWord(scratch2GPR, scratch2GPR);

    // Need 0 <= lastIndex < length.
    load32(Address(scratch1GPR, StringImpl::lengthMemoryOffset()), scratch3GPR);
    slowCases.append(branch32(AboveOrEqual, scratch2GPR, scratch3GPR));

    loadPtr(Address(scratch1GPR, StringImpl::dataOffset()), scratch1GPR);
    load8(BaseIndex(scratch1GPR, scratch2GPR, TimesOne), scratch3GPR);
    emitFirstCharacterBitmapMatch(bitmap, scratch3GPR, scratch1GPR, scratch2GPR, slowCases);
}

void SpeculativeJIT::emitRegExpMinimumLengthFilterGuards(std::optional<unsigned> constantMinimumSize, GPRReg baseGPR, GPRReg argumentGPR, bool argumentCanBeRope, GPRReg scratch1GPR, GPRReg scratch2GPR, JumpList& slowCases)
{
    ASSERT(noOverlap(baseGPR, scratch1GPR, scratch2GPR));
    ASSERT(noOverlap(argumentGPR, scratch1GPR, scratch2GPR));

    loadPtr(Address(argumentGPR, JSString::offsetOfValue()), scratch1GPR);
    Jump isRope;
    if (argumentCanBeRope)
        isRope = branchIfRopeStringImpl(scratch1GPR);
    load32(Address(scratch1GPR, StringImpl::lengthMemoryOffset()), scratch1GPR);
    if (isRope.isSet()) {
        auto done = jump();
        isRope.link(this);
        load32(Address(argumentGPR, JSRopeString::offsetOfLength()), scratch1GPR);
        done.link(this);
    }

    if (constantMinimumSize)
        slowCases.append(branch32(AboveOrEqual, scratch1GPR, TrustedImm32(static_cast<int32_t>(*constantMinimumSize))));
    else {
        loadPtr(Address(baseGPR, RegExpObject::offsetOfRegExpAndFlags()), scratch2GPR);
        andPtr(TrustedImmPtr(RegExpObject::regExpMask), scratch2GPR);
        slowCases.append(branch32(AboveOrEqual, scratch1GPR, Address(scratch2GPR, RegExp::offsetOfMinimumSize())));
        slowCases.append(branchTest16(NonZero, Address(scratch2GPR, RegExp::offsetOfFlags()), TrustedImm32(RegExp::globalOrStickyFlagsMask)));
    }

    load64(Address(baseGPR, RegExpObject::offsetOfLastIndex()), scratch1GPR);
    slowCases.append(branchIfNotInt32(scratch1GPR));
}

} // namespace JSC::DFG

#endif

WTF_ALLOW_UNSAFE_BUFFER_USAGE_END
