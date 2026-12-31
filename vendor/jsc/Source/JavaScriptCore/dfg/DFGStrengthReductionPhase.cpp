/*
 * Copyright (C) 2013-2026 Apple Inc. All rights reserved.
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
#include "DFGStrengthReductionPhase.h"

#if ENABLE(DFG_JIT)

#include "ButterflyInlines.h"
#include "DFGAbstractHeap.h"
#include "DFGClobberize.h"
#include "DFGGraph.h"
#include "DFGInsertionSet.h"
#include "DFGJITCode.h"
#include "DFGPhase.h"
#if USE(BUN_JSC_ADDITIONS)
#include "FFIDFG.h"
#endif
#include "JSBoundFunctionInlines.h"
#include "JSObjectInlines.h"
#include "JSWebAssemblyInstance.h"
#include "MathCommon.h"
#include "NumberPrototype.h"
#include "RegExpCache.h"
#include "RegExpObject.h"
#include "RegExpObjectInlines.h"
#include "StringPrototypeInlines.h"
#include "WasmCallingConvention.h"
#include "WebAssemblyFunction.h"
#include <cstdlib>
#include <wtf/text/StringBuilder.h>

namespace JSC::DFG {

class StrengthReductionPhase : public Phase {
    static constexpr bool verbose = false;
    
public:
    StrengthReductionPhase(Graph& graph)
        : Phase(graph, "strength reduction"_s)
        , m_insertionSet(graph)
    {
    }
    
    bool run()
    {
        ASSERT(m_graph.m_fixpointState == FixpointNotConverged);
        
        m_changed = false;
        
        for (BlockIndex blockIndex = m_graph.numBlocks(); blockIndex--;) {
            m_block = m_graph.block(blockIndex);
            if (!m_block)
                continue;
            for (m_nodeIndex = 0; m_nodeIndex < m_block->size(); ++m_nodeIndex) {
                m_node = m_block->at(m_nodeIndex);
                handleNode();
            }
            m_insertionSet.execute(m_block);
        }
        
        return m_changed;
    }

private:
    NODELETE static bool foldPurifyNaN(Edge& edge)
    {
        if (edge->op() == PurifyNaN) {
            edge = edge->child1();
            return true;
        }
        return false;
    }

    NODELETE static bool foldPurifyNaNOnBinary(Node* node)
    {
        bool result = false;
        if (node->isBinaryUseKind(DoubleRepUse)) {
            result |= foldPurifyNaN(node->child1());
            result |= foldPurifyNaN(node->child2());
        }
        return result;
    }

    NODELETE static bool foldPurifyNaNOnUnary(Node* node)
    {
        if (node->child1().useKind() == DoubleRepUse)
            return foldPurifyNaN(node->child1());
        return false;
    }

    // Only the CPS run, which directly follows BackwardsPropagation, can trust use flags. Later phases,
    // starting with ConstantFolding, insert arithmetic without them, which would look truncatable.
    bool hasBytecodeUseFlags() const
    {
        return m_graph.m_form != SSA;
    }

    bool relaxArithMode(Arith::Mode relaxedMode)
    {
        ASSERT(relaxedMode == Arith::Unchecked || relaxedMode == Arith::CheckOverflow);
        Arith::Mode mode = m_node->arithMode();
        if (mode != Arith::CheckOverflowAndNegativeZero && !(mode == Arith::CheckOverflow && relaxedMode == Arith::Unchecked))
            return false;
        m_node->setArithMode(relaxedMode);
        m_changed = true;
        return true;
    }

    void relaxDivOrModArithMode()
    {
        if (!hasBytecodeUseFlags())
            return;
        bool isInt32Operation = m_node->isBinaryInt32UseKind();
        bool isInt52Operation = m_node->isBinaryUseKind(Int52RepUse);
        if (!isInt32Operation && !isInt52Operation)
            return;

        // Even on integer operands, div and mod can produce fractions, NaN, and -0, so truncation
        // alone does not make an unchecked result correct.
        NodeFlags flags = m_node->arithNodeFlags();
        if ((isInt52Operation || bytecodeCanTruncateInteger(flags)) && bytecodeCanIgnoreNaNAndInfinity(flags) && bytecodeCanIgnoreNegativeZero(flags)) {
            if (relaxArithMode(Arith::Unchecked))
                m_node->clearFlags(NodeMustGenerate);
        } else if (bytecodeCanIgnoreNegativeZero(flags))
            relaxArithMode(Arith::CheckOverflow);
    }

    void handleNode()
    {
        switch (m_node->op()) {
        case Branch:
        case PurifyNaN:
        case ValueToInt32:
        case GlobalIsNaN:
        case NumberIsNaN:
        case GlobalIsFinite:
        case NumberIsFinite:
        case NumberIsSafeInteger:
        case ParseInt:
        case ToIntegerOrInfinity:
        case ToLength:
        case ArithFRound:
        case ArithF16Round:
        case ArithRound:
        case ArithFloor:
        case ArithCeil:
        case ArithTrunc:
        case ArithSign:
        case ArithSqrt:
        case ArithUnary: {
            if (foldPurifyNaNOnUnary(m_node))
                m_changed = true;
            break;
        }

        case DoubleAsInt32: {
            if (hasBytecodeUseFlags() && bytecodeCanIgnoreNegativeZero(m_node->arithNodeFlags()))
                relaxArithMode(Arith::CheckOverflow);
            if (foldPurifyNaNOnUnary(m_node))
                m_changed = true;
            break;
        }

        case ArithAbs: {
            if (hasBytecodeUseFlags() && isInt32(m_node->child1().useKind()) && bytecodeCanTruncateInteger(m_node->arithNodeFlags())) {
                if (relaxArithMode(Arith::Unchecked))
                    m_node->clearFlags(NodeMustGenerate);
            }
            if (foldPurifyNaNOnUnary(m_node))
                m_changed = true;
            break;
        }

        case ArithNegate: {
            if (hasBytecodeUseFlags()) {
                NodeFlags flags = m_node->arithNodeFlags();
                UseKind useKind = m_node->child1().useKind();
                if (isInt32(useKind) && bytecodeCanTruncateInteger(flags)) {
                    if (relaxArithMode(Arith::Unchecked))
                        m_node->clearFlags(NodeMustGenerate);
                } else if ((isInt32(useKind) || useKind == Int52RepUse) && bytecodeCanIgnoreNegativeZero(flags))
                    relaxArithMode(Arith::CheckOverflow);
            }
            if (foldPurifyNaNOnUnary(m_node))
                m_changed = true;
            break;
        }

        case NumberToStringWithRadix: {
            if (m_node->child1().useKind() == DoubleRepUse) {
                if (foldPurifyNaN(m_node->child1()))
                    m_changed = true;
            }
            break;
        }

        case ArithBitOr:
            handleCommutativity();

            if (m_node->child1().useKind() != UntypedUse && m_node->child2()->isInt32Constant() && !m_node->child2()->asInt32()) {
                convertToIdentityOverChild1();
                break;
            }
            break;
            
        case ArithBitXor:
        case ArithBitAnd:
            handleCommutativity();
            break;
            
        case ArithBitLShift:
        case ArithBitRShift:
        case ArithBitURShift:
            if (m_node->child1().useKind() != UntypedUse && m_node->child2()->isInt32Constant() && !(m_node->child2()->asInt32() & 0x1f)) {
                convertToIdentityOverChild1();
                break;
            }
            break;
            
        case UInt32ToNumber:
            if (m_node->child1()->op() == ArithBitURShift
                && m_node->child1()->child2()->isInt32Constant()
                && (m_node->child1()->child2()->asInt32() & 0x1f)
                && m_node->arithMode() != Arith::DoOverflow) {
                m_node->convertToIdentity();
                m_changed = true;
                break;
            }
            if (bytecodeCanTruncateInteger(m_node->arithNodeFlags())) {
                m_node->convertToIdentity();
                m_changed = true;
                break;
            }
            break;
            
        case ArithAdd:
            if (hasBytecodeUseFlags() && m_node->isBinaryInt32UseKind() && bytecodeCanTruncateInteger(m_node->arithNodeFlags())) {
                if (relaxArithMode(Arith::Unchecked))
                    m_node->clearFlags(NodeMustGenerate);
            }
            handleCommutativity();
            if (foldPurifyNaNOnBinary(m_node))
                m_changed = true;

            if (m_node->child2()->isInt32Constant() && !m_node->child2()->asInt32()) {
                convertToIdentityOverChild1();
                break;
            }
            break;
            
        case ValueMul:
        case ValueBitOr:
        case ValueBitAnd:
        case ValueBitXor: {
            if (m_node->binaryUseKind() == HeapBigIntUse)
                handleCommutativity();
            break;
        }

        case ArithMul: {
            if (hasBytecodeUseFlags()) {
                NodeFlags flags = m_node->arithNodeFlags();
                bool canTruncate = bytecodeCanTruncateInteger(flags) && m_graph.mulProductIsExact(m_node);
                if (m_node->isBinaryInt32UseKind() && canTruncate) {
                    if (relaxArithMode(Arith::Unchecked))
                        m_node->clearFlags(NodeMustGenerate);
                } else if ((m_node->isBinaryInt32UseKind() || m_node->isBinaryUseKind(Int52RepUse))
                    && (bytecodeCanIgnoreNegativeZero(flags) || m_node->child1().node() == m_node->child2().node()))
                    relaxArithMode(Arith::CheckOverflow);
            }

            handleCommutativity();
            if (foldPurifyNaNOnBinary(m_node))
                m_changed = true;

            Edge& child2 = m_node->child2();
            if (child2->isNumberConstant() && child2->asNumber() == 2) {
                switch (m_node->binaryUseKind()) {
                case DoubleRepUse:
                    // It is always valuable to get rid of a double multiplication by 2.
                    // We won't have half-register dependencies issues on x86 and we won't have to load the constants.
                    m_insertionSet.insertNode(m_nodeIndex, SpecNone, Check, m_node->origin, m_node->children.justChecks());
                    m_node->setOp(ArithAdd);
                    child2.setNode(m_node->child1().node());
                    m_changed = true;
                    break;
                case Int52RepUse:
                case Int32Use:
                    // For integers, we can only convert compatible modes.
                    // ArithAdd does handle do negative zero check for example.
                    if (m_node->arithMode() == Arith::CheckOverflow || m_node->arithMode() == Arith::Unchecked) {
                        m_insertionSet.insertNode(m_nodeIndex, SpecNone, Check, m_node->origin, m_node->children.justChecks());
                        m_node->setOp(ArithAdd);
                        child2.setNode(m_node->child1().node());
                        m_changed = true;
                    }
                    break;
                default:
                    break;
                }
            }
            break;
        }
        case ArithSub: {
            if (hasBytecodeUseFlags() && m_node->isBinaryInt32UseKind() && bytecodeCanTruncateInteger(m_node->arithNodeFlags())) {
                if (relaxArithMode(Arith::Unchecked))
                    m_node->clearFlags(NodeMustGenerate);
            }

            if (foldPurifyNaNOnBinary(m_node))
                m_changed = true;

            if (m_node->child2()->isInt32Constant()
                && m_node->isBinaryUseKind(Int32Use)) {
                int32_t value = m_node->child2()->asInt32();
                if (value != INT32_MIN) {
                    m_node->setOp(ArithAdd);
                    m_node->child2().setNode(
                        m_insertionSet.insertConstant(
                            m_nodeIndex, m_node->origin, jsNumber(-value)));
                    m_changed = true;
                    break;
                }
            }
            break;
        }

        case ArithPow:
            if (m_node->child1().useKind() == DoubleRepUse) {
                if (foldPurifyNaN(m_node->child1()))
                    m_changed = true;
            }

            if (m_node->child2()->isNumberConstant()) {
                double yOperandValue = m_node->child2()->asNumber();
                if (yOperandValue == 1) {
                    m_insertionSet.insertNode(m_nodeIndex, SpecNone, Check, m_node->origin, m_node->children.justChecks());
                    convertToIdentityOverChild1();
                    m_changed = true;
                } else if (yOperandValue == 2) {
                    m_insertionSet.insertNode(m_nodeIndex, SpecNone, Check, m_node->origin, m_node->children.justChecks());
                    m_node->setOp(ArithMul);
                    m_node->child2() = m_node->child1();
                    m_changed = true;
                }
            }
            break;

        case ArithMod: {
            relaxDivOrModArithMode();

            if (foldPurifyNaNOnBinary(m_node))
                m_changed = true;

            if (m_node->isBinaryInt32UseKind()) {
                if (m_node->child2()->isInt32Constant()) {
                    int32_t const2 = m_node->child2()->asInt32();
                    if (m_node->arithMode() == Arith::CheckOverflow) {
                        if (const2 != 0 && const2 != -1) {
                            m_node->setArithMode(Arith::Unchecked);
                            m_changed = true;
                        }
                    }

                    // On Integers
                    // In: ArithMod(ArithMod(x, const1), const2)
                    // Out: Identity(ArithMod(x, const1))
                    //     if const1 <= const2.
                    if (m_node->child1()->op() == ArithMod
                        && m_node->child1()->binaryUseKind() == Int32Use
                        && m_node->child1()->child2()->isInt32Constant()) {
                        int32_t const1 = m_node->child1()->child2()->asInt32();

                        if (const1 == INT_MIN || const2 == INT_MIN)
                            break; // std::abs(INT_MIN) is undefined.

                        if (std::abs(const1) <= std::abs(const2)) {
                            convertToIdentityOverChild1();
                            break;
                        }
                    }
                }
            }
            break;
        }

        case ArithDiv: {
            relaxDivOrModArithMode();

            if (foldPurifyNaNOnBinary(m_node))
                m_changed = true;

            // Transform
            //    ArithDiv(x, constant)
            // Into
            //    ArithMul(x, 1 / constant)
            // if the operation has the same result.
            if (m_node->isBinaryUseKind(DoubleRepUse)
                && m_node->child2()->isNumberConstant()) {

                if (std::optional<double> reciprocal = safeReciprocalForDivByConst(m_node->child2()->asNumber())) {
                    Node* reciprocalNode = m_insertionSet.insertConstant(m_nodeIndex, m_node->origin, jsDoubleNumber(*reciprocal), DoubleConstant);
                    m_node->setOp(ArithMul);
                    m_node->child2() = Edge(reciprocalNode, DoubleRepUse);
                    m_changed = true;
                    break;
                }
            }
            break;
        }

        case NewTypedArray:
        case NewTypedArrayBuffer: {
            if (!(m_node->flags() & NodeMustGenerate))
                break;
            if (m_node->child1().useKind() != Int32Use && m_node->child1().useKind() != Int52RepUse)
                break;
            if (!m_node->child1()->isAnyIntConstant())
                break;

            // Only a length that cannot throw a RangeError lets an unused allocation be removed.
            int64_t length = m_node->child1()->asAnyInt();
            if (length < 0)
                break;
            size_t elementByteSize = m_node->op() == NewTypedArray ? elementSize(m_node->typedArrayType()) : 1;
            if (static_cast<uint64_t>(length) > MAX_ARRAY_BUFFER_SIZE / elementByteSize)
                break;

            m_node->clearFlags(NodeMustGenerate);
            m_changed = true;
            break;
        }

        case GetUndetachedTypeArrayLength: {
            if (m_node->child1()->op() != NewTypedArray)
                break;

            auto* typedArray = m_node->child1().node();
            if (typedArray->child1().useKind() != UntypedUse)
                break;
            if (typedArray->child1()->op() != NewTypedArrayBuffer)
                break;
            TypedArrayType typedArrayType = typedArray->typedArrayType();
            if (elementSize(typedArrayType) != 1)
                break;

            auto* arrayBuffer = typedArray->child1().node();
            if (arrayBuffer->child1().useKind() != Int32Use)
                break;

            m_changed = true;
            m_insertionSet.insertCheck(m_nodeIndex, m_node->origin, Edge(arrayBuffer->child1().node(), Int32Use));
            m_insertionSet.insertNode(m_nodeIndex, SpecNone, Check, m_node->origin, m_node->children.justChecks());
            m_node->convertToIdentityOn(arrayBuffer->child1().node());
            break;
        }

        case ValueRep:
        case Int52Rep: {
            // This short-circuits circuitous conversions, like ValueRep(Int52Rep(value)).

            if (m_node->op() == ValueRep) {
                if (foldPurifyNaNOnUnary(m_node))
                    m_changed = true;
            }
            
            // The only speculation that we would do beyond validating that we have a type that
            // can be represented a certain way is an Int32 check that would appear on Int52Rep
            // nodes. For now, if we see this and the final type we want is an Int52, we use it
            // as an excuse not to fold. The only thing we would need is a Int52RepInt32Use kind.
            bool hadInt32Check = false;
            if (m_node->op() == Int52Rep) {
                if (m_node->child1().useKind() != Int32Use)
                    break;
                hadInt32Check = true;
            }
            for (Node* node = m_node->child1().node(); ; node = node->child1().node()) {
                if (canonicalResultRepresentation(node->result()) ==
                    canonicalResultRepresentation(m_node->result())) {
                    m_insertionSet.insertCheck(m_graph, m_nodeIndex, m_node);
                    if (hadInt32Check) {
                        // FIXME: Consider adding Int52RepInt32Use or even DoubleRepInt32Use,
                        // which would be super weird. The latter would only arise in some
                        // seriously circuitous conversions.
                        if (canonicalResultRepresentation(node->result()) != NodeResultJS)
                            break;
                        
                        m_insertionSet.insertCheck(
                            m_nodeIndex, m_node->origin, Edge(node, Int32Use));
                    }
                    m_node->child1() = node->defaultEdge();
                    m_node->convertToIdentity();
                    m_changed = true;
                    break;
                }
                
                switch (node->op()) {
                case Int52Rep:
                    if (node->child1().useKind() != Int32Use)
                        break;
                    hadInt32Check = true;
                    continue;
                    
                case ValueRep:
                    continue;
                    
                default:
                    break;
                }
                break;
            }
            break;
        }
            
        case Flush: {
            ASSERT(m_graph.m_form != SSA);

            if (m_graph.willCatchExceptionInMachineFrame(m_node->origin.semantic)) {
                // FIXME: We should be able to relax this:
                // https://bugs.webkit.org/show_bug.cgi?id=150824
                break;
            }
            
            Node* setLocal = nullptr;
            Operand operand = m_node->operand();
            
            for (unsigned i = m_nodeIndex; i--;) {
                Node* node = m_block->at(i);

                if (node->op() == SetLocal && node->operand() == operand) {
                    setLocal = node;
                    break;
                }

                if (accessesOverlap(m_graph, node, AbstractHeap(Stack, operand)))
                    break;

            }
            
            if (!setLocal)
                break;
            
            // The Flush should become a PhantomLocal at this point. This means that we want the
            // local's value during OSR, but we don't care if the value is stored to the stack. CPS
            // rethreading can canonicalize PhantomLocals for us.
            m_node->convertFlushToPhantomLocal();
            m_graph.dethread();
            m_changed = true;
            break;
        }

        // FIXME: we should probably do this in constant folding but this currently relies on OSR exit history:
        // https://bugs.webkit.org/show_bug.cgi?id=154832
        case OverridesHasInstance: {
            if (!m_node->child2().node()->isCellConstant())
                break;

            if (m_node->child2().node()->asCell() != m_graph.globalObjectFor(m_node->origin.semantic)->functionProtoHasInstanceSymbolFunction()) {
                m_graph.convertToConstant(m_node, jsBoolean(true));
                m_changed = true;

            } else if (!m_graph.hasExitSite(m_node->origin.semantic, BadTypeInfoFlags)) {
                // We optimistically assume that we will not see a function that has a custom instanceof operation as they should be rare.
                m_insertionSet.insertNode(m_nodeIndex, SpecNone, CheckTypeInfoFlags, m_node->origin, OpInfo(ImplementsDefaultHasInstance), Edge(m_node->child1().node(), CellUse));
                m_graph.convertToConstant(m_node, jsBoolean(false));
                m_changed = true;
            }

            break;
        }

        // FIXME: We have a lot of string constant-folding rules here. It would be great to
        // move these to the abstract interpreter once AbstractValue can support LazyJSValue.
        // https://bugs.webkit.org/show_bug.cgi?id=155204

        case ValueAdd: {
            if ((m_node->child1()->isConstant() || m_node->child1()->hasLazyJSValue())
                && (m_node->child2()->isConstant() || m_node->child2()->hasLazyJSValue())
                && (!!m_node->child1()->tryGetString() || !!m_node->child2()->tryGetString())) {
                auto tryGetConstantString = [&] (Node* node) -> String {
                    String string = node->tryGetString();
                    if (!string.isNull())
                        return string;
                    if (!node->isConstant())
                        return String();
                    JSValue value = node->constant()->value();
                    if (!value)
                        return String();
                    if (value.isInt32())
                        return String::number(value.asInt32());
                    if (value.isNumber())
                        return String::number(value.asNumber());
                    if (value.isBoolean())
                        return value.asBoolean() ? "true"_s : "false"_s;
                    if (value.isNull())
                        return "null"_s;
                    if (value.isUndefined())
                        return "undefined"_s;
                    return String();
                };

                String leftString = tryGetConstantString(m_node->child1().node());
                if (!leftString)
                    break;
                String rightString = tryGetConstantString(m_node->child2().node());
                if (!rightString)
                    break;
                if (leftString.length() + rightString.length() > LazyJSValue::ginormousStringLength)
                    break;

                StringBuilder builder;
                builder.append(leftString);
                builder.append(rightString);
                convertToLazyJSValue(m_node, LazyJSValue::newString(m_graph, builder.toString()));
                m_changed = true;
                break;
            }

            if (m_node->binaryUseKind() == HeapBigIntUse)
                handleCommutativity();

            break;
        }

        case MakeRope:
        case MakeAtomString:
        case StrCat: {
            // Constant folding.
            String string0 = m_node->child1()->tryGetString();
            if (!string0) {
                if (m_node->child2() && m_node->child3()) {
                    String string1 = m_node->child2()->tryGetString();
                    if (!string1)
                        break;
                    String string2 = m_node->child3()->tryGetString();
                    if (!string2)
                        break;
                    if (string1.length() + string2.length() > LazyJSValue::ginormousStringLength)
                        break;

                    StringBuilder builder(OverflowPolicy::RecordOverflow);
                    builder.append(string1);
                    builder.append(string2);
                    if (!builder.hasOverflowed()) [[likely]] {
                        auto* constant = insertLazyJSConstant(m_node->origin, LazyJSValue::newString(m_graph, builder.toString()));
                        m_node->child2().setNode(constant);
                        m_node->child3() = Edge();
                        m_changed = true;
                    }
                }
                break;
            }

            if (!m_node->child2()) {
                ASSERT(!m_node->child3());
                if (m_node->op() != MakeAtomString || string0.impl()->isAtom()) {
                    m_insertionSet.insertCheck(m_graph, m_nodeIndex, m_node);
                    m_node->convertToIdentityOn(m_node->child1().node());
                } else
                    convertToLazyJSValue(m_node, LazyJSValue::newString(m_graph, string0));
                m_changed = true;
                break;
            }

            String string1 = m_node->child2()->tryGetString();
            if (!string1)
                break;
            if (string0.length() + string1.length() > LazyJSValue::ginormousStringLength)
                break;

            StringBuilder builder(OverflowPolicy::RecordOverflow);
            builder.append(string0);
            builder.append(string1);
            if (!m_node->child3()) {
                if (!builder.hasOverflowed()) [[likely]] {
                    convertToLazyJSValue(m_node, LazyJSValue::newString(m_graph, builder.toString()));
                    m_changed = true;
                }
                break;
            }

            String string2 = m_node->child3()->tryGetString();
            if (!string2 || builder.length() + string2.length() > LazyJSValue::ginormousStringLength) {
                if (!builder.hasOverflowed()) [[likely]] {
                    auto* constant = insertLazyJSConstant(m_node->origin, LazyJSValue::newString(m_graph, builder.toString()));
                    m_node->child1().setNode(constant);
                    m_node->child2() = m_node->child3();
                    m_node->child3() = Edge();
                    m_changed = true;
                }
                break;
            }

            builder.append(string2);
            if (!builder.hasOverflowed()) [[likely]] {
                convertToLazyJSValue(m_node, LazyJSValue::newString(m_graph, builder.toString()));
                m_changed = true;
            }
            break;
        }

        case ToString:
        case CallStringConstructor: {
            Edge& child1 = m_node->child1();
            switch (child1.useKind()) {
            case Int32Use:
            case Int52RepUse:
            case DoubleRepUse: {
                if (child1->hasConstant()) {
                    JSValue value = child1->constant()->value();
                    if (value) {
                        String result;
                        if (value.isInt32())
                            result = String::number(value.asInt32());
                        else if (value.isNumber())
                            result = String::number(value.asNumber());

                        if (!result.isNull()) {
                            convertToLazyJSValue(m_node, LazyJSValue::newString(m_graph, result));
                            m_changed = true;
                        }
                    }
                }
                break;
            }
            case StringOrOtherUse: {
                if (child1->hasConstant()) {
                    if (JSValue value = child1->constant()->value()) {
                        if (value.isUndefinedOrNull()) {
                            m_graph.convertToConstant(m_node, value.isUndefined() ? vm().smallStrings.undefinedString() : vm().smallStrings.nullString());
                            m_changed = true;
                            break;
                        }
                        if (value.isString()) {
                            m_graph.convertToConstant(m_node, value);
                            m_changed = true;
                            break;
                        }
                    }
                } else if (child1->hasLazyJSValue()) {
                    m_node->convertToIdentityOn(child1.node());
                    m_changed = true;
                    break;
                }
                break;
            }

            case StringObjectUse:
            case StringOrStringObjectUse: {
                if (child1->op() == NewStringObject && child1->child1().useKind() == KnownStringUse) {
                    m_node->convertToIdentityOn(child1->child1().node());
                    m_changed = true;
                }
                break;
            }

            case KnownPrimitiveUse:
                break;

            default:
                break;
            }
            break;
        }

        case NumberToStringWithValidRadixConstant: {
            Edge& child1 = m_node->child1();
            if (child1->hasConstant()) {
                JSValue value = child1->constant()->value();
                if (value && value.isNumber()) {
                    String result = toStringWithRadix(value.asNumber(), m_node->validRadixConstant());
                    convertToLazyJSValue(m_node, LazyJSValue::newString(m_graph, result));
                    m_changed = true;
                }
            }
            break;
        }

        case GetArrayLength: {
            if (m_node->arrayMode().type() == Array::Generic || m_node->arrayMode().type() == Array::String) {
                String string = m_node->child1()->tryGetString(StringImpl::MaxLength);
                if (!!string) {
                    m_graph.convertToConstant(m_node, jsNumber(string.length()));
                    m_changed = true;
                    break;
                }

                if (JSString* jsString = m_node->child1()->dynamicCastConstant<JSString*>()) {
                    m_graph.convertToConstant(m_node, jsNumber(jsString->length()));
                    m_changed = true;
                    break;
                }
            }
            if (m_node->arrayMode().type() == Array::String) {
                while (m_node->child1()->op() == ResolveRope) {
                    m_node->child1().setNode(m_node->child1()->child1().node());
                    m_changed = true;
                }
                break;
            }
            break;
        }

        case GetGlobalObject: {
            if (JSObject* object = m_node->child1()->dynamicCastConstant<JSObject*>()) {
                if (JSGlobalObject* globalObject = object->realmMayBeNull()) {
                    m_graph.convertToConstant(m_node, globalObject);
                    m_changed = true;
                }
                break;
            }
            break;
        }

        case NewRegExpUntyped: {
            if (m_node->child1().useKind() != StringUse || m_node->child2().useKind() != StringUse)
                break;

            String pattern = m_node->child1()->tryGetString();
            if (!pattern)
                break;

            String flagsString = m_node->child2()->tryGetString();
            if (!flagsString)
                break;

            auto flags = Yarr::parseFlags(flagsString);
            if (!flags)
                break;

            // NewRegExp node does not have an explicit structure, so don't reduce cross-realm RegExp.
            if (m_node->structure().get() != m_graph.globalObjectFor(m_node->origin.semantic)->regExpStructure())
                break;

            auto* regExp = vm().regExpCache()->lookup(vm(), pattern, flags.value());
            if (!regExp)
                break;

            if (!regExp->isValid())
                break;

            m_node->convertToNewRegExp(m_graph.freezeStrong(regExp), m_insertionSet.insertConstantForUse(m_nodeIndex, m_node->origin, jsNumber(0), UntypedUse));
            m_changed = true;
            break;
        }

        case RegExpSearch:
        case RegExpExec:
        case RegExpTest:
        case RegExpMatchFast:
        case RegExpExecNonGlobalOrSticky: {
            JSGlobalObject* globalObject = m_node->child1()->dynamicCastConstant<JSGlobalObject*>();
            if (!globalObject) {
                dataLogLnIf(verbose, "Giving up because no global object.");
                break;
            }

            if (globalObject->isHavingABadTime()) {
                dataLogLnIf(verbose, "Giving up because bad time.");
                break;
            }

            if (m_graph.m_plan.isUnlinked() && globalObject != m_graph.globalObjectFor(m_node->origin.semantic)) {
                dataLogLnIf(verbose, "Giving up because unlinked DFG requires globalObject is the same to the node's origin.");
                break;
            }

            Node* regExpObjectNode = nullptr;
            RegExp* regExp = nullptr;
            JSGlobalObject* regExpRealm = nullptr;
            bool regExpObjectNodeIsConstant = false;
            if (m_node->op() == RegExpExec || m_node->op() == RegExpTest || m_node->op() == RegExpMatchFast || m_node->op() == RegExpSearch) {
                regExpObjectNode = m_node->child2().node();
                if (RegExpObject* regExpObject = regExpObjectNode->dynamicCastConstant<RegExpObject*>()) {
                    JSGlobalObject* globalObject = regExpObject->realm();
                    if (globalObject->isRegExpRecompiled()) {
                        dataLogLnIf(verbose, "Giving up because RegExp recompile happens.");
                        break;
                    }
                    m_graph.watchpoints().addLazily(globalObject->regExpRecompiledWatchpointSet());
                    regExp = regExpObject->regExp();
                    regExpRealm = globalObject;
                    regExpObjectNodeIsConstant = true;
                } else if (regExpObjectNode->op() == NewRegExp) {
                    JSGlobalObject* globalObject = m_graph.globalObjectFor(regExpObjectNode->origin.semantic);
                    if (globalObject->isRegExpRecompiled()) {
                        dataLogLnIf(verbose, "Giving up because RegExp recompile happens.");
                        break;
                    }
                    m_graph.watchpoints().addLazily(globalObject->regExpRecompiledWatchpointSet());
                    regExp = regExpObjectNode->castOperand<RegExp*>();
                    regExpRealm = globalObject;
                } else {
                    dataLogLnIf(verbose, "Giving up because the regexp is unknown.");
                    break;
                }
            } else
                regExp = m_node->castOperand<RegExp*>();

            if (m_node->op() == RegExpMatchFast) {
                if (regExp->global()) {
                    if (regExp->sticky())
                        break;
                    if (m_node->child3().useKind() != StringUse)
                        break;
                    NodeOrigin origin = m_node->origin;
                    m_insertionSet.insertNode(
                        m_nodeIndex, SpecNone, Check, origin, m_node->children.justChecks());
                    m_insertionSet.insertNode(
                        m_nodeIndex, SpecNone, SetRegExpObjectLastIndex, origin,
                        OpInfo(false),
                        Edge(regExpObjectNode, RegExpObjectUse),
                        m_insertionSet.insertConstantForUse(
                            m_nodeIndex, origin, jsNumber(0), UntypedUse));
                    origin = origin.withInvalidExit();
                    m_node->convertToRegExpMatchFastGlobalWithoutChecks(m_graph.freeze(regExp));
                    m_node->origin = origin;
                    m_changed = true;
                    break;
                }

                m_node->setOp(RegExpExec);
                m_changed = true;
                // Continue performing strength reduction onto RegExpExec node.
            }

            ASSERT(m_node->op() != RegExpMatchFast);

            bool needLastIndexTypeCheck = false;
            bool stickyRuntimeLastIndex = false;
            auto insertLastIndexTypeCheckIfNecessary = [&](NodeOrigin origin) {
                if (needLastIndexTypeCheck) {
                    ASSERT(m_node->op() != RegExpExecNonGlobalOrSticky);
                    Node* lastIndex = m_insertionSet.insertNode(m_nodeIndex, SpecNone, GetRegExpObjectLastIndex, origin, Edge(regExpObjectNode, RegExpObjectUse));
                    m_insertionSet.insertNode(m_nodeIndex, SpecNone, Check, origin, Edge(lastIndex, Int32Use));
                }
            };

            unsigned lastIndex = UINT_MAX;
            if (m_node->op() != RegExpExecNonGlobalOrSticky) {
                // This will only work if we can prove what the value of lastIndex is. To do this
                // safely, we need to execute the insertion set so that we see any previous strength
                // reductions. This is needed for soundness since otherwise the effectfulness of any
                // previous strength reductions would be invisible to us.
                ASSERT(regExpObjectNode);
                executeInsertionSet();
                for (unsigned otherNodeIndex = m_nodeIndex; otherNodeIndex--;) {
                    Node* otherNode = m_block->at(otherNodeIndex);
                    if (otherNode == regExpObjectNode) {
                        if (regExpObjectNodeIsConstant)
                            break;
                        // NewRegExp's child1 is the initial lastIndex. Bytecode emits it as 0, but
                        // ObjectAllocationSinking materializes it with the tracked lastIndex value.
                        ASSERT(regExpObjectNode->op() == NewRegExp);
                        if (regExpObjectNode->child1()->isInt32Constant() && regExpObjectNode->child1()->asInt32() >= 0)
                            lastIndex = regExpObjectNode->child1()->asUInt32();
                        break;
                    }
                    if (otherNode->op() == SetRegExpObjectLastIndex
                        && otherNode->child1() == regExpObjectNode
                        && otherNode->child2()->isInt32Constant()
                        && otherNode->child2()->asInt32() >= 0) {
                        lastIndex = otherNode->child2()->asUInt32();
                        break;
                    }
                    if (writesOverlap(m_graph, otherNode, RegExpObject_lastIndex))
                        break;
                }
                if (lastIndex == UINT_MAX) {
                    // We cannot statically prove lastIndex. But still there is a chance.
                    // If RegExp is not global and not sticky, then only thing we care is ToIntegerOrInfinity(regExp.lastIndex).
                    // Thus, we can emit Int32Use check to protect further when conversion happens.
                    if (regExp->global()) {
                        dataLogLnIf(verbose, "Giving up because the last index is not known.");
                        break;
                    }

                    if (regExp->sticky()) {
                        // Sticky (non-global) RegExpExec does not need to prove its value here.
                        if (m_node->op() != RegExpExec) {
                            dataLogLnIf(verbose, "Giving up because the last index is not known.");
                            break;
                        }
                        stickyRuntimeLastIndex = true;
                    }

                    if (m_graph.hasExitSite(m_node->origin.semantic, BadType)) {
                        dataLogLnIf(verbose, "Giving up because the last index type check may fail.");
                        break;
                    }

                    if (RegExpObject* object = regExpObjectNode->dynamicCastConstant<RegExpObject*>()) {
                        if (!object->getLastIndex().isInt32()) {
                            dataLogLnIf(verbose, "Giving up because the constant RegExpObject's lastIndex is not Int32 already.");
                            break;
                        }
                    }

                    needLastIndexTypeCheck = true;
                }
            }

            if (!regExp->globalOrSticky() || m_node->op() == RegExpSearch)
                lastIndex = 0;

            auto foldToConstant = [&] {
                Node* stringNode = nullptr;
                if (m_node->op() == RegExpExecNonGlobalOrSticky)
                    stringNode = m_node->child2().node();
                else
                    stringNode = m_node->child3().node();

                // NOTE: This mostly already protects us from having the compiler execute a regexp
                // operation on a ginormous string by preventing us from getting our hands on ginormous
                // strings in the first place.
                String string = stringNode->tryGetString();
                if (!string) {
                    dataLogLnIf(verbose, "Giving up because the string is unknown.");
                    return false;
                }

                FrozenValue* regExpFrozenValue = m_graph.freeze(regExp);

                // Refuse to do things with regular expressions that have a ginormous number of
                // subpatterns.
                unsigned ginormousNumberOfSubPatterns = 1000;
                if (regExp->numSubpatterns() > ginormousNumberOfSubPatterns) {
                    dataLogLnIf(verbose, "Giving up because of pattern limit.");
                    return false;
                }

                if ((m_node->op() == RegExpExec || m_node->op() == RegExpExecNonGlobalOrSticky)) {
                    if (regExp->hasNamedCaptures()) {
                        // FIXME: https://bugs.webkit.org/show_bug.cgi?id=176464
                        // Implement strength reduction optimization for named capture groups.
                        dataLogLnIf(verbose, "Giving up because of named capture groups.");
                        return false;
                    }

                    if (regExp->hasIndices()) {
                        // FIXME: https://bugs.webkit.org/show_bug.cgi?id=220930
                        // Implement strength reduction optimization for RegExp with match indices.
                        dataLogLnIf(verbose, "Giving up because of match indices.");
                        return false;
                    }
                }

                m_graph.watchpoints().addLazily(globalObject->havingABadTimeWatchpointSet());

                Structure* structure = globalObject->regExpMatchesArrayStructure();
                if (structure->indexingType() != ArrayWithContiguous) {
                    // This is further protection against a race with haveABadTime.
                    dataLogLnIf(verbose, "Giving up because the structure has the wrong indexing type.");
                    return false;
                }
                m_graph.registerStructure(structure);

                FrozenValue* globalObjectFrozenValue = m_graph.freeze(globalObject);

                MatchResult result;
                Vector<int> ovector(regExp->offsetVectorSize());
                // We have to call the kind of match function that the main thread would have called.
                // Otherwise, we might not have the desired Yarr code compiled, and the match will fail.
                if (m_node->op() == RegExpExec || m_node->op() == RegExpExecNonGlobalOrSticky) {
                    int position;
                    if (!regExp->matchConcurrently(vm(), string, lastIndex, position, ovector.mutableSpan())) {
                        dataLogLnIf(verbose, "Giving up because match failed.");
                        return false;
                    }
                    result.start = position;
                    result.end = ovector[1];
                } else {
                    if (!regExp->matchConcurrently(vm(), string, lastIndex, result)) {
                        dataLogLnIf(verbose, "Giving up because match failed.");
                        return false;
                    }
                }

                // We've constant-folded the regexp. Now we're committed to replacing RegExpExec/Test.

                m_changed = true;

                bool wasSearch = m_node->op() == RegExpSearch;
                NodeOrigin origin = m_node->origin;

                m_insertionSet.insertNode(m_nodeIndex, SpecNone, Check, origin, m_node->children.justChecks());
                insertLastIndexTypeCheckIfNecessary(origin);

                if (m_node->op() == RegExpExec || m_node->op() == RegExpExecNonGlobalOrSticky) {
                    if (result) {
                        RegisteredStructureSet* structureSet = m_graph.addStructureSet(structure);

                        // Create an array modeling the JS array that we will try to allocate. This is
                        // basically createRegExpMatchesArray but over C++ strings instead of JSStrings.
                        Vector<String> resultArray;
                        resultArray.append(string.substring(result.start, result.end - result.start));
                        for (unsigned i = 1; i <= regExp->numSubpatterns(); ++i) {
                            int start = ovector[2 * i];
                            int end = ovector[2 * i + 1];
                            if (start >= 0 && end >= start)
                                resultArray.append(string.substring(start, end - start));
                            else
                                resultArray.append(String());
                        }

                        unsigned publicLength = resultArray.size();
                        unsigned vectorLength =
                            Butterfly::optimalContiguousVectorLength(structure, publicLength);

                        UniquedStringImpl* indexUID = Identifiers::indexAtom().impl();
                        UniquedStringImpl* inputUID = Identifiers::inputAtom().impl();
                        UniquedStringImpl* groupsUID = Identifiers::groupsAtom().impl();
                        unsigned indexIndex = m_graph.identifiers().ensure(indexUID);
                        unsigned inputIndex = m_graph.identifiers().ensure(inputUID);
                        unsigned groupsIndex = m_graph.identifiers().ensure(groupsUID);

                        unsigned firstChild = m_graph.m_varArgChildren.size();
                        m_graph.m_varArgChildren.append(
                            m_insertionSet.insertConstantForUse(
                                m_nodeIndex, origin, structure, KnownCellUse));
                        ObjectMaterializationData* data = m_graph.m_objectMaterializationData.add();

                        m_graph.m_varArgChildren.append(
                            m_insertionSet.insertConstantForUse(
                                m_nodeIndex, origin, jsNumber(publicLength), KnownInt32Use));
                        data->m_properties.append(PublicLengthPLoc);

                        m_graph.m_varArgChildren.append(
                            m_insertionSet.insertConstantForUse(
                                m_nodeIndex, origin, jsNumber(vectorLength), KnownInt32Use));
                        data->m_properties.append(VectorLengthPLoc);

                        m_graph.m_varArgChildren.append(
                            m_insertionSet.insertConstantForUse(
                                m_nodeIndex, origin, jsNumber(result.start), UntypedUse));
                        data->m_properties.append(
                            PromotedLocationDescriptor(NamedPropertyPLoc, indexIndex));

                        m_graph.m_varArgChildren.append(Edge(stringNode, UntypedUse));
                        data->m_properties.append(
                            PromotedLocationDescriptor(NamedPropertyPLoc, inputIndex));

                        // FIXME: https://bugs.webkit.org/show_bug.cgi?id=176464
                        // Implement strength reduction optimization for named capture groups.
                        m_graph.m_varArgChildren.append(
                            m_insertionSet.insertConstantForUse(
                                m_nodeIndex, origin, jsUndefined(), UntypedUse));
                        data->m_properties.append(
                            PromotedLocationDescriptor(NamedPropertyPLoc, groupsIndex));

                        auto materializeString = [&] (const String& string) -> Node* {
                            if (string.isNull()) {
                                return m_insertionSet.insertConstant(
                                    m_nodeIndex, origin, jsUndefined());
                            }
                            return insertLazyJSConstant(origin, LazyJSValue::newString(m_graph, string));
                        };

                        for (unsigned i = 0; i < resultArray.size(); ++i) {
                            Node* node = materializeString(resultArray[i]);
                            m_graph.m_varArgChildren.append(Edge(node, UntypedUse));
                            data->m_properties.append(
                                PromotedLocationDescriptor(IndexedPropertyPLoc, i));
                        }

                        Node* resultNode = m_insertionSet.insertNode(
                            m_nodeIndex, SpecArray, Node::VarArg, MaterializeNewObject, origin,
                            OpInfo(structureSet), OpInfo(data), firstChild,
                            m_graph.m_varArgChildren.size() - firstChild);

                        m_node->convertToIdentityOn(resultNode);
                    } else
                        m_graph.convertToConstant(m_node, jsNull());
                } else if (m_node->op() == RegExpTest)
                    m_graph.convertToConstant(m_node, jsBoolean(!!result));
                else {
                    ASSERT(m_node->op() == RegExpSearch);
                    int32_t searchResult = result ? result.start : -1;
                    m_graph.convertToConstant(m_node, jsNumber(searchResult));
                }

                // Whether it's Exec or Test, we need to tell the globalObject and RegExpObject what's up.
                // Because SetRegExpObjectLastIndex may exit and it clobbers exit state, we do that
                // first.

                if (wasSearch) {
                    ASSERT(regExpObjectNode);
                    ASSERT(regExpRealm);
                    WatchpointSet& lastIndexWritableWatchpointSet = regExpRealm->regExpLastIndexWritableWatchpointSet();
                    if (lastIndexWritableWatchpointSet.isStillValid())
                        m_graph.watchpoints().addLazily(lastIndexWritableWatchpointSet);
                    else {
                        // The watchpoint has already fired, so guard at runtime instead: storing
                        // lastIndex back to itself is a no-op when it is writable, and exits when
                        // it is not, so that @@search throws the TypeError the spec requires.
                        Node* lastIndexNode = m_insertionSet.insertNode(
                            m_nodeIndex, SpecNone, GetRegExpObjectLastIndex, origin,
                            Edge(regExpObjectNode, RegExpObjectUse));
                        m_insertionSet.insertNode(
                            m_nodeIndex, SpecNone, SetRegExpObjectLastIndex, origin,
                            OpInfo(false),
                            Edge(regExpObjectNode, RegExpObjectUse),
                            Edge(lastIndexNode, UntypedUse));

                        origin = origin.withInvalidExit();
                    }
                } else if (regExp->globalOrSticky()) {
                    ASSERT(regExpObjectNode);
                    m_insertionSet.insertNode(
                        m_nodeIndex, SpecNone, SetRegExpObjectLastIndex, origin,
                        OpInfo(false),
                        Edge(regExpObjectNode, RegExpObjectUse),
                        m_insertionSet.insertConstantForUse(
                            m_nodeIndex, origin, jsNumber(result ? result.end : 0), UntypedUse));

                    origin = origin.withInvalidExit();
                }

                if (result) {
                    unsigned firstChild = m_graph.m_varArgChildren.size();
                    m_graph.m_varArgChildren.append(
                        m_insertionSet.insertConstantForUse(
                            m_nodeIndex, origin, globalObjectFrozenValue, KnownCellUse));
                    m_graph.m_varArgChildren.append(
                        m_insertionSet.insertConstantForUse(
                            m_nodeIndex, origin, regExpFrozenValue, KnownCellUse));
                    m_graph.m_varArgChildren.append(Edge(stringNode, KnownCellUse));
                    m_graph.m_varArgChildren.append(
                        m_insertionSet.insertConstantForUse(
                            m_nodeIndex, origin, jsNumber(result.start), KnownInt32Use));
                    m_graph.m_varArgChildren.append(
                        m_insertionSet.insertConstantForUse(
                            m_nodeIndex, origin, jsNumber(result.end), KnownInt32Use));
                    m_insertionSet.insertNode(
                        m_nodeIndex, SpecNone, Node::VarArg, RecordRegExpCachedResult, origin,
                        OpInfo(), OpInfo(), firstChild, m_graph.m_varArgChildren.size() - firstChild);

                    origin = origin.withInvalidExit();
                }

                m_node->origin = origin;
                return true;
            };

            auto convertTestToTestInline = [&] {
                if (m_node->op() != RegExpTest)
                    return false;

                if (regExp->globalOrSticky())
                    return false;

                auto jitCodeBlock = regExp->getRegExpJITCodeBlock();
                if (!jitCodeBlock)
                    return false;

                auto inlineCodeStats8Bit = jitCodeBlock->get8BitInlineStats();

                if (!inlineCodeStats8Bit.canInline())
                    return false;

                unsigned codeSize = inlineCodeStats8Bit.codeSize();

                if (codeSize > Options::maximumRegExpTestInlineCodesize())
                    return false;

                unsigned alignedFrameSize = WTF::roundUpToMultipleOf<stackAlignmentBytes()>(inlineCodeStats8Bit.stackSize());

                if (alignedFrameSize)
                    m_graph.m_parameterSlots = std::max<unsigned>(m_graph.m_parameterSlots, alignedFrameSize / sizeof(Register));

                NodeOrigin origin = m_node->origin;
                m_insertionSet.insertNode(m_nodeIndex, SpecNone, Check, origin, m_node->children.justChecks());
                insertLastIndexTypeCheckIfNecessary(origin);
                m_node->convertToRegExpTestInline(m_graph.freeze(globalObject), m_graph.freeze(regExp));
                m_changed = true;
                return true;
            };

            auto convertToStatic = [&] {
                if (m_node->op() != RegExpExec)
                    return false;
                if (regExp->globalOrSticky())
                    return false;
                if (m_node->child3().useKind() != StringUse)
                    return false;

                NodeOrigin origin = m_node->origin;
                m_insertionSet.insertNode(m_nodeIndex, SpecNone, Check, origin, m_node->children.justChecks());
                insertLastIndexTypeCheckIfNecessary(origin);
                m_node->convertToRegExpExecNonGlobalOrStickyWithoutChecks(m_graph.freeze(regExp));
                m_changed = true;
                return true;
            };

            auto convertToSticky = [&] {
                if (m_node->op() != RegExpExec)
                    return false;
                if (!regExp->sticky() || regExp->global())
                    return false;
                if (m_node->child3().useKind() != StringUse)
                    return false;

                NodeOrigin origin = m_node->origin;
                m_insertionSet.insertNode(m_nodeIndex, SpecNone, Check, origin, m_node->children.justChecks());
                insertLastIndexTypeCheckIfNecessary(origin);
                m_node->convertToRegExpExecStickyWithoutChecks(m_graph.freeze(regExp));
                m_changed = true;
                return true;
            };

            if (!stickyRuntimeLastIndex) {
                if (foldToConstant())
                    break;
            }

            if (convertTestToTestInline())
                break;

            if (convertToStatic())
                break;

            if (convertToSticky())
                break;

            break;
        }

        case StringReplace:
        case StringReplaceAll:
        case StringReplaceRegExp: {
            Node* stringNode = m_node->child1().node();
            String string = stringNode->tryGetString();
            if (!string)
                break;

            String replace = m_node->child3()->tryGetString();
            if (!replace)
                break;

            Node* regExpObjectNode = m_node->child2().node();
            RegExp* regExp;
            // (A sticky non-global RegExp replaces at its runtime lastIndex and updates it; not folded, see below.)
            if (RegExpObject* regExpObject = regExpObjectNode->dynamicCastConstant<RegExpObject*>()) {
                JSGlobalObject* globalObject = regExpObject->realm();
                if (m_graph.m_plan.isUnlinked() && globalObject != m_graph.globalObjectFor(m_node->origin.semantic)) {
                    dataLogLnIf(verbose, "Giving up because unlinked DFG requires globalObject is the same to the node's origin.");
                    break;
                }
                if (globalObject->isRegExpRecompiled()) {
                    dataLogLnIf(verbose, "Giving up because RegExp recompile happens.");
                    break;
                }
                m_graph.watchpoints().addLazily(globalObject->regExpRecompiledWatchpointSet());
                regExp = regExpObject->regExp();
            } else if (regExpObjectNode->op() == NewRegExp) {
                JSGlobalObject* globalObject = m_graph.globalObjectFor(regExpObjectNode->origin.semantic);
                if (m_graph.m_plan.isUnlinked() && globalObject != m_graph.globalObjectFor(m_node->origin.semantic)) {
                    dataLogLnIf(verbose, "Giving up because unlinked DFG requires globalObject is the same to the node's origin.");
                    break;
                }
                if (globalObject->isRegExpRecompiled()) {
                    dataLogLnIf(verbose, "Giving up because RegExp recompile happens.");
                    break;
                }
                m_graph.watchpoints().addLazily(globalObject->regExpRecompiledWatchpointSet());
                regExp = regExpObjectNode->castOperand<RegExp*>();
            } else {
                dataLogLnIf(verbose, "Giving up because the regexp is unknown.");
                break;
            }

            if (regExp->sticky() && !regExp->global()) {
                dataLogLnIf(verbose, "Giving up because a sticky non-global RegExp depends on and updates lastIndex.");
                break;
            }

            StringBuilder builder(OverflowPolicy::RecordOverflow);

            unsigned lastIndex = 0;
            unsigned startPosition = 0;
            bool ok = true;
            do {
                MatchResult result;
                Vector<int> ovector(regExp->offsetVectorSize());
                // Model which version of match() is called by the main thread.
                if (replace.isEmpty() && regExp->global()) {
                    if (!regExp->matchConcurrently(vm(), string, startPosition, result)) {
                        ok = false;
                        break;
                    }
                } else {
                    int position;
                    if (!regExp->matchConcurrently(vm(), string, startPosition, position, ovector.mutableSpan())) {
                        ok = false;
                        break;
                    }

                    result.start = position;
                    result.end = ovector[1];
                }
                
                if (!result)
                    break;

                unsigned replLen = replace.length();
                if (lastIndex < result.start || replLen) {
                    builder.appendSubstring(string, lastIndex, result.start - lastIndex);
                    if (replLen)
                        substituteBackreferences(builder, replace.impl(), string, ovector.span().data(), regExp);
                }

                lastIndex = result.end;
                startPosition = lastIndex;

                // special case of empty match: advance exactly as the runtime loops
                // this models do (a whole surrogate pair for /u, /v).
                if (result.empty()) {
                    startPosition = advanceStringIndex(StringView(string), string.length(), result.end, regExp->eitherUnicode());
                    if (startPosition > string.length())
                        break;
                }
            } while (regExp->global());
            if (!ok)
                break;

            bool isUnchanged = !lastIndex && builder.isEmpty();
            if (!isUnchanged) {
                builder.appendSubstring(string, lastIndex);
                if (builder.hasOverflowed() || builder.length() > LazyJSValue::ginormousStringLength) [[unlikely]]
                    break;
            }

            // We are committed at this point.
            m_changed = true;

            NodeOrigin origin = m_node->origin;

            m_insertionSet.insertNode(
                m_nodeIndex, SpecNone, Check, origin, m_node->children.justChecks());

            if (regExp->global()) {
                m_insertionSet.insertNode(
                    m_nodeIndex, SpecNone, SetRegExpObjectLastIndex, origin,
                    OpInfo(false),
                    Edge(regExpObjectNode, RegExpObjectUse),
                    m_insertionSet.insertConstantForUse(
                        m_nodeIndex, origin, jsNumber(0), UntypedUse));
                
                origin = origin.withInvalidExit();
            }

            if (isUnchanged)
                m_node->convertToIdentityOn(stringNode);
            else
                m_node->convertToLazyJSConstant(m_graph, LazyJSValue::newString(m_graph, builder.toString()));

            m_node->origin = origin;
            break;
        }

        case StringReplaceString: {
            Node* stringNode = m_node->child1().node();
            String string = stringNode->tryGetString();
            if (!string)
                break;

            String searchString = m_node->child2()->tryGetString();
            if (!searchString)
                break;

            String replace = m_node->child3()->tryGetString();
            if (!replace)
                break;

            size_t matchStart = string.find(searchString);
            if (matchStart == notFound) {
                m_changed = true;
                m_insertionSet.insertNode(m_nodeIndex, SpecNone, Check, m_node->origin, m_node->children.justChecks());
                m_node->convertToIdentityOn(stringNode);
                break;
            }

            size_t searchStringLength = searchString.length();
            size_t matchEnd = matchStart + searchStringLength;
            String result = tryMakeReplacedString<StringReplaceSubstitutions::Yes>(string.impl(), replace.impl(), matchStart, matchEnd);
            if (!result || result.length() > LazyJSValue::ginormousStringLength) [[unlikely]]
                break;

            m_changed = true;
            m_insertionSet.insertNode(m_nodeIndex, SpecNone, Check, m_node->origin, m_node->children.justChecks());
            m_node->convertToLazyJSConstant(m_graph, LazyJSValue::newString(m_graph, WTF::move(result)));
            break;
        }

        case StringSubstring:
        case StringSlice: {
            Node* stringNode = m_node->child1().node();

            if (!m_node->child2()->isInt32Constant())
                break;

            int32_t startValue = m_node->child2()->asInt32();
            std::optional<int32_t> endValue;
            if (m_node->child3()) {
                if (!m_node->child3()->isInt32Constant())
                    break;
                endValue = m_node->child3()->asInt32();
                if (endValue.value() == startValue) {
                    // Regardless of whatever the string is, it generates empty string (Even if both are negative index).
                    m_changed = true;
                    m_insertionSet.insertNode(m_nodeIndex, SpecNone, Check, m_node->origin, m_node->children.justChecks());
                    m_node->convertToLazyJSConstant(m_graph, LazyJSValue::newString(m_graph, emptyString()));
                    break;
                }
            }

            String string = stringNode->tryGetString();
            if (!string)
                break;

            int32_t length = string.length();
            int32_t start = 0;
            int32_t end = 0;
            if (m_node->op() == StringSubstring)
                std::tie(start, end) = extractSubstringOffsets(length, startValue, endValue);
            else
                std::tie(start, end) = extractSliceOffsets(length, startValue, endValue);

            m_changed = true;
            m_insertionSet.insertNode(m_nodeIndex, SpecNone, Check, m_node->origin, m_node->children.justChecks());
            if (!start && end == length) {
                m_node->convertToIdentityOn(stringNode);
                break;
            }
            m_node->convertToLazyJSConstant(m_graph, LazyJSValue::newString(m_graph, string.substring(start, end - start)));
            break;
        }

        case StringSubstr: {
            Node* stringNode = m_node->child1().node();

            if (!m_node->child2()->isInt32Constant())
                break;

            int32_t startValue = m_node->child2()->asInt32();
            std::optional<int32_t> lengthValue;
            if (m_node->child3()) {
                if (!m_node->child3()->isInt32Constant())
                    break;
                lengthValue = m_node->child3()->asInt32();
                if (lengthValue.value() <= 0) {
                    // Regardless of whatever the string is, it generates empty string.
                    m_changed = true;
                    m_insertionSet.insertNode(m_nodeIndex, SpecNone, Check, m_node->origin, m_node->children.justChecks());
                    m_node->convertToLazyJSConstant(m_graph, LazyJSValue::newString(m_graph, emptyString()));
                    break;
                }
            }

            String string = stringNode->tryGetString();
            if (!string)
                break;

            int32_t length = string.length();
            auto [start, span] = extractSubstrOffsets(length, startValue, lengthValue);

            m_changed = true;
            m_insertionSet.insertNode(m_nodeIndex, SpecNone, Check, m_node->origin, m_node->children.justChecks());
            if (!start && span == length) {
                m_node->convertToIdentityOn(stringNode);
                break;
            }
            m_node->convertToLazyJSConstant(m_graph, LazyJSValue::newString(m_graph, string.substring(start, span)));
            break;
        }

        case ToLowerCase:
        case ToUpperCase: {
            Node* stringNode = m_node->child1().node();
            String string = stringNode->tryGetString();
            // We only fold ASCII strings. Converting a non-ASCII string can change its length (e.g. "\u00df".toUpperCase()
            // is "SS"), so allocating the result has a chance of OOM, and that would crash in the compiler.
            if (!string || !string.containsOnlyASCII())
                break;

            String result = m_node->op() == ToLowerCase ? string.convertToASCIILowercase() : string.convertToASCIIUppercase();

            m_changed = true;
            m_insertionSet.insertNode(m_nodeIndex, SpecNone, Check, m_node->origin, m_node->children.justChecks());
            if (result.impl() == string.impl()) {
                m_node->convertToIdentityOn(stringNode);
                break;
            }
            m_node->convertToLazyJSConstant(m_graph, LazyJSValue::newString(m_graph, WTF::move(result)));
            break;
        }

        case ArrayJoin: {
            Edge& separatorEdge = m_graph.varArgChild(m_node, 1);
            Node* separator = separatorEdge.node();
            if (separatorEdge.useKind() == UntypedUse && separator->op() == JSConstant && separator->asJSValue().isUndefined()) {
                Node* commaNode = m_insertionSet.insertConstant(m_nodeIndex, m_node->origin, vm().smallStrings.singleCharacterString(','));
                separatorEdge = Edge(commaNode, StringUse);
                m_changed = true;
            }
            break;
        }

        case StringIndexOf: {
            Node* stringNode = m_node->child1().node();
            String string = stringNode->tryGetString();
            if (!string)
                break;

            String searchString = m_node->child2()->tryGetString();
            if (!searchString)
                break;

            unsigned startPosition = 0;
            if (m_node->child3()) {
                if (!m_node->child3()->isInt32Constant())
                    break;
                int32_t pos = m_node->child3()->asInt32();
                if (pos < 0)
                    startPosition = 0;
                else
                    startPosition = std::min<unsigned>(pos, string.length());
            }

            size_t result = string.find(searchString, startPosition);
            int32_t indexResult = (result == notFound) ? -1 : static_cast<int32_t>(result);

            m_changed = true;
            m_insertionSet.insertNode(m_nodeIndex, SpecNone, Check, m_node->origin, m_node->children.justChecks());
            m_graph.convertToConstant(m_node, jsNumber(indexResult));
            break;
        }

        case StringLastIndexOf: {
            Node* stringNode = m_node->child1().node();
            String string = stringNode->tryGetString();
            if (!string)
                break;

            String searchString = m_node->child2()->tryGetString();
            if (!searchString)
                break;

            if (string.length() < searchString.length()) {
                m_changed = true;
                m_insertionSet.insertNode(m_nodeIndex, SpecNone, Check, m_node->origin, m_node->children.justChecks());
                m_graph.convertToConstant(m_node, jsNumber(-1));
                break;
            }
            unsigned maxStart = string.length() - searchString.length();
            unsigned startPosition = maxStart;
            if (m_node->child3()) {
                if (!m_node->child3()->isInt32Constant())
                    break;
                int32_t pos = m_node->child3()->asInt32();
                if (pos < 0)
                    startPosition = 0;
                else
                    startPosition = std::min<unsigned>(pos, maxStart);
            }

            size_t result = string.reverseFind(searchString, startPosition);
            int32_t indexResult = (result == notFound) ? -1 : static_cast<int32_t>(result);

            m_changed = true;
            m_insertionSet.insertNode(m_nodeIndex, SpecNone, Check, m_node->origin, m_node->children.justChecks());
            m_graph.convertToConstant(m_node, jsNumber(indexResult));
            break;
        }

        case StringStartsWith:
        case StringEndsWith: {
            bool isStartsWith = m_node->op() == StringStartsWith;

            Node* stringNode = m_node->child1().node();
            String string = stringNode->tryGetString();
            if (!string)
                break;

            String searchString = m_node->child2()->tryGetString();
            if (!searchString)
                break;

            unsigned position = isStartsWith ? 0 : string.length();
            if (m_node->child3()) {
                if (!m_node->child3()->isInt32Constant())
                    break;
                int32_t pos = m_node->child3()->asInt32();
                if (pos < 0)
                    position = 0;
                else
                    position = std::min<unsigned>(pos, string.length());
            }

            bool result;
            if (isStartsWith) {
                if (!position)
                    result = string.startsWith(searchString);
                else
                    result = string.hasInfixStartingAt(searchString, position);
            } else {
                if (position == string.length())
                    result = string.endsWith(searchString);
                else
                    result = string.hasInfixEndingAt(searchString, position);
            }

            m_changed = true;
            m_insertionSet.insertNode(m_nodeIndex, SpecNone, Check, m_node->origin, m_node->children.justChecks());
            m_graph.convertToConstant(m_node, jsBoolean(result));
            break;
        }

        case GetByVal:
        case GetByValMegamorphic: {
            Edge& baseEdge = m_graph.child(m_node, 0);
            Edge& keyEdge = m_graph.child(m_node, 1);
            if ((baseEdge.useKind() == ObjectUse || (m_node->op() == GetByValMegamorphic && baseEdge.useKind() == CellUse)) && m_node->arrayMode().type() == Array::Generic) {
                if (keyEdge->op() == MakeRope) {
                    keyEdge->setOp(MakeAtomString);
                    m_changed = true;
                }
            }
            break;
        }

        case PutByVal:
        case PutByValDirect:
        case PutByValDirectResolved:
        case PutByValMegamorphic: {
            Edge& baseEdge = m_graph.child(m_node, 0);
            Edge& keyEdge = m_graph.child(m_node, 1);
            switch (m_node->arrayMode().modeForPut().type()) {
            case Array::Generic: {
                if (baseEdge.useKind() == CellUse || baseEdge.useKind() == KnownCellUse) {
                    if (keyEdge->op() == MakeRope) {
                        keyEdge->setOp(MakeAtomString);
                        m_changed = true;
                    }
                }
                break;
            }
            case Array::Float16Array:
            case Array::Float32Array:
            case Array::Float64Array: {
                if (m_node->op() == PutByVal || m_node->op() == PutByValDirect || m_node->op() == PutByValDirectResolved) {
                    Edge& valueEdge = m_graph.child(m_node, 2);
                    if (valueEdge.useKind() == DoubleRepUse) {
                        if (foldPurifyNaN(valueEdge))
                            m_changed = true;
                    }
                }
                break;
            }

            case Array::Int8Array:
            case Array::Uint8Array:
            case Array::Int16Array:
            case Array::Uint16Array:
            case Array::Uint32Array: {
                if (m_node->op() == PutByVal || m_node->op() == PutByValDirect || m_node->op() == PutByValDirectResolved) {
                    Edge& valueEdge = m_graph.child(m_node, 2);
                    if (valueEdge.useKind() == Int32Use) {
                        unsigned arrayElementWidth = 0;
                        switch (m_node->arrayMode().modeForPut().type()) {
                        case Array::Int8Array:
                        case Array::Uint8Array:
                            arrayElementWidth = 1U << 8;
                            break;
                        case Array::Int16Array:
                        case Array::Uint16Array:
                            arrayElementWidth = 1U << 16;
                            break;
                        default:
                            break;
                        }

                        while (true) {
                            if (arrayElementWidth
                                && valueEdge->op() == ArithMod
                                && valueEdge->binaryUseKind() == Int32Use
                                && valueEdge->child2()->isInt32Constant()) {
                                int32_t modConst = valueEdge->child2()->asInt32();
                                if (modConst != INT_MIN) {
                                    // Canonicalize modConst via std::abs as ArithMod(x, -256) and ArithMod(x, 256) are the same.
                                    int64_t absModConst = std::abs(static_cast<int64_t>(modConst));
                                    if (absModConst >= arrayElementWidth && absModConst % arrayElementWidth == 0) {
                                        valueEdge = Edge(valueEdge->child1().node(), Int32Use);
                                        m_changed = true;
                                        continue;
                                    }
                                }
                            }
                            if (valueEdge->op() == UInt32ToNumber && valueEdge->child1().useKind() == Int32Use) {
                                valueEdge = valueEdge->child1();
                                m_changed = true;
                                continue;
                            }
                            break;
                        }
                    }
                }
                break;
            }

            default:
                break;
            }
            break;
        }

        case InByVal:
        case InByValMegamorphic: {
            Edge& baseEdge = m_graph.child(m_node, 0);
            Edge& keyEdge = m_graph.child(m_node, 1);
            if (baseEdge.useKind() == CellUse) {
                if (keyEdge->op() == MakeRope) {
                    keyEdge->setOp(MakeAtomString);
                    m_changed = true;
                }
            }
            break;
        }

        case HasOwnProperty: {
            Edge& keyEdge = m_graph.child(m_node, 1);
            if (keyEdge->op() == MakeRope) {
                keyEdge->setOp(MakeAtomString);
                m_changed = true;
            }

            Node* object = m_graph.child(m_node, 0).node();
            Node* key = keyEdge.node();
            if (key->op() == EnumeratorNextUpdatePropertyName && key->child3()->op() == GetPropertyEnumerator && key->child3()->child1().node() == object) {
                Node* indexNode = key->child1().node();
                if (indexNode->op() == ExtractFromTuple && indexNode->child1()->op() == EnumeratorNextUpdateIndexAndMode) {
                    // Keep the original check, as CFA may have already relied on HasOwnProperty's ObjectUse check.
                    m_insertionSet.insertCheck(m_graph, m_nodeIndex, m_node);
                    m_node->convertToEnumeratorHasOwnProperty(
                        m_graph, Edge(object, CellUse), Edge(key, UntypedUse),
                        key->child1(), key->child2(), key->child3(),
                        indexNode->child1()->arrayMode(), key->enumeratorMetadata().toRaw());
                    m_changed = true;
                }
            }
            break;
        }

        case CompareStrictEq:
        case SameValue:
        case CompareEq:
        case CompareLess:
        case CompareLessEq:
        case CompareGreater:
        case CompareGreaterEq: {
            if (m_node->child1().useKind() == UntypedUse && m_node->child2().useKind() == UntypedUse) {
                if (m_node->op() == CompareEq || m_node->op() == CompareStrictEq || m_node->op() == SameValue) {
                    if (Node::shouldSpeculateBoolean(m_node->child1().node(), m_node->child2().node())) {
                        m_node->child1().setUseKind(BooleanUse);
                        m_node->child2().setUseKind(BooleanUse);
                        if (m_node->op() == SameValue)
                            m_node->setOpAndDefaultFlags(CompareStrictEq);
                        m_node->clearFlags(NodeMustGenerate);
                        m_changed = true;
                        break;
                    }
                }

                if (Node::shouldSpeculateInt32(m_node->child1().node(), m_node->child2().node())) {
                    m_node->child1().setUseKind(Int32Use);
                    m_node->child2().setUseKind(Int32Use);
                    if (m_node->op() == SameValue)
                        m_node->setOpAndDefaultFlags(CompareStrictEq);
                    m_node->clearFlags(NodeMustGenerate);
                    m_changed = true;
                    break;
                }
            }

            if (foldPurifyNaNOnBinary(m_node))
                m_changed = true;
            break;
        }

        case CheckInBounds: {
            auto isInt32OrKnownInt32Use = [](UseKind useKind) {
                return useKind == Int32Use || useKind == KnownInt32Use;
            };

            if (!isInt32OrKnownInt32Use(m_node->child1().useKind()) || !isInt32OrKnownInt32Use(m_node->child2().useKind()))
                break;

            if (m_node->child2()->isInt32Constant()) {
                int32_t length = m_node->child2()->asInt32();
                if (length < 0)
                    break;

                switch (m_node->child1()->op()) {
                case ArithBitRShift: {
                    if (!m_node->child1()->isBinaryUseKind(Int32Use))
                        break;
                    if (m_node->child1()->child2()->isInt32Constant()) {
                        int32_t shiftAmount = m_node->child1()->child2()->asInt32();
                        if (shiftAmount < 0 || shiftAmount > 31)
                            break;
                        auto result = static_cast<int64_t>(length) << shiftAmount;
                        if (result > INT32_MAX)
                            break;
                        m_node->child1() = Edge(m_node->child1()->child1().node(), Int32Use);
                        m_node->child2() = Edge(m_insertionSet.insertConstant(m_nodeIndex, m_node->origin, jsNumber(static_cast<int32_t>(result))), KnownInt32Use);
                        m_changed = true;
                        break;
                    }
                    break;
                }
                default:
                    break;
                }
            }
            break;
        }

        case Call:
        case Construct:
        case TailCallInlinedCaller:
        case TailCall: {
            if (m_node->op() != Construct) {
                while (true) {
                    Node* boundFunction = m_graph.varArgChild(m_node, 0).node();
                    if (!boundFunction->hasNumberOfBoundArguments() || boundFunction->numberOfBoundArguments())
                        break;
                    m_graph.varArgChild(m_node, 0) = Edge(m_graph.child(boundFunction, 0).node());
                    m_graph.varArgChild(m_node, 1) = Edge(m_graph.child(boundFunction, 1).node());
                    m_changed = true;
                }
            }

            ExecutableBase* executable = nullptr;
            Edge callee = m_graph.varArgChild(m_node, 0);
            CallVariant callVariant;
            JSFunction* function = callee->dynamicCastConstant<JSFunction*>();
            if (function) {
                executable = function->executable();
                callVariant = CallVariant(function);
            } else if (callee->isFunctionAllocation()) {
                executable = callee->castOperand<FunctionExecutable*>();
                callVariant = CallVariant(executable);
            }
            
            if (!executable)
                break;

            if (m_graph.m_plan.isUnlinked())
                break;

#if ENABLE(WEBASSEMBLY)
            // FIXME: Support wasm IC.
            // DirectCall to wasm function has suboptimal implementation. We avoid using DirectCall if we know that function is a wasm function.
            // https://bugs.webkit.org/show_bug.cgi?id=220339
            if (executable->intrinsic() == WasmFunctionIntrinsic && !Options::forceICFailure()) {
                if (m_node->op() != Call && m_node->op() != TailCallInlinedCaller) // FIXME: We should support tail-call.
                    break;
                if (!function)
                    break;
                auto* wasmFunction = dynamicDowncast<WebAssemblyFunction>(function);
                if (!wasmFunction)
                    break;
                Ref signature = wasmFunction->signature();
                if (signature->argumentsOrResultsIncludeV128() || signature->argumentsOrResultsIncludeExnref())
                    break;

                unsigned numPassedArgs = m_node->numChildren() - /* |callee| and |this| */ 2;
                if (signature->argumentCount() > numPassedArgs)
                    break;

                if (!signature->returnsVoid() && signature->returnCount() != 1)
                    break;

                bool success = true;
                for (unsigned index = 0; index < signature->argumentCount(); ++index) {
                    auto type = signature->argumentType(index);
                    Edge argument = m_graph.varArgChild(m_node, 2 + index);
                    switch (type.kind()) {
                    case Wasm::TypeKind::I32: {
                        if (!argument->shouldSpeculateInt32())
                            success = false;
                        break;
                    }
                    case Wasm::TypeKind::I64: {
                        if (!argument->shouldSpeculateHeapBigInt())
                            success = false;
                        break;
                    }
                    case Wasm::TypeKind::Ref:
                    case Wasm::TypeKind::RefNull:
                    case Wasm::TypeKind::Funcref:
                    case Wasm::TypeKind::Externref: {
                        if (!Wasm::isExternref(type) || !type.isNullable())
                            success = false;
                        break;
                    }
                    case Wasm::TypeKind::F32:
                    case Wasm::TypeKind::F64: {
                        if (!argument->shouldSpeculateNumber())
                            success = false;
                        break;
                    }
                    case Wasm::TypeKind::V128:
                    default: {
                        success = false;
                        break;
                    }
                    }
                }

                if (!signature->returnsVoid()) {
                    ASSERT(signature->returnCount() == 1);
                    auto type = signature->returnType(0);
                    switch (type.kind()) {
                    case Wasm::TypeKind::I32:
                    case Wasm::TypeKind::I64:
                    case Wasm::TypeKind::Ref:
                    case Wasm::TypeKind::RefNull:
                    case Wasm::TypeKind::Funcref:
                    case Wasm::TypeKind::Externref:
                    case Wasm::TypeKind::F32:
                    case Wasm::TypeKind::F64: {
                        break;
                    }
                    case Wasm::TypeKind::V128:
                    default: {
                        success = false;
                        break;
                    }
                    }
                }

                auto indexForChecks = [&]() -> std::optional<unsigned> {
                    unsigned index = m_nodeIndex;
                    while (!m_block->at(index)->origin.exitOK) {
                        if (index)
                            return std::nullopt;
                        index--;
                    }
                    return index;
                };

                auto checkIndexValue = indexForChecks();
                if (!checkIndexValue)
                    break;

                if (!success || !m_graph.m_plan.isFTL())
                    break;

                unsigned numAllocatedArgs = static_cast<unsigned>(signature->argumentCount()) + /* |this| for wasm */ 1;
                m_graph.m_parameterSlots = std::max(m_graph.m_parameterSlots, Graph::parameterSlotsForArgCount(numAllocatedArgs));

                unsigned checkIndex = checkIndexValue.value();
                for (unsigned index = 0; index < signature->argumentCount(); ++index) {
                    auto type = signature->argumentType(index);
                    Edge argument = m_graph.varArgChild(m_node, 2 + index);
                    Node* argumentNode = argument.node();
                    switch (type.kind()) {
                    case Wasm::TypeKind::I32: {
                        m_insertionSet.insertCheck(checkIndex, m_node->origin, Edge(argumentNode, Int32Use));
                        m_graph.varArgChild(m_node, 2 + index) = Edge(argumentNode, KnownInt32Use);
                        break;
                    }
                    case Wasm::TypeKind::I64: {
                        m_insertionSet.insertCheck(checkIndex, m_node->origin, Edge(argumentNode, HeapBigIntUse));
                        m_graph.varArgChild(m_node, 2 + index) = Edge(argumentNode, KnownCellUse);
                        break;
                    }
                    case Wasm::TypeKind::Ref:
                    case Wasm::TypeKind::RefNull:
                    case Wasm::TypeKind::Funcref:
                    case Wasm::TypeKind::Externref: {
                        break;
                    }
                    case Wasm::TypeKind::F32:
                    case Wasm::TypeKind::F64: {
                        UseKind useKind;
                        if (argument->shouldSpeculateDoubleReal())
                            useKind = RealNumberUse;
                        else if (argument->shouldSpeculateNumber())
                            useKind = NumberUse;
                        else
                            useKind = NotCellNorBigIntUse;
                        Node* result = m_insertionSet.insertNode(checkIndex, SpecBytecodeDouble, DoubleRep, m_node->origin, Edge(argumentNode, useKind));
                        m_graph.varArgChild(m_node, 2 + index) = Edge(result, DoubleRepUse);
                        break;
                    }
                    case Wasm::TypeKind::V128:
                    default:
                        RELEASE_ASSERT_NOT_REACHED();
                    }
                }

                if (!signature->returnsVoid()) {
                    auto type = signature->returnType(0);
                    switch (type.kind()) {
                    case Wasm::TypeKind::I32: {
                        m_node->setResult(NodeResultInt32);
                        break;
                    }
                    case Wasm::TypeKind::I64: {
                        break;
                    }
                    case Wasm::TypeKind::Ref:
                    case Wasm::TypeKind::RefNull:
                    case Wasm::TypeKind::Funcref:
                    case Wasm::TypeKind::Externref: {
                        break;
                    }
                    case Wasm::TypeKind::F32:
                    case Wasm::TypeKind::F64: {
                        break;
                    }
                    case Wasm::TypeKind::V128:
                    default: {
                        break;
                    }
                    }
                }

                m_node->convertToCallWasm(m_graph.freeze(wasmFunction));
                break;
            }
#endif

#if ENABLE(FFI)
            if (FFI::tryConvertCallToCallFFI(m_graph, m_insertionSet, m_nodeIndex, m_node, function)) {
                m_changed = true;
                break;
            }
#endif

            // We gave up inlining a wrapped function, but still, we can inline bound function's wrapper by extracting it.
            // This also wipes bound-function thunk call which is suboptimal compared to directly calling a wrapped function here.
            if (executable->intrinsic() == BoundFunctionCallIntrinsic && function && (m_node->op() == Call || m_node->op() == TailCall || m_node->op() == TailCallInlinedCaller)) {
                JSBoundFunction* boundFunction = uncheckedDowncast<JSBoundFunction>(function);
                if (JSFunction* targetFunction = dynamicDowncast<JSFunction>(boundFunction->targetFunction())) {
                    auto* targetExecutable = targetFunction->executable();
                    if ((boundFunction->boundArgsLength() + m_node->numChildren()) <= Options::maximumDirectCallStackSize()) {
                        if (FunctionExecutable* functionExecutable = dynamicDowncast<FunctionExecutable>(targetExecutable)) {
                            // We need to update m_parameterSlots before we get to the backend, but we don't
                            // want to do too much of this.
                            unsigned numAllocatedArgs = static_cast<unsigned>(functionExecutable->parameterCount()) + 1;
                            if (numAllocatedArgs <= Options::maximumDirectCallStackSize())
                                m_graph.m_parameterSlots = std::max(m_graph.m_parameterSlots, Graph::parameterSlotsForArgCount(numAllocatedArgs));
                        }

                        unsigned firstChild = m_graph.m_varArgChildren.size();
                        m_graph.m_varArgChildren.append(m_insertionSet.insertConstant(m_nodeIndex, m_node->origin, targetFunction)); // |callee|.
                        m_graph.m_varArgChildren.append(m_insertionSet.insertConstant(m_nodeIndex, m_node->origin, boundFunction->boundThis())); // |this|

                        boundFunction->forEachBoundArg([&](JSValue argument) {
                            m_graph.m_varArgChildren.append(m_insertionSet.insertConstant(m_nodeIndex, m_node->origin, argument));
                            return IterationStatus::Continue;
                        });

                        // First one is |callee|, second one is |this|.
                        for (unsigned index = 2; index < m_node->numChildren(); ++index)
                            m_graph.m_varArgChildren.append(m_graph.child(m_node, index));

                        m_node->children = AdjacencyList(AdjacencyList::Variable, firstChild, m_graph.m_varArgChildren.size() - firstChild);
                        m_graph.m_parameterSlots = std::max(m_graph.m_parameterSlots, Graph::parameterSlotsForArgCount(m_node->numChildren() - 1));

                        m_graph.m_plan.recordedStatuses().addCallLinkStatus(m_node->origin.semantic, CallLinkStatus(CallVariant(targetExecutable)));
                        m_node->convertToDirectCall(m_graph.freeze(targetExecutable));
                        m_changed = true;
                        break;
                    }
                }
            }

            if (FunctionExecutable* functionExecutable = dynamicDowncast<FunctionExecutable>(executable)) {
                if (m_node->op() == Construct && functionExecutable->constructAbility() == ConstructAbility::CannotConstruct)
                    break;

                // We need to update m_parameterSlots before we get to the backend, but we don't
                // want to do too much of this.
                unsigned numAllocatedArgs =
                    static_cast<unsigned>(functionExecutable->parameterCount()) + 1;
                
                if (numAllocatedArgs <= Options::maximumDirectCallStackSize()) {
                    m_graph.m_parameterSlots = std::max(
                        m_graph.m_parameterSlots,
                        Graph::parameterSlotsForArgCount(numAllocatedArgs));
                }
            }

            m_graph.m_plan.recordedStatuses().addCallLinkStatus(m_node->origin.semantic, CallLinkStatus(callVariant));

            m_node->convertToDirectCall(m_graph.freeze(executable));
            m_changed = true;
            break;
        }

        default:
            break;
        }
    }
            
    void convertToIdentityOverChild(unsigned childIndex)
    {
        ASSERT(!(m_node->flags() & NodeHasVarArgs));
        m_insertionSet.insertCheck(m_graph, m_nodeIndex, m_node);
        m_node->children.removeEdge(childIndex ^ 1);
        m_node->convertToIdentity();
        m_changed = true;
    }
    
    void convertToIdentityOverChild1()
    {
        convertToIdentityOverChild(0);
    }
    
    void convertToIdentityOverChild2()
    {
        convertToIdentityOverChild(1);
    }

    Node* insertLazyJSConstant(NodeOrigin origin, LazyJSValue value)
    {
        if (value.kind() == LazyJSValue::KnownValue)
            return m_insertionSet.insertConstant(m_nodeIndex, origin, value.value());
        return m_insertionSet.insertNode(
            m_nodeIndex, value.speculatedType(), LazyJSConstant, origin,
            OpInfo(m_graph.m_lazyJSValues.add(value)));
    }

    void convertToLazyJSValue(Node* node, LazyJSValue value)
    {
        m_insertionSet.insertCheck(m_graph, m_nodeIndex, node);
        node->convertToLazyJSConstant(m_graph, value);
    }
    
    void handleCommutativity()
    {
        // It's definitely not sound to swap the lhs and rhs when we may be performing effectful
        // calls on the lhs/rhs for valueOf.
        if (m_node->child1().useKind() == UntypedUse || m_node->child2().useKind() == UntypedUse)
            return;

        // If the right side is a constant then there is nothing left to do.
        if (m_node->child2()->hasConstant())
            return;
        
        // This case ensures that optimizations that look for x + const don't also have
        // to look for const + x.
        if (m_node->child1()->hasConstant() && !m_node->child1()->asJSValue().isCell()) {
            std::swap(m_node->child1(), m_node->child2());
            m_changed = true;
            return;
        }
        
        // This case ensures that CSE is commutativity-aware.
        if (m_node->child1().node() > m_node->child2().node()) {
            std::swap(m_node->child1(), m_node->child2());
            m_changed = true;
            return;
        }
    }

    void executeInsertionSet()
    {
        m_nodeIndex += m_insertionSet.execute(m_block);
    }
    
    InsertionSet m_insertionSet;
    BasicBlock* m_block;
    unsigned m_nodeIndex;
    Node* m_node;
    bool m_changed;
};
    
bool performStrengthReduction(Graph& graph)
{
    return runPhase<StrengthReductionPhase>(graph);
}

} // namespace JSC::DFG

#endif // ENABLE(DFG_JIT)
