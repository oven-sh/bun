/*
 * Copyright (C) 2015-2020 Apple Inc. All rights reserved.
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
#include "B3LowerMacros.h"

#if ENABLE(B3_JIT)

#include "AllowMacroScratchRegisterUsage.h"
#include "AllowMacroScratchRegisterUsageIf.h"
#include "B3AtomicValue.h"
#include "B3BasicBlockInlines.h"
#include "B3BlockInsertionSet.h"
#include "B3BulkMemoryValue.h"
#include "B3CCallValue.h"
#include "B3CaseCollectionInlines.h"
#include "B3CheckValue.h"
#include "B3ConstDoubleValue.h"
#include "B3ConstFloatValue.h"
#include "B3ConstPtrValue.h"
#include "B3FenceValue.h"
#include "B3InsertionSetInlines.h"
#include "B3MemoryValueInlines.h"
#include "B3PatchpointValue.h"
#include "B3PhaseScope.h"
#include "B3RelocatableValue.h"
#include "B3StackmapGenerationParams.h"
#include "B3SwitchValue.h"
#include "B3UpsilonValue.h"
#include "B3UseCounts.h"
#include "B3ValueInlines.h"
#include "B3WasmArrayGetValue.h"
#include "B3WasmArrayLengthValue.h"
#include "B3WasmArrayNewValue.h"
#include "B3WasmArraySetValue.h"
#include "B3WasmRefTypeCheckValue.h"
#include "B3WasmStructGetValue.h"
#include "B3WasmStructNewValue.h"
#include "B3WasmStructSetValue.h"
#include "CCallHelpers.h"
#include "GPRInfo.h"
#include "JSCJSValueInlines.h"
#include "JSCell.h"
#include "JSObject.h"
#include "JSWebAssemblyArray.h"
#include "JSWebAssemblyArrayInlines.h"
#include "JSWebAssemblyStruct.h"
#include "LinkBuffer.h"
#include "MarkedSpace.h"
#include "WasmExceptionType.h"
#include "WasmFaultSignalHandler.h"
#include "WasmOperations.h"
#include "WasmThunks.h"
#include "WasmTypeDefinition.h"
#include "WebAssemblyFunctionBase.h"
#include "WebAssemblyGCStructure.h"
#include <algorithm>
#include <limits>
#include <numeric>
#include <optional>
#include <span>
#include <wtf/BitVector.h>

WTF_ALLOW_UNSAFE_BUFFER_USAGE_BEGIN

namespace JSC::B3 {

namespace {

constexpr bool isLoweredByLowerMacros(Opcode opcode)
{
    switch (opcode) {
    case Mod:
    case UMod:
    case FMax:
    case FMin:
    case Div:
    case Switch:
    case Depend:
    case AtomicWeakCAS:
    case AtomicStrongCAS:
    case AtomicXchgAdd:
    case AtomicXchgAnd:
    case AtomicXchgOr:
    case AtomicXchgSub:
    case AtomicXchgXor:
    case AtomicXchg:
    case VectorPopcnt:
    case VectorNot:
    case VectorNeg:
    case VectorNotEqual:
    case VectorAbove:
    case VectorBelow:
    case VectorGreaterThanOrEqual:
    case VectorLessThanOrEqual:
    case WasmStructGet:
    case WasmStructSet:
    case WasmStructNew:
    case WasmArrayLength:
    case WasmArrayGet:
    case WasmArraySet:
    case WasmArrayNew:
    case WasmRefCast:
    case WasmRefTest:
        return true;
    case Load8Z:
    case Load16Z:
        return !isX86();
    default:
        return false;
    }
}

class LowerMacros {
public:
    LowerMacros(Procedure& proc)
        : m_proc(proc)
        , m_blockInsertionSet(proc)
        , m_insertionSet(proc)
    {
    }

    bool run()
    {
        RELEASE_ASSERT(!m_proc.hasQuirks());
        bool mayFindWork = m_proc.hasEverAddedAny(isLoweredByLowerMacros);
        if (!mayFindWork && !shouldValidateIR(m_proc)) {
            m_proc.setHasQuirks(true);
            return false;
        }
        for (BasicBlock* block : m_proc) {
            m_block = block;
            processCurrentBlock();
        }
        m_changed |= m_blockInsertionSet.execute();
        RELEASE_ASSERT(mayFindWork || !m_changed);
        if (m_changed) {
            m_proc.resetReachability();
            m_proc.invalidateCFG();
        }
        
        // This indicates that we've 
        m_proc.setHasQuirks(true);
        
        return m_changed;
    }
    
private:
    void processCurrentBlock()
    {
        for (m_index = 0; m_index < m_block->size(); ++m_index) {
            m_value = m_block->at(m_index);
            m_origin = m_value->origin();
            switch (m_value->opcode()) {
            case Mod: {
                if (m_value->isChill()) {
                    if (isARM64()) {
                        BasicBlock* before = m_blockInsertionSet.splitForward(m_block, m_index, &m_insertionSet);
                        BasicBlock* zeroDenCase = m_blockInsertionSet.insertBefore(m_block);
                        BasicBlock* normalModCase = m_blockInsertionSet.insertBefore(m_block);

                        before->replaceLastWithNew<Value>(m_proc, Branch, m_origin, m_value->child(1));
                        before->setSuccessors(
                            FrequentedBlock(normalModCase, FrequencyClass::Normal),
                            FrequentedBlock(zeroDenCase, FrequencyClass::Rare));

                        Value* divResult = normalModCase->appendNew<Value>(m_proc, chill(Div), m_origin, m_value->child(0), m_value->child(1));
                        Value* multipliedBack = normalModCase->appendNew<Value>(m_proc, Mul, m_origin, divResult, m_value->child(1));
                        Value* result = normalModCase->appendNew<Value>(m_proc, Sub, m_origin, m_value->child(0), multipliedBack);
                        UpsilonValue* normalResult = normalModCase->appendNew<UpsilonValue>(m_proc, m_origin, result);
                        normalModCase->setSuccessors(FrequentedBlock(m_block));
                        normalModCase->appendNew<Value>(m_proc, Jump, m_origin);

                        UpsilonValue* zeroResult = zeroDenCase->appendNew<UpsilonValue>(
                            m_proc, m_origin,
                            zeroDenCase->appendIntConstant(m_proc, m_value, 0));
                        zeroDenCase->setSuccessors(FrequentedBlock(m_block));
                        zeroDenCase->appendNew<Value>(m_proc, Jump, m_origin);

                        Value* phi = m_insertionSet.insert<Value>(m_index, Phi, m_value->type(), m_origin);
                        normalResult->setPhi(phi);
                        zeroResult->setPhi(phi);
                        m_value->replaceWithIdentity(phi);
                        before->updatePredecessorsAfter();
                        m_changed = true;
                    } else
                        makeDivisionChill(Mod);
                    break;
                }

                if (m_value->type() == Double) {
                    if (lowerDoubleModByPowerOfTwo())
                        break;

                    if constexpr (!isARM64()) {
                        // Non-ARM64: just call fmod directly.
                        Value* functionAddress = m_insertionSet.insertValue(m_index, addressOf(m_proc, RuntimeFunction::FmodDouble, m_origin));
                        Value* result = m_insertionSet.insert<CCallValue>(m_index, Double, m_origin,
                            Effects::none(),
                            functionAddress,
                            m_value->child(0),
                            m_value->child(1));
                        m_value->replaceWithIdentity(result);
                        m_changed = true;
                        break;
                    }

                    BasicBlock* before = m_blockInsertionSet.splitForward(m_block, m_index, &m_insertionSet);
                    BasicBlock* fastCase = m_blockInsertionSet.insertBefore(m_block);
                    BasicBlock* slowCase = m_blockInsertionSet.insertBefore(m_block);

                    Value* left = m_value->child(0);
                    Value* right = m_value->child(1);

                    // Replace the Jump added by splitForward so we can add our own control flow.
                    before->replaceLastWithNew<Value>(m_proc, Nop, m_origin);

                    Value* zero = before->appendNew<ConstDoubleValue>(m_proc, m_origin, 0.0);

                    // Check integrality and int32 range for inputs. Use
                    // roundTowardZeroInt32Double (frint32z) when available — it checks
                    // both in a single instruction. Otherwise, fall back to
                    // truncateDoubleToInt32 (fcvtzs) + IToD (scvtf) round-trip.
                    auto emitInt32RoundTrip = [&](BasicBlock* block, Value* input) -> Value* {
#if CPU(ARM64)
                        if (m_proc.policy().supportsRoundingFloatToIntegerFloat()) {
                            PatchpointValue* patchpoint = block->appendNew<PatchpointValue>(m_proc, Double, m_origin);
                            patchpoint->append(input, ValueRep::SomeRegister);
                            patchpoint->effects = Effects::none();
                            patchpoint->setGenerator(
                                [](CCallHelpers& jit, const StackmapGenerationParams& params) {
                                    jit.roundTowardZeroInt32Double(params[1].fpr(), params[0].fpr());
                                });
                            return patchpoint;
                        }
#endif
                        PatchpointValue* patchpoint = block->appendNew<PatchpointValue>(m_proc, Int32, m_origin);
                        patchpoint->append(input, ValueRep::SomeRegister);
                        patchpoint->effects = Effects::none();
                        patchpoint->setGenerator(
                            [](CCallHelpers& jit, const StackmapGenerationParams& params) {
                                jit.truncateDoubleToInt32(params[1].fpr(), params[0].gpr());
                            });
                        return block->appendNew<Value>(m_proc, IToD, m_origin, patchpoint);
                    };

                    // Check left is a positive integer in int32 range.
                    Value* leftRoundTrip = emitInt32RoundTrip(before, left);
                    Value* leftIsInt = before->appendNew<Value>(m_proc, Equal, m_origin, left, leftRoundTrip);
                    Value* leftIsPositive = before->appendNew<Value>(m_proc, GreaterThan, m_origin, left, zero);
                    Value* leftOk = before->appendNew<Value>(m_proc, BitAnd, m_origin, leftIsInt, leftIsPositive);

                    // Check right is a positive integer in int32 range.
                    Value* rightRoundTrip = emitInt32RoundTrip(before, right);
                    Value* rightIsInt = before->appendNew<Value>(m_proc, Equal, m_origin, right, rightRoundTrip);
                    Value* rightIsPositive = before->appendNew<Value>(m_proc, GreaterThan, m_origin, right, zero);
                    Value* rightOk = before->appendNew<Value>(m_proc, BitAnd, m_origin, rightIsInt, rightIsPositive);

                    Value* bothOk = before->appendNew<Value>(m_proc, BitAnd, m_origin, leftOk, rightOk);
                    before->setSuccessors(
                        FrequentedBlock(fastCase, FrequencyClass::Normal),
                        FrequentedBlock(slowCase, FrequencyClass::Rare));
                    before->appendNew<Value>(m_proc, Branch, m_origin, bothOk);

                    // Fast case: remainder = left - trunc(left / right) * right
                    Value* divResult = fastCase->appendNew<Value>(m_proc, Div, m_origin, left, right);
                    Value* divTrunc = fastCase->appendNew<Value>(m_proc, FTrunc, m_origin, divResult);
                    Value* mulBack = fastCase->appendNew<Value>(m_proc, Mul, m_origin, divTrunc, right);
                    Value* remainder = fastCase->appendNew<Value>(m_proc, Sub, m_origin, left, mulBack);

                    // Validate: remainder >= 0 && remainder < right
                    Value* remNonNeg = fastCase->appendNew<Value>(m_proc, GreaterEqual, m_origin, remainder, zero);
                    Value* remLessThanRight = fastCase->appendNew<Value>(m_proc, LessThan, m_origin, remainder, right);
                    Value* fastValid = fastCase->appendNew<Value>(m_proc, BitAnd, m_origin, remNonNeg, remLessThanRight);
                    UpsilonValue* fastResult = fastCase->appendNew<UpsilonValue>(m_proc, m_origin, remainder);
                    fastCase->setSuccessors(
                        FrequentedBlock(m_block, FrequencyClass::Normal),
                        FrequentedBlock(slowCase, FrequencyClass::Rare));
                    fastCase->appendNew<Value>(m_proc, Branch, m_origin, fastValid);

                    // Slow case: call fmod
                    Value* functionAddress = addressOf(m_proc, RuntimeFunction::FmodDouble, m_origin);
                    slowCase->append(functionAddress);
                    Value* slowResult = slowCase->appendNew<CCallValue>(m_proc, Double, m_origin,
                        Effects::none(),
                        functionAddress,
                        left,
                        right);
                    UpsilonValue* slowUpsilon = slowCase->appendNew<UpsilonValue>(m_proc, m_origin, slowResult);
                    slowCase->setSuccessors(FrequentedBlock(m_block));
                    slowCase->appendNew<Value>(m_proc, Jump, m_origin);

                    // Continuation: phi merging fast and slow results
                    Value* phi = m_insertionSet.insert<Value>(m_index, Phi, Double, m_origin);
                    fastResult->setPhi(phi);
                    slowUpsilon->setPhi(phi);
                    m_value->replaceWithIdentity(phi);
                    before->updatePredecessorsAfter();
                    m_changed = true;
                    break;
                }

                if (m_value->type() == Float) {
                    Value* numeratorAsDouble = m_insertionSet.insert<Value>(m_index, FloatToDouble, m_origin, m_value->child(0));
                    Value* denominatorAsDouble = m_insertionSet.insert<Value>(m_index, FloatToDouble, m_origin, m_value->child(1));
                    Value* functionAddress = m_insertionSet.insertValue(m_index, addressOf(m_proc, RuntimeFunction::FmodDouble, m_origin));
                    Value* doubleMod = m_insertionSet.insert<CCallValue>(m_index, Double, m_origin,
                        Effects::none(),
                        functionAddress,
                        numeratorAsDouble,
                        denominatorAsDouble);
                    Value* result = m_insertionSet.insert<Value>(m_index, DoubleToFloat, m_origin, doubleMod);
                    m_value->replaceWithIdentity(result);
                    m_changed = true;
                    break;
                }

                if (isARM64()) {
                    Value* divResult = m_insertionSet.insert<Value>(m_index, chill(Div), m_origin, m_value->child(0), m_value->child(1));
                    Value* multipliedBack = m_insertionSet.insert<Value>(m_index, Mul, m_origin, divResult, m_value->child(1));
                    Value* result = m_insertionSet.insert<Value>(m_index, Sub, m_origin, m_value->child(0), multipliedBack);
                    m_value->replaceWithIdentity(result);
                    m_changed = true;
                    break;
                }
                break;
            }

            case UMod: {
                if (isARM64()) {
                    Value* divResult = m_insertionSet.insert<Value>(m_index, UDiv, m_origin, m_value->child(0), m_value->child(1));
                    Value* multipliedBack = m_insertionSet.insert<Value>(m_index, Mul, m_origin, divResult, m_value->child(1));
                    Value* result = m_insertionSet.insert<Value>(m_index, Sub, m_origin, m_value->child(0), multipliedBack);
                    m_value->replaceWithIdentity(result);
                    m_changed = true;
                }
                break;
            }

            case FMax:
            case FMin: {
                if (isX86()) {
                    bool isMax = m_value->opcode() == FMax;

                    Value* a = m_value->child(0);
                    Value* b = m_value->child(1);

                    if (m_proc.policy().selection.extendsInstructionSelection) {
                        lowerMinOrMaxWithSelects(isMax, a, b);
                        break;
                    }

                    Value* isEqualValue = m_insertionSet.insert<Value>(
                        m_index, Equal, m_origin, a, b);

                    BasicBlock* before = m_blockInsertionSet.splitForward(m_block, m_index, &m_insertionSet);

                    BasicBlock* isEqual = m_blockInsertionSet.insertBefore(m_block);
                    BasicBlock* notEqual = m_blockInsertionSet.insertBefore(m_block);
                    BasicBlock* isLessThan = m_blockInsertionSet.insertBefore(m_block);
                    BasicBlock* notLessThan = m_blockInsertionSet.insertBefore(m_block);
                    BasicBlock* isGreaterThan = m_blockInsertionSet.insertBefore(m_block);
                    BasicBlock* isNaN = m_blockInsertionSet.insertBefore(m_block);

                    before->replaceLastWithNew<Value>(m_proc, Branch, m_origin, isEqualValue);
                    before->setSuccessors(FrequentedBlock(isEqual), FrequentedBlock(notEqual));

                    Value* lessThanValue = notEqual->appendNew<Value>(m_proc, LessThan, m_origin, a, b);
                    notEqual->setSuccessors(FrequentedBlock(isLessThan), FrequentedBlock(notLessThan));
                    notEqual->appendNew<Value>(m_proc, Branch, m_origin, lessThanValue);

                    Value* greaterThanValue = notLessThan->appendNew<Value>(m_proc, GreaterThan, m_origin, a, b);
                    notLessThan->setSuccessors(FrequentedBlock(isGreaterThan), FrequentedBlock(isNaN));
                    notLessThan->appendNew<Value>(m_proc, Branch, m_origin, greaterThanValue);

                    UpsilonValue* isLessThanResult = isLessThan->appendNew<UpsilonValue>(
                        m_proc, m_origin, isMax ? b : a);
                    isLessThan->setSuccessors(FrequentedBlock(m_block));
                    isLessThan->appendNew<Value>(m_proc, Jump, m_origin);

                    UpsilonValue* isGreaterThanResult = isGreaterThan->appendNew<UpsilonValue>(
                        m_proc, m_origin, isMax ? a : b);
                    isGreaterThan->setSuccessors(FrequentedBlock(m_block));
                    isGreaterThan->appendNew<Value>(m_proc, Jump, m_origin);

                    UpsilonValue* isEqualResult = isEqual->appendNew<UpsilonValue>(
                        m_proc, m_origin, isEqual->appendNew<Value>(m_proc, isMax ? BitAnd : BitOr, m_origin, a, b));
                    isEqual->setSuccessors(FrequentedBlock(m_block));
                    isEqual->appendNew<Value>(m_proc, Jump, m_origin);

                    UpsilonValue* isNaNResult = isNaN->appendNew<UpsilonValue>(
                        m_proc, m_origin, isNaN->appendNew<Value>(m_proc, Add, m_origin, a, b));
                    isNaN->setSuccessors(FrequentedBlock(m_block));
                    isNaN->appendNew<Value>(m_proc, Jump, m_origin);

                    Value* phi = m_insertionSet.insert<Value>(
                        m_index, Phi, m_value->type(), m_origin);
                    isLessThanResult->setPhi(phi);
                    isGreaterThanResult->setPhi(phi);
                    isEqualResult->setPhi(phi);
                    isNaNResult->setPhi(phi);

                    m_value->replaceWithIdentity(phi);
                    before->updatePredecessorsAfter();
                    m_changed = true;
                }
                break;
            }

            case Div: {
                if (m_value->isChill())
                    makeDivisionChill(Div);
                break;
            }

            case Switch: {
                SwitchValue* switchValue = m_value->as<SwitchValue>();
                Vector<SwitchCase> cases;
                for (SwitchCase switchCase : switchValue->cases(m_block))
                    cases.append(switchCase);
                std::ranges::sort(cases, { }, &SwitchCase::caseValue);
                FrequentedBlock fallThrough = m_block->fallThrough();
                m_block->values().removeLast();
                recursivelyBuildSwitch(cases, fallThrough, 0, false, cases.size(), m_block);
                m_proc.deleteValue(switchValue);
                m_block->updatePredecessorsAfter();
                m_changed = true;
                break;
            }
                
            case Depend: {
                if (isX86()) {
                    // Create a load-load fence. This codegens to nothing on X86. We use it to tell the
                    // compiler not to block load motion.
                    FenceValue* fence = m_insertionSet.insert<FenceValue>(m_index, m_origin);
                    fence->read = HeapRange();
                    fence->write = HeapRange::top();
                    
                    // Kill the Depend, which should unlock a bunch of code simplification.
                    m_value->replaceWithBottom(m_insertionSet, m_index);
                    
                    m_changed = true;
                }
                break;
            }

            case AtomicWeakCAS:
            case AtomicStrongCAS: {
                AtomicValue* atomic = m_value->as<AtomicValue>();
                Width width = atomic->accessWidth();
                
                if (isCanonicalWidth(width))
                    break;
                
                Value* expectedValue = atomic->child(0);
                
                if (!isX86()) {
                    // On ARM, the load part of the CAS does a load with zero extension. Therefore, we need
                    // to zero-extend the input.
                    Value* maskedExpectedValue = m_insertionSet.insert<Value>(
                        m_index, BitAnd, m_origin, expectedValue,
                        m_insertionSet.insertIntConstant(m_index, expectedValue, mask(width)));
                    
                    atomic->child(0) = maskedExpectedValue;
                    m_changed = true;
                }
                
                if (atomic->opcode() == AtomicStrongCAS) {
                    Value* newValue = m_insertionSet.insert<Value>(
                        m_index, signExtendOpcode(width), m_origin,
                        m_insertionSet.insertClone(m_index, atomic));
                    
                    atomic->replaceWithIdentity(newValue);
                    m_changed = true;
                }

                break;
            }
                
            case AtomicXchgAdd:
            case AtomicXchgAnd:
            case AtomicXchgOr:
            case AtomicXchgSub:
            case AtomicXchgXor:
            case AtomicXchg: {
                // On X86, these may actually return garbage in the high bits. On ARM64, these sorta
                // zero-extend their high bits, except that the high bits might get polluted by high
                // bits in the operand. So, either way, we need to throw a sign-extend on these
                // things.
                
                if (isX86()) {
                    if (m_value->opcode() == AtomicXchgSub && useCounts().numUses(m_value)) {
                        // On x86, xchgadd is better than xchgsub if it has any users.
                        m_value->setOpcodeUnsafely(AtomicXchgAdd);
                        m_proc.didAddOpcode(AtomicXchgAdd);
                        m_value->child(0) = m_insertionSet.insert<Value>(
                            m_index, Neg, m_origin, m_value->child(0));
                    }
                    
                    bool exempt = false;
                    switch (m_value->opcode()) {
                    case AtomicXchgAnd:
                    case AtomicXchgOr:
                    case AtomicXchgSub:
                    case AtomicXchgXor:
                        exempt = true;
                        break;
                    default:
                        break;
                    }
                    if (exempt)
                        break;
                }

                if (m_proc.policy().supportsAtomicMemoryOperations()) {
                    if (m_value->opcode() == AtomicXchgSub) {
                        m_value->setOpcodeUnsafely(AtomicXchgAdd);
                        m_proc.didAddOpcode(AtomicXchgAdd);
                        m_value->child(0) = m_insertionSet.insert<Value>(
                            m_index, Neg, m_origin, m_value->child(0));
                    }
                }
                
                AtomicValue* atomic = m_value->as<AtomicValue>();
                Width width = atomic->accessWidth();
                
                if (isCanonicalWidth(width))
                    break;
                
                Value* newValue = m_insertionSet.insert<Value>(
                    m_index, signExtendOpcode(width), m_origin,
                    m_insertionSet.insertClone(m_index, atomic));
                
                atomic->replaceWithIdentity(newValue);
                m_changed = true;
                break;
            }
                
            case Load8Z:
            case Load16Z: {
                if (isX86())
                    break;
                
                MemoryValue* memory = m_value->as<MemoryValue>();
                if (!memory->hasFence())
                    break;
                
                // Sub-width load-acq on ARM64 always sign extends.
                Value* newLoad = m_insertionSet.insertClone(m_index, memory);
                newLoad->setOpcodeUnsafely(memory->opcode() == Load8Z ? Load8S : Load16S);
                m_proc.didAddOpcode(newLoad->opcode());
                
                Value* newValue = m_insertionSet.insert<Value>(
                    m_index, BitAnd, m_origin, newLoad,
                    m_insertionSet.insertIntConstant(
                        m_index, m_origin, Int32, mask(memory->accessWidth())));

                m_value->replaceWithIdentity(newValue);
                m_changed = true;
                break;
            }

            case VectorPopcnt: {
                if (!isX86())
                    break;
                ASSERT(m_value->as<SIMDValue>()->simdLane() == SIMDLane::i8x16);

                // x86_64 does not natively support vector lanewise popcount, so we emulate it using multiple
                // masks.

                v128_t bottomNibbleConst;
                v128_t popcntConst;
                bottomNibbleConst.u64x2[0] = 0x0f0f0f0f0f0f0f0f;
                bottomNibbleConst.u64x2[1] = 0x0f0f0f0f0f0f0f0f;
                popcntConst.u64x2[0] = 0x0302020102010100;
                popcntConst.u64x2[1] = 0x0403030203020201;
                Value* bottomNibbleMask = m_insertionSet.insert<Const128Value>(m_index, m_origin, bottomNibbleConst);
                Value* popcntMask = m_insertionSet.insert<Const128Value>(m_index, m_origin, popcntConst);

                Value* four = m_insertionSet.insert<Const32Value>(m_index, m_origin, 4);
                Value* v = m_value->child(0);
                Value* upper = m_insertionSet.insert<SIMDValue>(m_index, m_origin, VectorAndnot, B3::V128, SIMDLane::v128, SIMDSignMode::None, v, bottomNibbleMask);
                Value* lower = m_insertionSet.insert<SIMDValue>(m_index, m_origin, VectorAnd, B3::V128, SIMDLane::v128, SIMDSignMode::None, v, bottomNibbleMask);
                upper = m_insertionSet.insert<SIMDValue>(m_index, m_origin, VectorShr, B3::V128, SIMDLane::i16x8, SIMDSignMode::Unsigned, upper, four);
                lower = m_insertionSet.insert<SIMDValue>(m_index, m_origin, VectorSwizzle, B3::V128, SIMDLane::i8x16, SIMDSignMode::None, popcntMask, lower);
                upper = m_insertionSet.insert<SIMDValue>(m_index, m_origin, VectorSwizzle, B3::V128, SIMDLane::i8x16, SIMDSignMode::None, popcntMask, upper);
                Value* result = m_insertionSet.insert<SIMDValue>(m_index, m_origin, VectorAdd, B3::V128, SIMDLane::i8x16, SIMDSignMode::None, upper, lower);
                m_value->replaceWithIdentity(result);
                m_changed = true;
                break;
            }

            case VectorNot: {
                if (!isX86())
                    break;
                // x86_64 has no vector bitwise NOT instruction, so we expand vxv.not v into vxv.xor -1, v
                // here to give B3/Air a chance to optimize out repeated usage of the mask.
                v128_t mask;
                mask.u64x2[0] = 0xffffffffffffffff;
                mask.u64x2[1] = 0xffffffffffffffff;
                Value* ones = m_insertionSet.insert<Const128Value>(m_index, m_origin, mask);
                Value* result = m_insertionSet.insert<SIMDValue>(m_index, m_origin, VectorXor, B3::V128, SIMDLane::v128, SIMDSignMode::None, ones, m_value->child(0));
                m_value->replaceWithIdentity(result);
                m_changed = true;
                break;
            }

            case VectorNeg: {
                if (!isX86())
                    break;
                // x86_64 has no vector negate instruction. For integer vectors, we can replicate negation by
                // subtracting from zero. For floating-point vectors, we need to toggle the sign using packed
                // XOR.
                SIMDValue* value = m_value->as<SIMDValue>();
                switch (value->simdLane()) {
                case SIMDLane::i8x16:
                case SIMDLane::i16x8:
                case SIMDLane::i32x4:
                case SIMDLane::i64x2: {
                    Value* zero = m_insertionSet.insert<Const128Value>(m_index, m_origin, v128_t());
                    Value* result = m_insertionSet.insert<SIMDValue>(m_index, m_origin, VectorSub, B3::V128, value->simdInfo(), zero, m_value->child(0));
                    m_value->replaceWithIdentity(result);
                    m_changed = true;
                    break;
                }
                case SIMDLane::f32x4: {
                    Value* topBit = m_insertionSet.insert<Const32Value>(m_index, m_origin, 0x80000000u);
                    Value* floatMask = m_insertionSet.insert<Value>(m_index, BitwiseCast, m_origin, topBit);
                    Value* vectorMask = m_insertionSet.insert<SIMDValue>(m_index, m_origin, VectorSplat, B3::V128, SIMDLane::f32x4, SIMDSignMode::None, floatMask);
                    Value* result = m_insertionSet.insert<SIMDValue>(m_index, m_origin, VectorXor, B3::V128, SIMDLane::v128, SIMDSignMode::None, m_value->child(0), vectorMask);
                    m_value->replaceWithIdentity(result);
                    m_changed = true;
                    break;
                }
                case SIMDLane::f64x2: {
                    Value* topBit = m_insertionSet.insert<Const64Value>(m_index, m_origin, 0x8000000000000000ull);
                    Value* doubleMask = m_insertionSet.insert<Value>(m_index, BitwiseCast, m_origin, topBit);
                    Value* vectorMask = m_insertionSet.insert<SIMDValue>(m_index, m_origin, VectorSplat, B3::V128, SIMDLane::f64x2, SIMDSignMode::None, doubleMask);
                    Value* result = m_insertionSet.insert<SIMDValue>(m_index, m_origin, VectorXor, B3::V128, SIMDLane::v128, SIMDSignMode::None, m_value->child(0), vectorMask);
                    m_value->replaceWithIdentity(result);
                    m_changed = true;
                    break;
                }
                default:
                    RELEASE_ASSERT_NOT_REACHED();
                }
                break;
            }

            case VectorNotEqual:
                if (isX86())
                    invertedComparisonByXor(VectorEqual, m_value->child(0), m_value->child(1));
                break;
            case VectorAbove:
                if (isX86())
                    invertedComparisonByXor(VectorBelowOrEqual, m_value->child(0), m_value->child(1));
                break;
            case VectorBelow:
                if (isX86())
                    invertedComparisonByXor(VectorAboveOrEqual, m_value->child(0), m_value->child(1));
                break;
            case VectorGreaterThanOrEqual:
                if (isX86() && m_value->as<SIMDValue>()->simdLane() == SIMDLane::i64x2) {
                    // Note: rhs and lhs are reversed here, we are semantically negating LessThan. GreaterThan is
                    // just better supported on AVX.
                    invertedComparisonByXor(VectorGreaterThan, m_value->child(1), m_value->child(0));
                }
                break;
            case VectorLessThanOrEqual:
                if (isX86() && m_value->as<SIMDValue>()->simdLane() == SIMDLane::i64x2)
                    invertedComparisonByXor(VectorGreaterThan, m_value->child(0), m_value->child(1));
                break;

#if ENABLE(WEBASSEMBLY)
            case WasmStructGet: {
                WasmStructGetValue* structGet = m_value->as<WasmStructGetValue>();
                Value* structPtr = structGet->child(0);
                Ref structType = structGet->rtt();
                Wasm::StructFieldCount fieldIndex = structGet->fieldIndex();
                auto fieldType = structType->field(fieldIndex).type;
                bool canTrap = structGet->kind().traps();
                HeapRange range = structGet->range();
                Mutability mutability = structGet->mutability();

                int32_t fieldOffset = JSWebAssemblyStruct::offsetOfData() + structType->offsetOfFieldInPayload(fieldIndex);

                auto wrapTrapping = [&](auto input) -> B3::Kind {
                    if (canTrap)
                        return trapping(input);
                    return input;
                };

                Value* result;
                if (fieldType.is<Wasm::PackedType>()) {
                    switch (fieldType.as<Wasm::PackedType>()) {
                    case Wasm::PackedType::I8:
                        result = m_insertionSet.insert<MemoryValue>(m_index, wrapTrapping(Load8Z), Int32, m_origin, structPtr, fieldOffset, range);
                        break;
                    case Wasm::PackedType::I16:
                        result = m_insertionSet.insert<MemoryValue>(m_index, wrapTrapping(Load16Z), Int32, m_origin, structPtr, fieldOffset, range);
                        break;
                    }
                } else {
                    ASSERT(fieldType.is<Wasm::Type>());
                    auto unpacked = fieldType.unpacked();
                    Type b3Type;
                    switch (unpacked.kind()) {
                    case Wasm::TypeKind::I32:
                        b3Type = Int32;
                        break;
                    case Wasm::TypeKind::I64:
                        b3Type = Int64;
                        break;
                    case Wasm::TypeKind::F32:
                        b3Type = Float;
                        break;
                    case Wasm::TypeKind::F64:
                        b3Type = Double;
                        break;
                    case Wasm::TypeKind::V128:
                        b3Type = V128;
                        break;
                    default:
                        // Reference types are stored as Int64 (pointer-sized)
                        b3Type = Int64;
                        break;
                    }
                    result = m_insertionSet.insert<MemoryValue>(m_index, wrapTrapping(Load), b3Type, m_origin, structPtr, fieldOffset, range);
                }

                result->as<MemoryValue>()->setReadsMutability(mutability);
                m_value->replaceWithIdentity(result);
                m_changed = true;
                break;
            }

            case WasmStructSet: {
                WasmStructSetValue* structSet = m_value->as<WasmStructSetValue>();
                Value* structPtr = structSet->child(0);
                Value* value = structSet->child(1);
                Ref structType = structSet->rtt();
                Wasm::StructFieldCount fieldIndex = structSet->fieldIndex();
                auto fieldType = structType->field(fieldIndex).type;
                bool canTrap = structSet->kind().traps();
                HeapRange range = structSet->range();

                int32_t fieldOffset = JSWebAssemblyStruct::offsetOfData() + structType->offsetOfFieldInPayload(fieldIndex);

                auto wrapTrapping = [&](auto input) -> B3::Kind {
                    if (canTrap)
                        return trapping(input);
                    return input;
                };

                if (fieldType.is<Wasm::PackedType>()) {
                    switch (fieldType.as<Wasm::PackedType>()) {
                    case Wasm::PackedType::I8:
                        m_insertionSet.insert<MemoryValue>(m_index, wrapTrapping(Store8), m_origin, value, structPtr, fieldOffset, range);
                        break;
                    case Wasm::PackedType::I16:
                        m_insertionSet.insert<MemoryValue>(m_index, wrapTrapping(Store16), m_origin, value, structPtr, fieldOffset, range);
                        break;
                    }
                } else
                    m_insertionSet.insert<MemoryValue>(m_index, wrapTrapping(Store), m_origin, value, structPtr, fieldOffset, range);

                m_value->replaceWithNop();
                m_changed = true;
                break;
            }

            case WasmStructNew: {
                WasmStructNewValue* structNew = m_value->as<WasmStructNewValue>();
                Value* instance = structNew->instance();
                Value* structureID = structNew->structureID();
                Ref rtt = structNew->rtt();
                uint32_t typeIndex = structNew->typeIndex();
                int32_t allocatorsBaseOffset = structNew->allocatorsBaseOffset();

                size_t sizeInBytes = JSWebAssemblyStruct::allocationSize(rtt->instancePayloadSize());

                static_assert(!(MarkedSpace::sizeStep & (MarkedSpace::sizeStep - 1)), "MarkedSpace::sizeStep must be a power of two.");
                size_t sizeClassIndex = MarkedSpace::sizeClassToIndex(sizeInBytes);

                BasicBlock* before = m_blockInsertionSet.splitForward(m_block, m_index, &m_insertionSet);
                BasicBlock* slowPath = m_blockInsertionSet.insertBefore(m_block);

                UpsilonValue* fastUpsilon = nullptr;
                if (sizeInBytes <= MarkedSpace::largeCutoff) {
                    BasicBlock* fastPathContinuation = m_blockInsertionSet.insertBefore(m_block);

                    // Replace the Jump added by splitForward with Nop so we can add our own control flow
                    before->replaceLastWithNew<Value>(m_proc, Nop, m_origin);

                    // The Instance constructor initializes all the allocators on creation, thus it is never nullptr.
                    int32_t allocatorOffset = allocatorsBaseOffset + static_cast<int32_t>(sizeClassIndex * sizeof(Allocator));
                    Value* allocator = before->appendNew<MemoryValue>(m_proc, Load, pointerType(), m_origin, instance, allocatorOffset);

                    Value* cell = emitWasmGCAllocationPatchpoint(before, allocator, fastPathContinuation, slowPath, MarkedSpace::s_sizeClassForSizeStep[sizeClassIndex]);
                    emitWasmGCCellInit(fastPathContinuation, cell, structureID, JSWebAssemblyStruct::typeInfoBlob().blob());

                    fastUpsilon = fastPathContinuation->appendNew<UpsilonValue>(m_proc, m_origin, cell);
                    fastPathContinuation->setSuccessors(FrequentedBlock(m_block));
                    fastPathContinuation->appendNew<Value>(m_proc, Jump, m_origin);
                } else {
                    // Just redirect the Jump added by splitForward to slowPath
                    before->setSuccessors(slowPath);
                }

                UpsilonValue* slowUpsilon = emitWasmGCSlowPath(slowPath, m_block, instance, typeIndex,
                    tagCFunction<OperationPtrTag>(Wasm::operationWasmStructNewEmpty), Wasm::ExceptionType::BadStructNew);

                Value* phi = m_insertionSet.insert<Value>(m_index, Phi, pointerType(), m_origin);
                if (fastUpsilon)
                    fastUpsilon->setPhi(phi);
                slowUpsilon->setPhi(phi);

                m_value->replaceWithIdentity(phi);
                before->updatePredecessorsAfter();
                m_changed = true;
                break;
            }

            case WasmArrayLength: {
                Value* arrayPtr = m_value->child(0);
                bool canTrap = m_value->kind().traps();

                B3::Kind loadKind = canTrap ? trapping(Load) : B3::Kind(Load);
                auto* result = m_insertionSet.insert<MemoryValue>(m_index, loadKind, Int32, m_origin, arrayPtr, safeCast<int32_t>(JSWebAssemblyArray::offsetOfSize()));
                result->setReadsMutability(Mutability::Immutable);
                m_value->replaceWithIdentity(result);
                m_changed = true;
                break;
            }

            case WasmArrayGet: {
                WasmArrayGetValue* arrayGet = m_value->as<WasmArrayGetValue>();
                Value* arrayPtr = arrayGet->child(0);
                Value* indexValue = arrayGet->child(1);
                Ref arrayType = arrayGet->rtt();
                auto elementType = arrayType->elementType().type;
                HeapRange range = arrayGet->range();
                Mutability mutability = arrayGet->mutability();

                Value* indexedAddress = wasmArrayIndexedAddress(arrayPtr, elementType, indexValue);

                Value* result;
                if (elementType.is<Wasm::PackedType>()) {
                    switch (elementType.as<Wasm::PackedType>()) {
                    case Wasm::PackedType::I8:
                        result = m_insertionSet.insert<MemoryValue>(m_index, Load8Z, Int32, m_origin, indexedAddress, 0, range);
                        break;
                    case Wasm::PackedType::I16:
                        result = m_insertionSet.insert<MemoryValue>(m_index, Load16Z, Int32, m_origin, indexedAddress, 0, range);
                        break;
                    default:
                        RELEASE_ASSERT_NOT_REACHED();
                        result = nullptr;
                        break;
                    }
                } else {
                    ASSERT(elementType.is<Wasm::Type>());
                    auto unpacked = elementType.unpacked();
                    Type b3Type;
                    switch (unpacked.kind()) {
                    case Wasm::TypeKind::I32:
                        b3Type = Int32;
                        break;
                    case Wasm::TypeKind::I64:
                        b3Type = Int64;
                        break;
                    case Wasm::TypeKind::F32:
                        b3Type = Float;
                        break;
                    case Wasm::TypeKind::F64:
                        b3Type = Double;
                        break;
                    case Wasm::TypeKind::V128:
                        b3Type = V128;
                        break;
                    default:
                        // Reference types stored as Int64 (pointer-sized)
                        b3Type = Int64;
                        break;
                    }
                    result = m_insertionSet.insert<MemoryValue>(m_index, Load, b3Type, m_origin, indexedAddress, 0, range);
                }

                result->as<MemoryValue>()->setReadsMutability(mutability);
                m_value->replaceWithIdentity(result);
                m_changed = true;
                break;
            }

            case WasmArraySet: {
                WasmArraySetValue* arraySet = m_value->as<WasmArraySetValue>();
                Value* arrayPtr = arraySet->child(0);
                Value* indexValue = arraySet->child(1);
                Value* value = arraySet->child(2);
                Ref arrayType = arraySet->rtt();
                auto elementType = arrayType->elementType().type;
                HeapRange range = arraySet->range();

                Value* indexedAddress = wasmArrayIndexedAddress(arrayPtr, elementType, indexValue);

                if (elementType.is<Wasm::PackedType>()) {
                    switch (elementType.as<Wasm::PackedType>()) {
                    case Wasm::PackedType::I8:
                        m_insertionSet.insert<MemoryValue>(m_index, Store8, m_origin, value, indexedAddress, 0, range);
                        break;
                    case Wasm::PackedType::I16:
                        m_insertionSet.insert<MemoryValue>(m_index, Store16, m_origin, value, indexedAddress, 0, range);
                        break;
                    default:
                        RELEASE_ASSERT_NOT_REACHED();
                        break;
                    }
                } else
                    m_insertionSet.insert<MemoryValue>(m_index, Store, m_origin, value, indexedAddress, 0, range);

                m_value->replaceWithNop();
                m_changed = true;
                break;
            }

            case WasmArrayNew: {
                WasmArrayNewValue* arrayNew = m_value->as<WasmArrayNewValue>();
                Value* instance = arrayNew->instance();
                Value* structureID = arrayNew->structureID();
                Value* size = arrayNew->size();
                Ref rtt = arrayNew->rtt();
                uint32_t typeIndex = arrayNew->typeIndex();
                int32_t allocatorsBaseOffset = arrayNew->allocatorsBaseOffset();

                size_t elementSize = rtt->elementType().type.elementSize();
                ASSERT(hasOneBitSet(elementSize));

                static_assert(!(MarkedSpace::sizeStep & (MarkedSpace::sizeStep - 1)), "MarkedSpace::sizeStep must be a power of two.");
                unsigned stepShift = getLSBSet(MarkedSpace::sizeStep);
                size_t largeCutoffClass = MarkedSpace::largeCutoff >> stepShift;

                // When the element count is known, so is the size class, so we can skip computing it
                // at runtime and hand the allocator a constant cell size. A constant size needing a
                // precise allocation has no fast path at all and always goes to the slow path.
                bool isConstantSize = size->hasInt32();
                std::optional<unsigned> constantSizeInBytes;
                if (isConstantSize)
                    constantSizeInBytes = JSWebAssemblyArray::allocationSizeInBytes(rtt->elementType(), static_cast<unsigned>(size->asInt32()));
                bool hasFastPath = !isConstantSize || (constantSizeInBytes && constantSizeInBytes.value() <= MarkedSpace::largeCutoff);

                BasicBlock* before = m_blockInsertionSet.splitForward(m_block, m_index, &m_insertionSet);
                BasicBlock* slowPath = m_blockInsertionSet.insertBefore(m_block);
                BasicBlock* fastAlloc = hasFastPath ? m_blockInsertionSet.insertBefore(m_block) : nullptr;
                BasicBlock* fastInit = hasFastPath ? m_blockInsertionSet.insertBefore(m_block) : nullptr;
                BasicBlock* mergeBlock = m_blockInsertionSet.insertBefore(m_block);

                before->replaceLastWithNew<Value>(m_proc, Nop, m_origin);

                Value* sizeClassIndex = nullptr;
                if (isConstantSize) {
                    if (hasFastPath)
                        sizeClassIndex = before->appendNew<ConstPtrValue>(m_proc, m_origin, MarkedSpace::sizeClassToIndex(constantSizeInBytes.value()));
                    before->setSuccessors(hasFastPath ? fastAlloc : slowPath);
                    before->appendNew<Value>(m_proc, Jump, m_origin);
                } else {
                    auto* extSize = before->appendNew<Value>(m_proc, ZExt32, Int64, m_origin, size);
                    auto* shifted = before->appendNew<Value>(m_proc, Shl, pointerType(), m_origin, extSize, before->appendNew<Const32Value>(m_proc, m_origin, getLSBSet(elementSize)));
                    auto* sizeInBytes = before->appendNew<Value>(m_proc, Add, pointerType(), m_origin, shifted, before->appendNew<ConstPtrValue>(m_proc, m_origin, JSWebAssemblyArray::allocationMetadataSize(elementSize)));

                    auto* rounded = before->appendNew<Value>(m_proc, Add, pointerType(), m_origin, sizeInBytes, before->appendNew<ConstPtrValue>(m_proc, m_origin, MarkedSpace::sizeStep - 1));
                    sizeClassIndex = before->appendNew<Value>(m_proc, ZShr, pointerType(), m_origin, rounded, before->appendNew<Const32Value>(m_proc, m_origin, stepShift));

                    auto* isLarge = before->appendNew<Value>(m_proc, Above, m_origin, sizeClassIndex, before->appendNew<ConstPtrValue>(m_proc, m_origin, largeCutoffClass));
                    before->setSuccessors({ slowPath, FrequencyClass::Rare }, { fastAlloc, FrequencyClass::Normal });
                    before->appendNew<Value>(m_proc, B3::Branch, m_origin, isLarge);
                }

                UpsilonValue* fastUpsilon = nullptr;
                if (hasFastPath) {
                    auto* sizeClassOffset = fastAlloc->appendNew<Value>(m_proc, Mul, pointerType(), m_origin, sizeClassIndex, fastAlloc->appendNew<ConstPtrValue>(m_proc, m_origin, sizeof(Allocator)));
                    auto* allocatorBaseAddr = fastAlloc->appendNew<Value>(m_proc, Add, pointerType(), m_origin, instance, fastAlloc->appendNew<ConstPtrValue>(m_proc, m_origin, allocatorsBaseOffset));
                    auto* allocatorAddr = fastAlloc->appendNew<Value>(m_proc, Add, pointerType(), m_origin, allocatorBaseAddr, sizeClassOffset);
                    auto* allocator = fastAlloc->appendNew<MemoryValue>(m_proc, Load, pointerType(), m_origin, allocatorAddr, 0);
                    allocator->setControlDependent(false);

                    std::optional<unsigned> constantCellSize;
                    if (isConstantSize)
                        constantCellSize = MarkedSpace::s_sizeClassForSizeStep[MarkedSpace::sizeClassToIndex(constantSizeInBytes.value())];
                    auto* cell = emitWasmGCAllocationPatchpoint(fastAlloc, allocator, fastInit, slowPath, constantCellSize);

                    emitWasmGCCellInit(fastInit, cell, structureID, JSWebAssemblyArray::typeInfoBlob().blob());

                    fastUpsilon = fastInit->appendNew<UpsilonValue>(m_proc, m_origin, cell);
                    fastInit->setSuccessors(mergeBlock);
                    fastInit->appendNew<Value>(m_proc, Jump, m_origin);
                }

                auto* slowUpsilon = emitWasmGCSlowPath(slowPath, mergeBlock, instance, typeIndex,
                    tagCFunction<OperationPtrTag>(Wasm::operationWasmArrayNewEmpty), Wasm::ExceptionType::BadArrayNew, size);

                auto* phi = mergeBlock->appendNew<Value>(m_proc, Phi, pointerType(), m_origin);
                if (fastUpsilon)
                    fastUpsilon->setPhi(phi);
                slowUpsilon->setPhi(phi);
                mergeBlock->appendNew<MemoryValue>(m_proc, Store, m_origin, size, phi, static_cast<int32_t>(JSWebAssemblyArray::offsetOfSize()));

                if (arrayNew->hasInitValue()) {
                    Wasm::StorageType storageType = rtt->elementType().type;

                    // wasmArrayPayload() inserts into m_block, which runs after mergeBlock, so compute
                    // the payload address here instead.
                    Value* payloadBase;
                    if (JSWebAssemblyArray::needsV128AlignmentMask(storageType)) {
                        payloadBase = mergeBlock->appendNew<Value>(m_proc, BitAnd, pointerType(), m_origin,
                            mergeBlock->appendNew<Value>(m_proc, Add, pointerType(), m_origin,
                                phi, mergeBlock->appendNew<ConstPtrValue>(m_proc, m_origin, JSWebAssemblyArray::offsetOfData() + 15)),
                            mergeBlock->appendNew<ConstPtrValue>(m_proc, m_origin, static_cast<intptr_t>(-16)));
                    } else {
                        payloadBase = mergeBlock->appendNew<Value>(m_proc, Add, pointerType(), m_origin,
                            phi, mergeBlock->appendNew<ConstPtrValue>(m_proc, m_origin, JSWebAssemblyArray::alignedOffsetOfData(elementSize)));
                    }

                    Value* pattern = arrayNew->initValue();
                    if (pattern->type().isFloat())
                        pattern = mergeBlock->appendNew<Value>(m_proc, BitwiseCast, m_origin, pattern);

                    Value* count;
                    if (isConstantSize)
                        count = mergeBlock->appendNew<ConstPtrValue>(m_proc, m_origin, static_cast<uint32_t>(size->asInt32()));
                    else
                        count = mergeBlock->appendNew<Value>(m_proc, ZExt32, Int64, m_origin, size);
                    bool isRef = Wasm::isRefType(storageType.unpacked());
                    mergeBlock->appendNew<BulkMemoryValue>(m_proc, memoryFillOpcode(widthForBytes(elementSize)), m_origin, payloadBase, pattern, count, isRef);
                }
                mergeBlock->setSuccessors(m_block);
                mergeBlock->appendNew<Value>(m_proc, Jump, m_origin);

                m_value->replaceWithIdentity(phi);
                before->updatePredecessorsAfter();
                m_changed = true;
                break;
            }

            case WasmRefCast:
            case WasmRefTest: {
                WasmRefTypeCheckValue* typeCheck = m_value->as<WasmRefTypeCheckValue>();
                // FIXME: In most of cases, we do not need to have split. We could split only when necessary.
                BasicBlock* before = m_blockInsertionSet.splitForward(m_block, m_index, &m_insertionSet);
                BasicBlock* continuation = m_block;
                m_value->replaceWithIdentity(emitRefTestOrCast(typeCheck, before, continuation));
                before->updatePredecessorsAfter();
                m_changed = true;
                break;
            }

#endif // ENABLE(WEBASSEMBLY)

            default:
                RELEASE_ASSERT(!isLoweredByLowerMacros(m_value->opcode()));
                break;
            }
        }
        m_insertionSet.execute(m_block);
    }

    void invertedComparisonByXor(Opcode opcodeToBeInverted, Value* lhs, Value* rhs)
    {
        v128_t allOnes;
        allOnes.u64x2[0] = 0xffffffffffffffff;
        allOnes.u64x2[1] = 0xffffffffffffffff;
        Value* allOnesConst = m_insertionSet.insert<Const128Value>(m_index, m_origin, allOnes);
        Value* compareResult = m_insertionSet.insert<SIMDValue>(m_index, m_origin, opcodeToBeInverted, B3::V128, m_value->as<SIMDValue>()->simdInfo(), lhs, rhs);
        Value* result = m_insertionSet.insert<SIMDValue>(m_index, m_origin, VectorXor, B3::V128, SIMDLane::v128, SIMDSignMode::None, compareResult, allOnesConst);
        m_value->replaceWithIdentity(result);
        m_changed = true;
    }

    bool lowerDoubleModByPowerOfTwo()
    {
        if (!m_proc.policy().supportsFloatingPointRounding())
            return false;

        Value* right = m_value->child(1);
        if (!right->hasDouble())
            return false;

        std::optional<double> divisor = powerOfTwoDivisorForDoubleMod(right->asDouble());
        if (!divisor)
            return false;

        Value* left = m_value->child(0);
        Value* product;
        if (*divisor == 1)
            product = m_insertionSet.insert<Value>(m_index, FTrunc, m_origin, left);
        else {
            Value* scaled = m_insertionSet.insert<Value>(m_index, Mul, m_origin, left, m_insertionSet.insert<ConstDoubleValue>(m_index, m_origin, 1 / *divisor));
            Value* quotient = m_insertionSet.insert<Value>(m_index, FTrunc, m_origin, scaled);
            product = m_insertionSet.insert<Value>(m_index, Mul, m_origin, quotient, m_insertionSet.insert<ConstDoubleValue>(m_index, m_origin, *divisor));
        }
        Value* remainder = m_insertionSet.insert<Value>(m_index, Sub, m_origin, left, product);
        // Masking in the integer domain keeps the sign mask an immediate instead of a constant-pool load.
        Value* signBit = m_insertionSet.insert<Value>(m_index, BitwiseCast, m_origin,
            m_insertionSet.insert<Value>(m_index, BitAnd, m_origin,
                m_insertionSet.insert<Value>(m_index, BitwiseCast, m_origin, left),
                m_insertionSet.insert<Const64Value>(m_index, m_origin, std::numeric_limits<int64_t>::min())));
        m_value->replaceWithIdentity(m_insertionSet.insert<Value>(m_index, BitOr, m_origin, remainder, signBit));
        m_changed = true;
        return true;
    }

    // Select(LessThan(x, y), x, y) returns y when either operand is NaN and when both are zeros. In those cases the two operand orders return a and b; otherwise they return the same value.
    void lowerMinOrMaxWithSelects(bool isMax, Value* a, Value* b)
    {
        Opcode comparison = isMax ? GreaterThan : LessThan;
        auto select = [&](Value* first, Value* second) {
            Value* condition = m_insertionSet.insert<Value>(m_index, comparison, m_origin, first, second);
            return m_insertionSet.insert<Value>(m_index, Select, m_origin, condition, first, second);
        };
        auto isNeverNaN = [](Value* value) {
            return (value->hasDouble() && value->asDouble() == value->asDouble()) || (value->hasFloat() && value->asFloat() == value->asFloat());
        };
        auto isZeroWithSign = [](Value* value, bool sign) {
            return (value->hasDouble() && !value->asDouble() && std::signbit(value->asDouble()) == sign) || (value->hasFloat() && !value->asFloat() && std::signbit(value->asFloat()) == sign);
        };
        if (isNeverNaN(a))
            std::swap(a, b);
        // select(b, a) returns a when a is NaN and when both are zeros. That is only wrong when b is the zero that must win: -0 for min, +0 for max.
        if (isNeverNaN(b) && !isZeroWithSign(b, !isMax)) {
            Value* result = select(b, a);
            if (m_proc.isWasm() && !givesQuietNaN(a)) {
                // Adding -0 makes a NaN quiet and leaves every other value unchanged.
                Value* negativeZero = m_value->type() == Float ? static_cast<Value*>(m_insertionSet.insert<ConstFloatValue>(m_index, m_origin, -0.0f)) : m_insertionSet.insert<ConstDoubleValue>(m_index, m_origin, -0.0);
                result = m_insertionSet.insert<Value>(m_index, Add, m_origin, result, negativeZero);
            }
            m_value->replaceWithIdentity(result);
            m_changed = true;
            return;
        }
        // b is +0. Adding it turns -0 into +0 and leaves every other value unchanged.
        if (isMax && isNeverNaN(b)) {
            m_value->replaceWithIdentity(m_insertionSet.insert<Value>(m_index, Add, m_origin, select(b, a), b));
            m_changed = true;
            return;
        }

        Value* secondIfSpecial = select(a, b);
        Value* firstIfSpecial = select(b, a);
        Value* combined = m_insertionSet.insert<Value>(m_index, isMax ? BitAnd : BitOr, m_origin, secondIfSpecial, firstIfSpecial);
        Value* isUnordered = isMax
            ? m_insertionSet.insert<Value>(m_index, NotEqual, m_origin, secondIfSpecial, firstIfSpecial)
            : m_insertionSet.insert<Value>(m_index, NotEqual, m_origin, combined, combined);
        UpsilonValue* orderedResult = m_insertionSet.insert<UpsilonValue>(m_index, m_origin, combined);

        BasicBlock* before = m_blockInsertionSet.splitForward(m_block, m_index, &m_insertionSet);
        BasicBlock* unordered = m_blockInsertionSet.insertBefore(m_block);
        before->replaceLastWithNew<Value>(m_proc, Branch, m_origin, isUnordered);
        before->setSuccessors(FrequentedBlock(unordered, FrequencyClass::Rare), FrequentedBlock(m_block));

        UpsilonValue* unorderedResult = unordered->appendNew<UpsilonValue>(m_proc, m_origin, unordered->appendNew<Value>(m_proc, Add, m_origin, firstIfSpecial, secondIfSpecial));
        unordered->setSuccessors(FrequentedBlock(m_block));
        unordered->appendNew<Value>(m_proc, Jump, m_origin);

        Value* phi = m_insertionSet.insert<Value>(m_index, Phi, m_value->type(), m_origin);
        orderedResult->setPhi(phi);
        unorderedResult->setPhi(phi);
        m_value->replaceWithIdentity(phi);
        before->updatePredecessorsAfter();
        m_changed = true;
    }

    void makeDivisionChill(Opcode nonChillOpcode)
    {
        ASSERT(nonChillOpcode == Div || nonChillOpcode == Mod);

        // ARM supports this instruction natively.
        if (isARM64())
            return;

        // We implement "res = Div<Chill>/Mod<Chill>(num, den)" as follows:
        //
        //     if (den + 1 <=_unsigned 1) {
        //         if (!den) {
        //             res = 0;
        //             goto done;
        //         }
        //         if (num == -2147483648) {
        //             res = isDiv ? num : 0;
        //             goto done;
        //         }
        //     }
        //     res = num (/ or %) dev;
        // done:
        m_changed = true;

        Value* num = m_value->child(0);
        Value* den = m_value->child(1);

        Value* one = m_insertionSet.insertIntConstant(m_index, m_value, 1);
        Value* isDenOK = m_insertionSet.insert<Value>(
            m_index, Above, m_origin,
            m_insertionSet.insert<Value>(m_index, Add, m_origin, den, one),
            one);

        BasicBlock* before = m_blockInsertionSet.splitForward(m_block, m_index, &m_insertionSet);

        BasicBlock* normalDivCase = m_blockInsertionSet.insertBefore(m_block);
        BasicBlock* shadyDenCase = m_blockInsertionSet.insertBefore(m_block);
        BasicBlock* zeroDenCase = m_blockInsertionSet.insertBefore(m_block);
        BasicBlock* neg1DenCase = m_blockInsertionSet.insertBefore(m_block);
        BasicBlock* intMinCase = m_blockInsertionSet.insertBefore(m_block);

        before->replaceLastWithNew<Value>(m_proc, Branch, m_origin, isDenOK);
        before->setSuccessors(
            FrequentedBlock(normalDivCase, FrequencyClass::Normal),
            FrequentedBlock(shadyDenCase, FrequencyClass::Rare));

        Value* innerResult = normalDivCase->appendNew<Value>(m_proc, nonChillOpcode, m_origin, num, den);
        UpsilonValue* normalResult = normalDivCase->appendNew<UpsilonValue>(
            m_proc, m_origin,
            innerResult);
        normalDivCase->setSuccessors(FrequentedBlock(m_block));
        normalDivCase->appendNew<Value>(m_proc, Jump, m_origin);

        shadyDenCase->setSuccessors(
            FrequentedBlock(neg1DenCase, FrequencyClass::Normal),
            FrequentedBlock(zeroDenCase, FrequencyClass::Rare));
        shadyDenCase->appendNew<Value>(m_proc, Branch, m_origin, den);

        UpsilonValue* zeroResult = zeroDenCase->appendNew<UpsilonValue>(
            m_proc, m_origin,
            zeroDenCase->appendIntConstant(m_proc, m_value, 0));
        zeroDenCase->setSuccessors(FrequentedBlock(m_block));
        zeroDenCase->appendNew<Value>(m_proc, Jump, m_origin);

        int64_t badNumeratorConst = 0;
        switch (m_value->type().kind()) {
        case Int32:
            badNumeratorConst = std::numeric_limits<int32_t>::min();
            break;
        case Int64:
            badNumeratorConst = std::numeric_limits<int64_t>::min();
            break;
        default:
            ASSERT_NOT_REACHED();
            badNumeratorConst = 0;
        }

        Value* badNumerator =
            neg1DenCase->appendIntConstant(m_proc, m_value, badNumeratorConst);

        neg1DenCase->appendNew<Value>(
            m_proc, Branch, m_origin,
            neg1DenCase->appendNew<Value>(
                m_proc, Equal, m_origin, num, badNumerator));
        neg1DenCase->setSuccessors(
            FrequentedBlock(intMinCase, FrequencyClass::Rare),
            FrequentedBlock(normalDivCase, FrequencyClass::Normal));

        Value* intMinResult = nonChillOpcode == Div ? badNumerator : intMinCase->appendIntConstant(m_proc, m_value, 0);
        UpsilonValue* intMinResultUpsilon = intMinCase->appendNew<UpsilonValue>(
            m_proc, m_origin, intMinResult);
        intMinCase->setSuccessors(FrequentedBlock(m_block));
        intMinCase->appendNew<Value>(m_proc, Jump, m_origin);

        Value* phi = m_insertionSet.insert<Value>(
            m_index, Phi, m_value->type(), m_origin);
        normalResult->setPhi(phi);
        zeroResult->setPhi(phi);
        intMinResultUpsilon->setPhi(phi);

        m_value->replaceWithIdentity(phi);
        before->updatePredecessorsAfter();
    }

    void appendJumpThroughOffsetTable(std::span<const SwitchCase> cases, FrequentedBlock fallThrough, BasicBlock* before, Value* index, size_t tableSize)
    {
        unsigned jumpTable = m_proc.addJumpTable(tableSize);
        Value* table = m_proc.addJumpTableAddress(m_origin, jumpTable);
        before->append(table);
        Value* shifted = before->appendNew<Value>(m_proc, Shl, m_origin, index, before->appendIntConstant(m_proc, m_origin, Int32, getLSBSet(sizeof(int32_t))));
        Value* address = before->appendNew<Value>(m_proc, Add, pointerType(), m_origin, shifted, table);
        MemoryValue* load = before->appendNew<MemoryValue>(m_proc, Load, Int32, m_origin, address);
        load->setControlDependent(false);
        load->setReadsMutability(B3::Mutability::Immutable);
        Value* target = before->appendNew<Value>(m_proc, Add, pointerType(), m_origin, table, before->appendNew<Value>(m_proc, SExt32, m_origin, load));

        PatchpointValue* patchpoint = before->appendNew<PatchpointValue>(m_proc, Void, m_origin, cloningForbidden(Patchpoint));
        patchpoint->effects = Effects();
        patchpoint->effects.terminal = true;
        patchpoint->setRunsWithoutFrame(true);
        patchpoint->setJumpsToSuccessorsIndirectly(true);
        patchpoint->appendSomeRegister(target);
        patchpoint->clobber(RegisterSet::macroClobberedGPRs());

        before->clearSuccessors();
        int64_t firstValue = cases.front().caseValue();
        BitVector handledIndices;
        for (const SwitchCase& switchCase : cases) {
            before->appendSuccessor(switchCase.target());
            handledIndices.set(switchCase.caseValue() - firstValue);
        }
        before->appendSuccessor(fallThrough);

        Procedure::JumpTableRecord* record = &m_proc.jumpTable(jumpTable);
        patchpoint->setGenerator(
            [record, handledIndices](CCallHelpers& jit, const StackmapGenerationParams& params) {
                AllowMacroScratchRegisterUsage allowScratch(jit);
                jit.farJump(params[0].gpr(), JSSwitchPtrTag);
                Vector<Box<CCallHelpers::Label>> labels = params.successorLabels();
                jit.addLinkTask(
                    [=](LinkBuffer& linkBuffer) {
                        record->targetOffsets.fill(linkBuffer.offsetOf(*labels.last()));
                        unsigned labelIndex = 0;
                        for (size_t entry : handledIndices)
                            record->targetOffsets[entry] = linkBuffer.offsetOf(*labels[labelIndex++]);
                    });
            });
    }

    struct ValueTableArm {
        Type type { Void };
        Value* phi { nullptr };
        BasicBlock* join { nullptr };
        Value* operation { nullptr };
        Value* operand { nullptr };
        int64_t constant { 0 };
    };

    std::optional<ValueTableArm> describeValueTableArm(BasicBlock* target)
    {
        bool returns = target->last()->opcode() == Return && target->last()->numChildren() == 1;
        if (!returns && (target->numSuccessors() != 1 || target->last()->opcode() != Jump))
            return std::nullopt;
        UpsilonValue* upsilon = nullptr;
        Value* operation = nullptr;
        for (Value* value : *target) {
            switch (value->opcode()) {
            case Nop:
            case Jump:
            case Return:
            case Const32:
            case Const64:
                break;
            case Upsilon:
                if (upsilon)
                    return std::nullopt;
                upsilon = value->as<UpsilonValue>();
                break;
            case Add:
            case BitOr:
            case BitXor:
                if (operation)
                    return std::nullopt;
                operation = value;
                break;
            default:
                return std::nullopt;
            }
        }
        if (returns == !!upsilon)
            return std::nullopt;
        Value* result = returns ? target->last()->child(0) : upsilon->child(0);
        if (!result->type().isInt())
            return std::nullopt;
        ValueTableArm arm;
        arm.type = result->type();
        if (upsilon) {
            arm.phi = upsilon->phi();
            arm.join = target->successorBlock(0);
        }
        if (result->hasInt()) {
            arm.constant = result->asInt();
            return operation ? std::nullopt : std::optional(arm);
        }
        if (result == operation) {
            if (!operation->child(1)->hasInt() || operation->child(0)->isConstant())
                return std::nullopt;
            arm.operation = operation;
            arm.operand = operation->child(0);
            arm.constant = operation->child(1)->asInt();
            return arm;
        }
        if (operation)
            return std::nullopt;
        arm.operand = result;
        return arm;
    }

    static bool staysInsideTable(Value* subject, int64_t firstValue, size_t tableSize)
    {
        return !firstValue && subject->opcode() == BitAnd && subject->child(1)->hasInt() && static_cast<uint64_t>(subject->child(1)->asInt()) < tableSize;
    }

    static bool coversEveryValueOf(Value* subject, std::span<const SwitchCase> cases, size_t tableSize)
    {
        if (cases.size() + 1 != tableSize || cases.front().caseValue())
            return false;
        return subject->opcode() == BitAnd && subject->child(1)->hasInt() && static_cast<uint64_t>(subject->child(1)->asInt()) <= static_cast<uint64_t>(cases.back().caseValue());
    }

    bool tryBuildValueTable(std::span<const SwitchCase> cases, FrequentedBlock fallThrough, BasicBlock* before, Value* index, size_t tableSize)
    {
        if (!m_proc.policy().switchLowering.usesValueTables)
            return false;

        Vector<int64_t, 16> constants(FillWith { }, tableSize, int64_t { 0 });
        ValueTableArm shape;
        auto add = [&](BasicBlock* target, size_t entry) {
            std::optional<ValueTableArm> arm = describeValueTableArm(target);
            if (!arm)
                return false;
            if (shape.type == Void)
                shape = *arm;
            if (arm->type != shape.type || arm->phi != shape.phi || arm->join != shape.join || arm->operand != shape.operand)
                return false;
            if (arm->operation) {
                if (shape.operation && shape.operation->opcode() != arm->operation->opcode())
                    return false;
                shape.operation = arm->operation;
            }
            constants[entry] = arm->constant;
            return true;
        };
        int64_t firstValue = cases.front().caseValue();
        bool isFallThroughTaken = !coversEveryValueOf(m_value->child(0), cases, tableSize);
        if (isFallThroughTaken) {
            if (!add(fallThrough.block(), tableSize - 1))
                return false;
            constants.fill(constants.last());
        }
        for (const SwitchCase& switchCase : cases) {
            if (!add(switchCase.targetBlock(), switchCase.caseValue() - firstValue))
                return false;
        }
        if (shape.operand && !shape.operation)
            return false;

        auto [smallest, largest] = std::ranges::minmax(constants);
        Type type = shape.type;
        unsigned shift = 3;
        B3::Opcode load = Load;
        Type loaded = Int64;
        if (smallest >= 0 && largest <= std::numeric_limits<uint8_t>::max()) {
            shift = 0;
            load = Load8Z;
            loaded = Int32;
        } else if (smallest >= 0 && largest <= std::numeric_limits<uint16_t>::max()) {
            shift = 1;
            load = Load16Z;
            loaded = Int32;
        } else if (type == Int32 || (smallest >= std::numeric_limits<int32_t>::min() && largest <= std::numeric_limits<int32_t>::max())) {
            shift = 2;
            loaded = Int32;
        }

        size_t width = size_t { 1 } << shift;
        uint8_t* data = static_cast<uint8_t*>(m_proc.addDataSection(tableSize * width));
        for (size_t entry = 0; entry < tableSize; ++entry)
            memcpy(data + entry * width, &constants[entry], width);

        Value* table = m_proc.addDataSectionAddress(m_origin, data);
        before->append(table);
        Value* offset = shift ? before->appendNew<Value>(m_proc, Shl, m_origin, index, before->appendIntConstant(m_proc, m_origin, Int32, shift)) : index;
        Value* address = before->appendNew<Value>(m_proc, Add, pointerType(), m_origin, offset, table);
        MemoryValue* entry = load == Load ? before->appendNew<MemoryValue>(m_proc, Load, loaded, m_origin, address) : before->appendNew<MemoryValue>(m_proc, load, m_origin, address);
        entry->setControlDependent(false);
        entry->setReadsMutability(B3::Mutability::Immutable);
        Value* result = entry;
        if (type == Int64 && loaded == Int32)
            result = before->appendNew<Value>(m_proc, load == Load ? SExt32 : ZExt32, m_origin, entry);
        if (shape.operation)
            result = before->appendNew<Value>(m_proc, shape.operation->opcode(), m_origin, shape.operand, result);
        if (!shape.phi) {
            before->appendNew<Value>(m_proc, Return, m_origin, result);
            before->clearSuccessors();
            return true;
        }
        before->appendNew<UpsilonValue>(m_proc, m_origin, result, shape.phi);
        before->appendNew<Value>(m_proc, Jump, m_origin);
        before->setSuccessors(FrequentedBlock(shape.join));
        return true;
    }

    static constexpr unsigned bitsPerBitTestWindow = 64;

    bool tryBuildBitTests(const Vector<SwitchCase>& cases, FrequentedBlock fallThrough, unsigned start, bool hardStart, unsigned end, BasicBlock* before)
    {
        unsigned size = end - start;
        if (!m_proc.policy().switchLowering.usesBitTests || size < Limits::minCasesForBitTests)
            return false;
        uint64_t first = cases[start].caseValue();
        uint64_t limit = cases[end - 1].caseValue() - first;
        if (limit >= bitsPerBitTestWindow)
            return false;
        bool needsRangeCheck = true;
        if (hardStart && end < cases.size() && cases[end].caseValue() - 1 - first < bitsPerBitTestWindow) {
            limit = cases[end].caseValue() - 1 - first;
            needsRangeCheck = false;
        }

        struct BitTest {
            FrequentedBlock target;
            uint64_t mask { 0 };
        };
        Vector<BitTest, 4> tests;
        uint64_t covered = 0;
        for (unsigned i = start; i < end; ++i) {
            FrequentedBlock target = cases[i].target();
            if (target.block() == fallThrough.block())
                continue;
            size_t index = tests.findIf([&](const BitTest& test) { return test.target.block() == target.block(); });
            if (index == notFound) {
                if (tests.size() == m_proc.limit(Limit::MaxBitTestTargets)) {
                    m_proc.didReachLimit(Limit::MaxBitTestTargets, m_origin);
                    return false;
                }
                index = tests.size();
                tests.append(BitTest { target });
            }
            tests[index].mask |= 1ull << (cases[i].caseValue() - first);
            covered |= tests[index].mask;
        }
        std::ranges::stable_sort(tests, [](const BitTest& a, const BitTest& b) {
            if (a.target.isRare() != b.target.isRare())
                return b.target.isRare();
            return std::popcount(a.mask) > std::popcount(b.mask);
        });
        bool coversAll = covered == (limit == bitsPerBitTestWindow - 1 ? ~0ull : (1ull << (limit + 1)) - 1);
        if (!coversAll && needsRangeCheck && first < bitsPerBitTestWindow && first + limit < bitsPerBitTestWindow) {
            for (BitTest& test : tests)
                test.mask <<= first;
            limit += first;
            first = 0;
        }

        unsigned treeCost = 4;
        for (unsigned remaining = size; remaining > 3; remaining = (remaining + 1) / 2)
            treeCost += 2;
        unsigned testsCost = (needsRangeCheck ? 2 : 0) + !!first;
        for (unsigned i = 0; i + coversAll < tests.size(); ++i) {
            unsigned maskCost = 1;
            if (isARM64()) {
                maskCost = 0;
                for (unsigned shift = 0; shift < 64; shift += 16)
                    maskCost += !!(tests[i].mask >> shift & 0xffff);
            }
            testsCost += 2 + maskCost;
        }
        if (testsCost > treeCost + 2)
            return false;

        Value* child = m_value->child(0);
        Type type = child->type();
        Value* index = first ? before->appendNew<Value>(m_proc, Sub, m_origin, child, before->appendIntConstant(m_proc, m_origin, type, static_cast<int64_t>(first))) : child;
        bool isWholeSwitch = !start && end == cases.size();
        if (isWholeSwitch && tests.size() == 1 && !coversAll && tryBuildBranchlessBitTest(tests[0].target.block(), fallThrough.block(), tests[0].mask, index, limit, needsRangeCheck, before))
            return true;
        if (needsRangeCheck) {
            BasicBlock* inRange = m_blockInsertionSet.insertAfter(m_block);
            before->appendNew<Value>(m_proc, Branch, m_origin, before->appendNew<Value>(m_proc, Above, m_origin, index, before->appendIntConstant(m_proc, m_origin, type, static_cast<int64_t>(limit))));
            before->setSuccessors(fallThrough, FrequentedBlock(inRange));
            before = inRange;
        }
        Value* amount = type == Int32 ? index : before->appendNew<Value>(m_proc, Trunc, m_origin, index);
        Type maskType = limit < 32 ? Int32 : Int64;
        for (unsigned i = 0; i < tests.size(); ++i) {
            bool isLast = i + 1 == tests.size();
            if (isLast && coversAll)
                break;
            Value* shifted = before->appendNew<Value>(m_proc, ZShr, m_origin, before->appendIntConstant(m_proc, m_origin, maskType, static_cast<int64_t>(tests[i].mask)), amount);
            before->appendNew<Value>(m_proc, Branch, m_origin, before->appendNew<Value>(m_proc, BitAnd, m_origin, shifted, before->appendIntConstant(m_proc, m_origin, maskType, 1)));
            if (isLast) {
                before->setSuccessors(tests[i].target, fallThrough);
                return true;
            }
            BasicBlock* next = m_blockInsertionSet.insertAfter(m_block);
            before->setSuccessors(tests[i].target, FrequentedBlock(next));
            before = next;
        }
        before->setSuccessors(tests.isEmpty() ? fallThrough : tests.last().target);
        before->appendNew<Value>(m_proc, Jump, m_origin);
        return true;
    }

    // When both targets of a bit test only produce a constant, no branch is needed: select between the constants on the bit, or use the bit itself when they are 1 and 0.
    // An out-of-range index shifts by an arbitrary amount, so the range check masks the result.
    bool tryBuildBranchlessBitTest(BasicBlock* ifSet, BasicBlock* ifClear, uint64_t mask, Value* index, uint64_t limit, bool needsRangeCheck, BasicBlock* before)
    {
        std::optional<ValueTableArm> set = describeValueTableArm(ifSet);
        std::optional<ValueTableArm> clear = describeValueTableArm(ifClear);
        if (!set || !clear || set->operand || clear->operand || set->type != clear->type || set->phi != clear->phi || set->join != clear->join)
            return false;
        Type maskType = limit < 32 ? Int32 : Int64;
        Value* amount = index->type() == Int32 ? index : before->appendNew<Value>(m_proc, Trunc, m_origin, index);
        Value* shifted = before->appendNew<Value>(m_proc, ZShr, m_origin, before->appendIntConstant(m_proc, m_origin, maskType, static_cast<int64_t>(mask)), amount);
        if (maskType == Int64)
            shifted = before->appendNew<Value>(m_proc, Trunc, m_origin, shifted);
        Value* isInRange = needsRangeCheck
            ? before->appendNew<Value>(m_proc, BelowEqual, m_origin, index, before->appendIntConstant(m_proc, m_origin, index->type(), static_cast<int64_t>(limit)))
            : before->appendIntConstant(m_proc, m_origin, Int32, 1);
        Value* bit = before->appendNew<Value>(m_proc, BitAnd, m_origin, shifted, isInRange);
        Value* result;
        if (static_cast<uint64_t>(set->constant) <= 1 && (set->constant ^ clear->constant) == 1) {
            result = set->constant ? bit : before->appendNew<Value>(m_proc, BitXor, m_origin, bit, before->appendIntConstant(m_proc, m_origin, Int32, 1));
            if (set->type == Int64)
                result = before->appendNew<Value>(m_proc, ZExt32, m_origin, result);
        } else
            result = before->appendNew<Value>(m_proc, Select, m_origin, bit, before->appendIntConstant(m_proc, m_origin, set->type, set->constant), before->appendIntConstant(m_proc, m_origin, set->type, clear->constant));
        if (!set->phi) {
            before->appendNew<Value>(m_proc, Return, m_origin, result);
            before->clearSuccessors();
            return true;
        }
        before->appendNew<UpsilonValue>(m_proc, m_origin, result, set->phi);
        before->appendNew<Value>(m_proc, Jump, m_origin);
        before->setSuccessors(FrequentedBlock(set->join));
        return true;
    }

    unsigned findNearestWindowBoundary(unsigned medianIndex, const Vector<SwitchCase>& cases, FrequentedBlock fallThrough, unsigned start, unsigned end)
    {
        if (!m_proc.policy().switchLowering.usesBitTests)
            return medianIndex;
        Vector<BasicBlock*, 4> targets;
        for (unsigned i = start; i < end; ++i) {
            BasicBlock* target = cases[i].target().block();
            if (target == fallThrough.block() || targets.contains(target))
                continue;
            if (targets.size() == m_proc.limit(Limit::MaxBitTestTargets))
                return medianIndex;
            targets.append(target);
        }
        unsigned nearest = medianIndex;
        unsigned minDistance = end - start;
        for (unsigned first = start; first < end;) {
            unsigned next = first;
            while (next < end && static_cast<uint64_t>(cases[next].caseValue()) - static_cast<uint64_t>(cases[first].caseValue()) < bitsPerBitTestWindow)
                ++next;
            unsigned distance = next < medianIndex ? medianIndex - next : next - medianIndex;
            if (next < end && distance < minDistance) {
                nearest = next;
                minDistance = distance;
            }
            first = next;
        }
        return nearest;
    }

    void recursivelyBuildSwitch(
        const Vector<SwitchCase>& cases, FrequentedBlock fallThrough, unsigned start, bool hardStart,
        unsigned end, BasicBlock* before)
    {
        if (tryBuildBitTests(cases, fallThrough, start, hardStart, end, before))
            return;

        Value* child = m_value->child(0);
        Type type = child->type();
        
        // It's a good idea to use a table-based switch in some cases: the number of cases has to be
        // large enough and they have to be dense enough. This could probably be improved a lot. For
        // example, we could still use a jump table in cases where the inputs are sparse so long as we
        // shift off the uninteresting bits. On the other hand, it's not clear that this would
        // actually be any better than what we have done here and it's not clear that it would be
        // better than a binary switch.
        const SwitchLoweringPolicy& policy = m_proc.policy().switchLowering;
        const unsigned densityLimit = 4;
        if (end - start >= policy.minCasesForJumpTable) {
            CheckedInt64 firstValue = cases[start].caseValue();
            CheckedInt64 lastValue = cases[end - 1].caseValue();
            CheckedInt64 range = lastValue - firstValue + 1;
            if (!range.hasOverflowed() && static_cast<uint64_t>(range.value()) / (end - start) < densityLimit) {
                size_t tableSize = static_cast<size_t>(range.value()) + 1; // + 1 for fallthrough
                Value* index = before->appendNew<Value>(m_proc, Sub, m_origin, child, before->appendIntConstant(m_proc, m_origin, type, firstValue.value()));
                Value* fallthroughIndex = before->appendIntConstant(m_proc, m_origin, type, tableSize - 1);
                if (!policy.usesValueTables || !staysInsideTable(child, firstValue.value(), tableSize))
                    index = before->appendNew<B3::Value>(m_proc, Select, m_origin, before->appendNew<Value>(m_proc, AboveEqual, m_origin, index, fallthroughIndex), fallthroughIndex, index);

                if (index->type() != pointerType() && index->type() == Int32)
                    index = before->appendNew<Value>(m_proc, ZExt32, m_origin, index);

                if (tryBuildValueTable(cases.subspan(start, end - start), fallThrough, before, index, tableSize))
                    return;

                if (m_proc.policy().addressing.isPositionIndependent) {
                    appendJumpThroughOffsetTable(cases.subspan(start, end - start), fallThrough, before, index, tableSize);
                    return;
                }

                using JumpTableCodePtr = CodePtr<JSSwitchPtrTag>;
                JumpTableCodePtr* jumpTable = static_cast<JumpTableCodePtr*>(m_proc.addDataSection(sizeof(JumpTableCodePtr) * tableSize));
                auto* tableValue = before->appendIntConstant(m_proc, m_origin, pointerType(), std::bit_cast<uintptr_t>(jumpTable));
                auto* shifted = before->appendNew<Value>(m_proc, Shl, m_origin, index, before->appendIntConstant(m_proc, m_origin, Int32, getLSBSet(sizeof(JumpTableCodePtr))));
                auto* address = before->appendNew<Value>(m_proc, Add, pointerType(), m_origin, shifted, tableValue);
                auto* load = before->appendNew<MemoryValue>(m_proc, Load, pointerType(), m_origin, address);
                load->setControlDependent(false);
                load->setReadsMutability(B3::Mutability::Immutable);
                PatchpointValue* patchpoint = before->appendNew<PatchpointValue>(m_proc, Void, m_origin, cloningForbidden(Patchpoint));

                patchpoint->effects = Effects();
                patchpoint->effects.terminal = true;
                patchpoint->appendSomeRegister(load);
                // Technically, we don't have to clobber macro registers on X86_64. This is probably OK though.
                patchpoint->clobber(RegisterSet::macroClobberedGPRs());

                before->clearSuccessors();
                BitVector handledIndices;
                for (unsigned i = start; i < end; ++i) {
                    FrequentedBlock block = cases[i].target();
                    int64_t value = cases[i].caseValue();
                    before->appendSuccessor(block);
                    size_t index = value - firstValue.value();
                    ASSERT(!handledIndices.get(index));
                    handledIndices.set(index);
                }
                before->appendSuccessor(fallThrough);

                patchpoint->setGenerator(
                    [=](CCallHelpers& jit, const StackmapGenerationParams& params) {
                        AllowMacroScratchRegisterUsage allowScratch(jit);

                        GPRReg target = params[0].gpr();
                        jit.farJump(target, JSSwitchPtrTag);

                        // These labels are guaranteed to be populated before either late paths or
                        // link tasks run.
                        Vector<Box<CCallHelpers::Label>> labels = params.successorLabels();

                        jit.addLinkTask(
                            [=] (LinkBuffer& linkBuffer) {
                                JumpTableCodePtr fallThrough = linkBuffer.locationOf<JSSwitchPtrTag>(*labels.last());
                                for (unsigned i = 0; i < tableSize; ++i)
                                    jumpTable[i] = fallThrough;
                                unsigned labelIndex = 0;
                                for (unsigned tableIndex : handledIndices)
                                    jumpTable[tableIndex] = linkBuffer.locationOf<JSSwitchPtrTag>(*labels[labelIndex++]);
                            });
                    });
                return;
            }
        }
        
        // See comments in jit/BinarySwitch.cpp for a justification of this algorithm. The only
        // thing we do differently is that we don't use randomness.

        const unsigned leafThreshold = 3;

        unsigned size = end - start;

        if (size <= leafThreshold) {
            bool allConsecutive = false;

            if ((hardStart || (start && cases[start - 1].caseValue() == cases[start].caseValue() - 1))
                && end < cases.size()
                && cases[end - 1].caseValue() == cases[end].caseValue() - 1) {
                allConsecutive = true;
                for (unsigned i = 0; i < size - 1; ++i) {
                    if (cases[start + i].caseValue() + 1 != cases[start + i + 1].caseValue()) {
                        allConsecutive = false;
                        break;
                    }
                }
            }

            unsigned limit = allConsecutive ? size - 1 : size;
            
            for (unsigned i = 0; i < limit; ++i) {
                BasicBlock* nextCheck = m_blockInsertionSet.insertAfter(m_block);
                before->appendNew<Value>(
                    m_proc, Branch, m_origin,
                    before->appendNew<Value>(
                        m_proc, Equal, m_origin, child,
                        before->appendIntConstant(
                            m_proc, m_origin, type,
                            cases[start + i].caseValue())));
                // The block after the last comparison only jumps to the fall-through block, so it runs exactly as often. Once that jump is threaded, this edge is the only record of the frequency.
                bool leadsToFallThrough = i + 1 == limit && !allConsecutive && m_proc.policy().optimization.estimatesFrequencies;
                before->setSuccessors(cases[start + i].target(), FrequentedBlock(nextCheck, leadsToFallThrough ? fallThrough.frequency() : FrequencyClass::Normal));

                before = nextCheck;
            }

            before->setSuccessors(allConsecutive ? cases[end - 1].target() : fallThrough);
            before->appendNew<Value>(m_proc, Jump, m_origin);
            return;
        }

        unsigned medianIndex = std::midpoint(start, end);
        medianIndex = findNearestWindowBoundary(medianIndex, cases, fallThrough, start, end);

        BasicBlock* left = m_blockInsertionSet.insertAfter(m_block);
        BasicBlock* right = m_blockInsertionSet.insertAfter(m_block);

        before->appendNew<Value>(
            m_proc, Branch, m_origin,
            before->appendNew<Value>(
                m_proc, LessThan, m_origin, child,
                before->appendIntConstant(
                    m_proc, m_origin, type,
                    cases[medianIndex].caseValue())));
        before->setSuccessors(FrequentedBlock(left), FrequentedBlock(right));

        recursivelyBuildSwitch(cases, fallThrough, start, hardStart, medianIndex, left);
        recursivelyBuildSwitch(cases, fallThrough, medianIndex, true, end, right);
    }

#if ENABLE(WEBASSEMBLY)
    Value* appendStructureIDBase(BasicBlock* block)
    {
        if (m_proc.policy().addressing.isPositionIndependent)
            m_proc.fail(FailureKind::AbsoluteAddress, m_origin);
        return block->appendIntConstant(m_proc, m_origin, Int64, structureIDBase());
    }

    Value* emitRefTestOrCast(WasmRefTypeCheckValue* typeCheck, BasicBlock* before, BasicBlock* continuation)
    {
        enum class CastKind { Cast, Test };

        // CastKind::Test, reference, allowNull, heapType, shouldNegate, result
        Value* value = typeCheck->child(0);
        int32_t toHeapType = typeCheck->targetHeapType();
        bool allowNull = typeCheck->allowNull();
        bool referenceIsNullable = typeCheck->referenceIsNullable();
        bool definitelyIsCellOrNull = typeCheck->definitelyIsCellOrNull();
        bool definitelyIsWasmGCObjectOrNull = typeCheck->definitelyIsWasmGCObjectOrNull();
        RefPtr targetRTT = typeCheck->targetRTT();
        bool isCast = typeCheck->kind().opcode() == WasmRefCast;
        CastKind castKind = isCast ? CastKind::Cast : CastKind::Test;
        bool shouldNegate = typeCheck->shouldNegate();
        Value* result = nullptr;

        if (isCast)
            result = value;

        BasicBlock* trueBlock = nullptr;
        BasicBlock* falseBlock = nullptr;
        if (!isCast) {
            trueBlock = m_proc.addBlock(m_block->frequency());
            falseBlock = m_proc.addBlock(m_block->frequency());
        }

        auto castFailure = [=](CCallHelpers& jit, const StackmapGenerationParams&) {
            jit.move(CCallHelpers::TrustedImm32(static_cast<uint32_t>(Wasm::ExceptionType::CastFailure)), GPRInfo::argumentGPR1);
            jit.nearCallThunk(CodeLocationLabel<JITThunkPtrTag>(Wasm::Thunks::singleton().stub(Wasm::throwExceptionFromOMGThunkGenerator).code()));
        };

        auto castAccessOffset = [&] -> std::optional<ptrdiff_t> {
            if (!isCast)
                return std::nullopt;

            if (allowNull)
                return std::nullopt;

            if (!Wasm::isTypeIndexHeapType(toHeapType))
                return std::nullopt;

            if (targetRTT->kind() == Wasm::RTTKind::Function)
                return WebAssemblyFunctionBase::offsetOfRTT();

            if (!definitelyIsCellOrNull)
                return std::nullopt;
            if (!definitelyIsWasmGCObjectOrNull)
                return JSCell::typeInfoTypeOffset();
            return JSCell::structureIDOffset();
        };

        bool canTrap = false;
        auto wrapTrapping = [&](auto input) -> B3::Kind {
            if (canTrap) {
                canTrap = false;
                return trapping(input);
            }
            return input;
        };

        // Ensure reference nullness agrees with heap type.
        before->replaceLastWithNew<Value>(m_proc, Nop, m_origin);
        before->clearSuccessors();
        auto* currentBlock = before;

        auto constant = [&](TypeKind type, uint64_t bits) -> Value* {
            switch (type) {
            case Int32:
                return currentBlock->appendNew<Const32Value>(m_proc, m_origin, bits);
            case Int64:
                return currentBlock->appendNew<Const64Value>(m_proc, m_origin, bits);
            default:
                RELEASE_ASSERT_NOT_REACHED();
                return nullptr;
            }
        };

        auto emitCheckOrBranchForCast = [&](CastKind kind, Value* condition, const auto& generator, BasicBlock* falseBlock) {
            if (kind == CastKind::Cast) {
                CheckValue* check = currentBlock->appendNew<CheckValue>(m_proc, Check, m_origin, condition);
                check->setGenerator(generator);
            } else {
                ASSERT(falseBlock);
                BasicBlock* success = m_proc.addBlock(m_block->frequency());
                currentBlock->setSuccessors(FrequentedBlock(falseBlock), FrequentedBlock(success));
                currentBlock->appendNew<Value>(m_proc, B3::Branch, m_origin, condition);
                falseBlock->addPredecessor(currentBlock);
                success->addPredecessor(currentBlock);
                currentBlock = success;
            }
        };

        {
            BasicBlock* nullCase = m_proc.addBlock(m_block->frequency());
            BasicBlock* nonNullCase = m_proc.addBlock(m_block->frequency());

            Value* isNull = nullptr;
            if (referenceIsNullable) {
                if (auto offset = castAccessOffset(); m_proc.policy().upstream.usesWasmFaultSignalHandler && offset && offset.value() <= Wasm::maxAcceptableOffsetForNullReference()) {
                    isNull = constant(Int32, 0);
                    canTrap = true;
                } else
                    isNull = currentBlock->appendNew<Value>(m_proc, Equal, m_origin, value, constant(Int64, JSValue::encode(jsNull())));
            } else
                isNull = constant(Int32, 0);

            currentBlock->setSuccessors(FrequentedBlock(nullCase), FrequentedBlock(nonNullCase));
            currentBlock->appendNew<Value>(m_proc, B3::Branch, m_origin, isNull);
            nullCase->addPredecessor(currentBlock);
            nonNullCase->addPredecessor(currentBlock);

            currentBlock = nullCase;
            if (isCast) {
                if (!allowNull) {
                    B3::PatchpointValue* throwException = currentBlock->appendNew<B3::PatchpointValue>(m_proc, B3::Void, m_origin);
                    throwException->setGenerator(castFailure);
                }
                currentBlock->setSuccessors(continuation);
                currentBlock->appendNew<Value>(m_proc, Jump, m_origin);
                continuation->addPredecessor(currentBlock);
            } else {
                BasicBlock* nextBlock;
                if (!allowNull)
                    nextBlock = falseBlock;
                else
                    nextBlock = trueBlock;
                currentBlock->setSuccessors(nextBlock);
                currentBlock->appendNew<Value>(m_proc, Jump, m_origin);
                nextBlock->addPredecessor(currentBlock);
            }

            currentBlock = nonNullCase;
        }

        if (!Wasm::isTypeIndexHeapType(toHeapType)) {
            switch (static_cast<Wasm::TypeKind>(toHeapType)) {
            case Wasm::TypeKind::Funcref:
            case Wasm::TypeKind::Externref:
            case Wasm::TypeKind::Anyref:
            case Wasm::TypeKind::Exnref:
                // Casts to these types cannot fail as they are the top types of their respective hierarchies, and static type-checking does not allow cross-hierarchy casts.
                break;
            case Wasm::TypeKind::Noneref:
            case Wasm::TypeKind::Nofuncref:
            case Wasm::TypeKind::Noexternref:
            case Wasm::TypeKind::Noexnref:
                // Casts to any bottom type should always fail.
                if (isCast) {
                    B3::PatchpointValue* throwException = currentBlock->appendNew<B3::PatchpointValue>(m_proc, B3::Void, m_origin);
                    throwException->setGenerator(castFailure);
                } else {
                    currentBlock->setSuccessors(falseBlock);
                    currentBlock->appendNew<Value>(m_proc, Jump, m_origin);
                    falseBlock->addPredecessor(currentBlock);
                    currentBlock = m_proc.addBlock(m_block->frequency());
                }
                break;
            case Wasm::TypeKind::Eqref: {
                auto nop = [] (CCallHelpers&, const B3::StackmapGenerationParams&) { };
                BasicBlock* endBlock = isCast ? continuation : trueBlock;
                BasicBlock* checkObject = m_proc.addBlock(m_block->frequency());

                // The eqref case chains together checks for i31, array, and struct with disjunctions so the control flow is more complicated, and requires some extra basic blocks to be created.
                emitCheckOrBranchForCast(CastKind::Test, currentBlock->appendNew<Value>(m_proc, Below, m_origin, value, constant(Int64, JSValue::NumberTag)), nop, checkObject);
                Value* untagged = currentBlock->appendNew<Value>(m_proc, Trunc, m_origin, value);
                emitCheckOrBranchForCast(CastKind::Test, currentBlock->appendNew<Value>(m_proc, GreaterThan, m_origin, untagged, constant(Int32, Wasm::maxI31ref)), nop, checkObject);
                emitCheckOrBranchForCast(CastKind::Test, currentBlock->appendNew<Value>(m_proc, LessThan, m_origin, untagged, constant(Int32, Wasm::minI31ref)), nop, checkObject);
                currentBlock->setSuccessors(endBlock);
                currentBlock->appendNew<Value>(m_proc, Jump, m_origin);
                checkObject->addPredecessor(currentBlock);
                endBlock->addPredecessor(currentBlock);

                currentBlock = checkObject;
                if (!definitelyIsCellOrNull)
                    emitCheckOrBranchForCast(castKind, currentBlock->appendNew<Value>(m_proc, BitAnd, m_origin, value, constant(Int64, JSValue::NotCellMask)), castFailure, falseBlock);
                if (!definitelyIsWasmGCObjectOrNull) {
                    auto* jsType = currentBlock->appendNew<MemoryValue>(m_proc, Load8Z, Int32, m_origin, value, safeCast<int32_t>(JSCell::typeInfoTypeOffset()));

                    emitCheckOrBranchForCast(castKind, currentBlock->appendNew<Value>(m_proc, NotEqual, m_origin, jsType, constant(Int32, JSType::WebAssemblyGCObjectType)), castFailure, falseBlock);
                }
                break;
            }
            case Wasm::TypeKind::I31ref: {
                emitCheckOrBranchForCast(castKind, currentBlock->appendNew<Value>(m_proc, Below, m_origin, value, constant(Int64, JSValue::NumberTag)), castFailure, falseBlock);
                Value* untagged = currentBlock->appendNew<Value>(m_proc, Trunc, m_origin, value);
                emitCheckOrBranchForCast(castKind, currentBlock->appendNew<Value>(m_proc, GreaterThan, m_origin, untagged, constant(Int32, Wasm::maxI31ref)), castFailure, falseBlock);
                emitCheckOrBranchForCast(castKind, currentBlock->appendNew<Value>(m_proc, LessThan, m_origin, untagged, constant(Int32, Wasm::minI31ref)), castFailure, falseBlock);
                break;
            }
            case Wasm::TypeKind::Arrayref:
            case Wasm::TypeKind::Structref: {
                if (!definitelyIsCellOrNull)
                    emitCheckOrBranchForCast(castKind, currentBlock->appendNew<Value>(m_proc, BitAnd, m_origin, value, constant(Int64, JSValue::NotCellMask)), castFailure, falseBlock);
                if (!definitelyIsWasmGCObjectOrNull) {
                    auto* jsType = currentBlock->appendNew<MemoryValue>(m_proc, Load8Z, Int32, m_origin, value, safeCast<int32_t>(JSCell::typeInfoTypeOffset()));

                    emitCheckOrBranchForCast(castKind, currentBlock->appendNew<Value>(m_proc, NotEqual, m_origin, jsType, constant(Int32, JSType::WebAssemblyGCObjectType)), castFailure, falseBlock);
                }
                Value* structureID = currentBlock->appendNew<MemoryValue>(m_proc, Load, Int32, m_origin, value, safeCast<int32_t>(JSCell::structureIDOffset()));
                Value* structure = currentBlock->appendNew<Value>(m_proc, ZExt32, m_origin, structureID);
                structure = currentBlock->appendNew<Value>(m_proc, BitOr, m_origin, structure, appendStructureIDBase(currentBlock));
                Value* rtt = currentBlock->appendNew<MemoryValue>(m_proc, B3::Load, pointerType(), m_origin, structure, safeCast<int32_t>(WebAssemblyGCStructure::offsetOfRTT()));
                auto* kind = currentBlock->appendNew<MemoryValue>(m_proc, Load8Z, m_origin, rtt, safeCast<int32_t>(Wasm::RTT::offsetOfKind()));
                kind->setControlDependent(false);

                emitCheckOrBranchForCast(castKind, currentBlock->appendNew<Value>(m_proc, NotEqual, m_origin, kind, constant(Int32, static_cast<uint8_t>(static_cast<Wasm::TypeKind>(toHeapType) == Wasm::TypeKind::Arrayref ? Wasm::RTTKind::Array : Wasm::RTTKind::Struct))), castFailure, falseBlock);
                break;
            }
            default:
                RELEASE_ASSERT_NOT_REACHED();
            }
        } else {
            ([&] {
                MemoryValue* rtt;
                if (m_proc.policy().addressing.isPositionIndependent)
                    m_proc.fail(FailureKind::AbsoluteAddress, m_origin);
                auto* targetRTTPointer = constant(Int64, std::bit_cast<uintptr_t>(targetRTT.get()));
                if (targetRTT->kind() == Wasm::RTTKind::Function)
                    rtt = currentBlock->appendNew<MemoryValue>(m_proc, wrapTrapping(B3::Load), Int64, m_origin, value, safeCast<int32_t>(WebAssemblyFunctionBase::offsetOfRTT()));
                else {
                    // The cell check is only needed for non-functions, as the typechecker does not allow non-Cell values for funcref casts.
                    if (!definitelyIsCellOrNull)
                        emitCheckOrBranchForCast(castKind, currentBlock->appendNew<Value>(m_proc, BitAnd, m_origin, value, constant(Int64, JSValue::NotCellMask)), castFailure, falseBlock);

                    if (!definitelyIsWasmGCObjectOrNull) {
                        auto* jsType = currentBlock->appendNew<MemoryValue>(m_proc, wrapTrapping(Load8Z), Int32, m_origin, value, safeCast<int32_t>(JSCell::typeInfoTypeOffset()));
                        emitCheckOrBranchForCast(castKind, currentBlock->appendNew<Value>(m_proc, NotEqual, m_origin, jsType, constant(Int32, JSType::WebAssemblyGCObjectType)), castFailure, falseBlock);
                    }

                    if (typeCheck->hasTargetStructureID()) {
                        if (targetRTT->isFinalType()) {
                            Value* objectStructureID = currentBlock->appendNew<MemoryValue>(m_proc, Load, Int32, m_origin, value, safeCast<int32_t>(JSCell::structureIDOffset()));
                            Value* targetStructureID = typeCheck->targetStructureIDValue();
                            emitCheckOrBranchForCast(castKind, currentBlock->appendNew<Value>(m_proc, NotEqual, m_origin, objectStructureID, targetStructureID), castFailure, falseBlock);
                            return;
                        }

                        if (targetRTT->displaySizeExcludingThis() < WebAssemblyGCStructure::inlinedDisplaySize) {
                            Value* objectStructureID = currentBlock->appendNew<MemoryValue>(m_proc, Load, Int32, m_origin, value, safeCast<int32_t>(JSCell::structureIDOffset()));
                            Value* structure = currentBlock->appendNew<Value>(m_proc, ZExt32, m_origin, objectStructureID);
                            structure = currentBlock->appendNew<Value>(m_proc, BitOr, m_origin, structure, appendStructureIDBase(currentBlock));
                            auto* ancestorStructureID = currentBlock->appendNew<MemoryValue>(m_proc, B3::Load, Int32, m_origin, structure, safeCast<int32_t>(WebAssemblyGCStructure::offsetOfInlinedDisplay() + targetRTT->displaySizeExcludingThis() * sizeof(WriteBarrierStructureID)));
                            ancestorStructureID->setReadsMutability(B3::Mutability::Immutable);
                            ancestorStructureID->setControlDependent(false);

                            Value* targetStructureID = typeCheck->targetStructureIDValue();
                            emitCheckOrBranchForCast(castKind, currentBlock->appendNew<Value>(m_proc, NotEqual, m_origin, ancestorStructureID, targetStructureID), castFailure, falseBlock);
                            return;
                        }
                    }

                    {
                        Value* structureID = currentBlock->appendNew<MemoryValue>(m_proc, Load, Int32, m_origin, value, safeCast<int32_t>(JSCell::structureIDOffset()));
                        Value* structure = currentBlock->appendNew<Value>(m_proc, ZExt32, m_origin, structureID);
                        structure = currentBlock->appendNew<Value>(m_proc, BitOr, m_origin, structure, appendStructureIDBase(currentBlock));
                        rtt = currentBlock->appendNew<MemoryValue>(m_proc, B3::Load, pointerType(), m_origin, structure, safeCast<int32_t>(WebAssemblyGCStructure::offsetOfRTT()));
                    }
                    if (targetRTT->isFinalType()) {
                        // If signature is final type and pointer equality failed, this value must not be a subtype.
                        emitCheckOrBranchForCast(castKind, currentBlock->appendNew<Value>(m_proc, NotEqual, m_origin, rtt, targetRTTPointer), castFailure, falseBlock);
                        return;
                    }

                    if (targetRTT->displaySizeExcludingThis() < Wasm::RTT::inlinedDisplaySize) {
                        auto* pointer = currentBlock->appendNew<MemoryValue>(m_proc, B3::Load, Int64, m_origin, rtt, safeCast<int32_t>(Wasm::RTT::offsetOfData() + targetRTT->displaySizeExcludingThis() * sizeof(RefPtr<const Wasm::RTT>)));
                        pointer->setReadsMutability(B3::Mutability::Immutable);
                        pointer->setControlDependent(false);

                        emitCheckOrBranchForCast(castKind, currentBlock->appendNew<Value>(m_proc, NotEqual, m_origin, pointer, targetRTTPointer), castFailure, falseBlock);
                        return;
                    }
                }

                BasicBlock* equalBlock;
                if (isCast)
                    equalBlock = continuation;
                else
                    equalBlock = trueBlock;
                BasicBlock* slowPath = m_proc.addBlock(m_block->frequency());
                currentBlock->setSuccessors(FrequentedBlock(equalBlock), FrequentedBlock(slowPath));
                currentBlock->appendNew<Value>(m_proc, B3::Branch, m_origin, currentBlock->appendNew<Value>(m_proc, Equal, m_origin, rtt, targetRTTPointer));
                equalBlock->addPredecessor(currentBlock);
                slowPath->addPredecessor(currentBlock);

                currentBlock = slowPath;
                if (targetRTT->isFinalType()) {
                    // If signature is final type and pointer equality failed, this value must not be a subtype.
                    emitCheckOrBranchForCast(castKind, constant(Int32, 1), castFailure, falseBlock);
                } else {
                    if (targetRTT->displaySizeExcludingThis() >= Wasm::RTT::inlinedDisplaySize) {
                        auto* displaySizeExcludingThis = currentBlock->appendNew<MemoryValue>(m_proc, B3::Load, Int32, m_origin, rtt, safeCast<int32_t>(Wasm::RTT::offsetOfDisplaySizeExcludingThis()));
                        displaySizeExcludingThis->setControlDependent(false);

                        emitCheckOrBranchForCast(castKind, currentBlock->appendNew<Value>(m_proc, BelowEqual, m_origin, displaySizeExcludingThis, constant(Int32, targetRTT->displaySizeExcludingThis())), castFailure, falseBlock);
                    }

                    auto* pointer = currentBlock->appendNew<MemoryValue>(m_proc, B3::Load, Int64, m_origin, rtt, safeCast<int32_t>(Wasm::RTT::offsetOfData() + targetRTT->displaySizeExcludingThis() * sizeof(RefPtr<const Wasm::RTT>)));
                    pointer->setReadsMutability(B3::Mutability::Immutable);
                    pointer->setControlDependent(false);

                    emitCheckOrBranchForCast(castKind, currentBlock->appendNew<Value>(m_proc, NotEqual, m_origin, pointer, targetRTTPointer), castFailure, falseBlock);
                }
            }());
        }

        if (isCast) {
            currentBlock->setSuccessors(continuation);
            currentBlock->appendNew<Value>(m_proc, Jump, m_origin);
            continuation->addPredecessor(currentBlock);
            currentBlock = continuation;
        } else {
            currentBlock->setSuccessors(trueBlock);
            currentBlock->appendNew<Value>(m_proc, Jump, m_origin);
            trueBlock->addPredecessor(currentBlock);
            currentBlock = trueBlock;
            UpsilonValue* trueUpsilon = currentBlock->appendNew<UpsilonValue>(m_proc, m_origin, constant(B3::Int32, shouldNegate ? 0 : 1));
            currentBlock->setSuccessors(continuation);
            currentBlock->appendNew<Value>(m_proc, Jump, m_origin);
            continuation->addPredecessor(currentBlock);

            currentBlock = falseBlock;
            UpsilonValue* falseUpsilon = currentBlock->appendNew<UpsilonValue>(m_proc, m_origin, constant(B3::Int32, shouldNegate ? 1 : 0));
            currentBlock->setSuccessors(continuation);
            currentBlock->appendNew<Value>(m_proc, Jump, m_origin);
            continuation->addPredecessor(currentBlock);

            currentBlock = continuation;
            Value* phi = m_insertionSet.insert<Value>(m_index, Phi, m_value->type(), m_origin);
            trueUpsilon->setPhi(phi);
            falseUpsilon->setPhi(phi);
            result = phi;
        }

        return result;
    }

    PatchpointValue* emitWasmGCAllocationPatchpoint(BasicBlock* allocBlock, Value* allocator, BasicBlock* fastInit, BasicBlock* slowPath, std::optional<unsigned> constantCellSize = std::nullopt)
    {
        PatchpointValue* patchpoint = allocBlock->appendNew<PatchpointValue>(m_proc, pointerType(), m_origin);
        if (isARM64()) {
            // emitAllocateWithNonNullAllocator uses the scratch registers on ARM.
            patchpoint->clobber(RegisterSet::macroClobberedGPRs());
        }
        patchpoint->effects.terminal = true;
        patchpoint->appendSomeRegisterWithClobber(allocator);
        patchpoint->numGPScratchRegisters++;
        patchpoint->resultConstraints = { ValueRep::SomeEarlyRegister };

        patchpoint->setGenerator([=](CCallHelpers& jit, const StackmapGenerationParams& params) {
            AllowMacroScratchRegisterUsageIf allowScratchIf(jit, isARM64());
            CCallHelpers::JumpList jumpToSlowPath;

            GPRReg allocatorGPR = params[1].gpr();

            // We use a patchpoint to emit the allocation path because whenever we mess with
            // allocation paths, we already reason about them at the machine code level. We know
            // exactly what instruction sequence we want. We're confident that no compiler
            // optimization could make this code better. So, it's best to have the code in
            // AssemblyHelpers::emitAllocate(). That way, the same optimized path is shared by
            // all of the compiler tiers.
            jit.emitAllocateWithNonNullAllocator(
                params[0].gpr(), constantCellSize ? JITAllocator::variableNonNullWithConstantCellSize(*constantCellSize) : JITAllocator::variableNonNull(),
                allocatorGPR, params.gpScratch(0),
                jumpToSlowPath, CCallHelpers::SlowAllocationResult::UndefinedBehavior);

            CCallHelpers::Jump jumpToSuccess;
            if (!params.fallsThroughToSuccessor(0))
                jumpToSuccess = jit.jump();

            const Vector<Box<CCallHelpers::Label>> labels = params.successorLabels();

            params.addLatePath([=](CCallHelpers& jit) {
                jumpToSlowPath.linkTo(*labels[1], &jit);
                if (jumpToSuccess.isSet())
                    jumpToSuccess.linkTo(*labels[0], &jit);
            });
        });

        allocBlock->setSuccessors({ fastInit, FrequencyClass::Normal }, { slowPath, FrequencyClass::Rare });
        return patchpoint;
    }

    void emitWasmGCCellInit(BasicBlock* initBlock, Value* cell, Value* structureID, uint32_t typeInfoBlob)
    {
        Value* typeInfo = initBlock->appendNew<Const32Value>(m_proc, m_origin, typeInfoBlob);
        initBlock->appendNew<MemoryValue>(m_proc, Store, m_origin, structureID, cell, static_cast<int32_t>(JSCell::structureIDOffset()));
        initBlock->appendNew<MemoryValue>(m_proc, Store, m_origin, typeInfo, cell, static_cast<int32_t>(JSCell::indexingTypeAndMiscOffset()));
    }

    template<typename SlowFunctionType>
    UpsilonValue* emitWasmGCSlowPath(BasicBlock* slowPathBlock, BasicBlock* mergeBlock, Value* instance, uint32_t typeIndex,
        SlowFunctionType slowFunction, Wasm::ExceptionType exnType, Value* extraArg = nullptr)
    {
        Value* slowFunctionAddress = slowPathBlock->appendNew<ConstPtrValue>(m_proc, m_origin, slowFunction);
        Value* typeIndexValue = slowPathBlock->appendNew<Const32Value>(m_proc, m_origin, typeIndex);
        Value* slowResult;
        if (extraArg)
            slowResult = slowPathBlock->appendNew<CCallValue>(m_proc, Int64, m_origin, Effects::forCall(), slowFunctionAddress, instance, typeIndexValue, extraArg);
        else
            slowResult = slowPathBlock->appendNew<CCallValue>(m_proc, Int64, m_origin, Effects::forCall(), slowFunctionAddress, instance, typeIndexValue);

        Value* isNull = slowPathBlock->appendNew<Value>(m_proc, Equal, m_origin, slowResult, slowPathBlock->appendNew<Const64Value>(m_proc, m_origin, JSValue::encode(jsNull())));
        CheckValue* check = slowPathBlock->appendNew<CheckValue>(m_proc, Check, m_origin, isNull);
        check->setGenerator([=](CCallHelpers& jit, const StackmapGenerationParams&) {
            jit.move(CCallHelpers::TrustedImm32(static_cast<uint32_t>(exnType)), GPRInfo::argumentGPR1);
            jit.nearCallThunk(CodeLocationLabel<JITThunkPtrTag>(Wasm::Thunks::singleton().stub(Wasm::throwExceptionFromOMGThunkGenerator).code()));
        });

        UpsilonValue* slowUpsilon = slowPathBlock->appendNew<UpsilonValue>(m_proc, m_origin, slowResult);
        slowPathBlock->setSuccessors(FrequentedBlock(mergeBlock));
        slowPathBlock->appendNew<Value>(m_proc, Jump, m_origin);
        return slowUpsilon;
    }

    Value* wasmArrayPayload(Value* arrayPtr, const Wasm::StorageType& elementType)
    {
        size_t elementSize = elementType.elementSize();
        if (JSWebAssemblyArray::needsV128AlignmentMask(elementType)) {
            return m_insertionSet.insert<Value>(m_index, BitAnd, pointerType(), m_origin,
                m_insertionSet.insert<Value>(m_index, Add, pointerType(), m_origin,
                    arrayPtr, m_insertionSet.insert<ConstPtrValue>(m_index, m_origin, JSWebAssemblyArray::offsetOfData() + 15)),
                m_insertionSet.insert<ConstPtrValue>(m_index, m_origin, static_cast<intptr_t>(-16)));
        }
        return m_insertionSet.insert<Value>(m_index, Add, pointerType(), m_origin, arrayPtr, m_insertionSet.insert<ConstPtrValue>(m_index, m_origin, JSWebAssemblyArray::alignedOffsetOfData(elementSize)));
    }

    Value* wasmArrayIndexedAddress(Value* arrayPtr, const Wasm::StorageType& elementType, Value* indexValue)
    {
        auto* payloadBase = wasmArrayPayload(arrayPtr, elementType);
        size_t elementSize = elementType.elementSize();
        Value* extIndex = m_insertionSet.insert<Value>(m_index, ZExt32, Int64, m_origin, indexValue);
        return m_insertionSet.insert<Value>(m_index, Add, pointerType(), m_origin,
            payloadBase,
            m_insertionSet.insert<Value>(m_index, Mul, pointerType(), m_origin,
                extIndex, m_insertionSet.insert<ConstPtrValue>(m_index, m_origin, elementSize)));
    }
#endif // ENABLE(WEBASSEMBLY)

    UseCountsWithoutUsingInstructions& useCounts()
    {
        if (!m_useCounts)
            m_useCounts.emplace(m_proc);
        return *m_useCounts;
    }

    Procedure& m_proc;
    BlockInsertionSet m_blockInsertionSet;
    InsertionSet m_insertionSet;
    std::optional<UseCountsWithoutUsingInstructions> m_useCounts;
    BasicBlock* m_block;
    unsigned m_index;
    Value* m_value;
    Origin m_origin;
    bool m_changed { false };
};

} // anonymous namespace

bool lowerMacros(Procedure& proc)
{
    PhaseScope phaseScope(proc, "B3::lowerMacros"_s);
    LowerMacros lowerMacros(proc);
    return lowerMacros.run();
}

} // namespace JSC::B3

WTF_ALLOW_UNSAFE_BUFFER_USAGE_END

#endif // ENABLE(B3_JIT)
