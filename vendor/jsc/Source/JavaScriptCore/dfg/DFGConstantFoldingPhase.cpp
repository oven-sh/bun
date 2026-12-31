/*
 * Copyright (C) 2012-2019 Apple Inc. All rights reserved.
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
#include "DFGConstantFoldingPhase.h"

#if ENABLE(DFG_JIT)

#include "BuiltinNames.h"
#include "DFGAbstractInterpreterInlines.h"
#include "DFGArgumentsUtilities.h"
#include "DFGBasicBlockInlines.h"
#include "DFGGraph.h"
#include "DFGInPlaceAbstractState.h"
#include "DFGInsertionSet.h"
#include "DFGPhase.h"
#include "DefinePropertyAttributes.h"
#include "GetByStatus.h"
#include "JSCInlines.h"
#include "JSCJSValueBigInt.h"
#include "PutByStatus.h"
#include "StructureCache.h"

namespace JSC::DFG {

static bool isZeroBigInt(JSValue& value)
{
    ASSERT(value.isHeapBigInt());
    return value.asHeapBigInt()->isZero();
}

static bool isNegativeBigInt(JSValue& value)
{
    ASSERT(value.isHeapBigInt());
    return value.asHeapBigInt()->sign();
}

static std::optional<JSPromise::InlineReactionKind> classifyPerformPromiseThen(const AbstractValue& fulfilledValue, const AbstractValue& rejectedValue)
{
    if (fulfilledValue.m_type == SpecNone || rejectedValue.m_type == SpecNone)
        return std::nullopt;
    if (fulfilledValue.isType(SpecFunction) && rejectedValue.isType(SpecOther))
        return JSPromise::InlineReactionKind::FulfillHandler;
    if (rejectedValue.isType(SpecFunction) && fulfilledValue.isType(SpecOther))
        return JSPromise::InlineReactionKind::RejectHandler;
    return std::nullopt;
}

class ConstantFoldingPhase : public Phase {
public:
    ConstantFoldingPhase(Graph& graph)
        : Phase(graph, "constant folding"_s)
        , m_state(graph)
        , m_interpreter(graph, m_state)
        , m_insertionSet(graph)
    {
    }
    
    bool run()
    {
        bool changed = false;

        for (BasicBlock* block : m_graph.blocksInNaturalOrder())
            changed |= foldConstants(block);
        
        if (changed && m_graph.m_form == SSA) {
            // It's now possible that we have Upsilons pointed at JSConstants. Fix that.
            for (BasicBlock* block : m_graph.blocksInNaturalOrder())
                fixUpsilons(block);
        }

        if (m_graph.m_form == SSA) {
            // It's now possible to simplify basic blocks by placing an Unreachable terminator right
            // after anything that invalidates AI.
            bool didClipBlock = false;
            Vector<Node*> nodesToDelete;
            for (BasicBlock* block : m_graph.blocksInNaturalOrder()) {
                // CFA proved this block unreachable, so there is no abstract state at its head to
                // run AI from. CFG simplification will remove it later.
                if (!block->cfaHasVisited)
                    continue;
                m_state.beginBasicBlock(block);
                for (unsigned nodeIndex = 0; nodeIndex < block->size(); ++nodeIndex) {
                    if (block->at(nodeIndex)->isTerminal()) {
                        // It's possible that we have something after the terminal. It could be a
                        // no-op Check node, for example. We don't want the logic below to turn that
                        // node into Unreachable, since then we'd have two terminators.
                        break;
                    }
                    if (!m_state.isValid()) {
                        NodeOrigin origin = block->at(nodeIndex)->origin;
                        for (unsigned killIndex = nodeIndex; killIndex < block->size(); ++killIndex)
                            nodesToDelete.append(block->at(killIndex));
                        block->resize(nodeIndex);
                        block->appendNode(m_graph, SpecNone, Unreachable, origin);
                        didClipBlock = true;
                        break;
                    }
                    m_interpreter.execute(nodeIndex);
                }
                m_state.reset();
            }

            if (didClipBlock) {
                changed = true;

                m_graph.invalidateNodeLiveness();

                for (Node* node : nodesToDelete)
                    m_graph.deleteNode(node);

                m_graph.invalidateCFG();
                m_graph.resetReachability();
                m_graph.killUnreachableBlocks();
            }
        }
         
        return changed;
    }

private:
    bool foldConstants(BasicBlock* block)
    {
        // CFAUnreachable, skip
        if (!block->cfaHasVisited)
            return false;

        bool changed = false;
        m_state.beginBasicBlock(block);
        for (unsigned indexInBlock = 0; indexInBlock < block->size(); ++indexInBlock) {
            if (!m_state.isValid())
                break;
            
            Node* node = block->at(indexInBlock);

            bool alreadyHandled = false;
            bool eliminated = false;
                    
            switch (node->op()) {
            case BooleanToNumber: {
                if (node->child1().useKind() == UntypedUse
                    && !m_interpreter.needsTypeCheck(node->child1(), SpecBoolean))
                    node->child1().setUseKind(BooleanUse);
                break;
            }

            case CompareLess:
            case CompareLessEq:
            case CompareGreater:
            case CompareGreaterEq:
            case CompareEq: {
                // FIXME: We should add back the broken folding phase here for comparisions where we prove at least one side has type SpecOther.
                // See: https://bugs.webkit.org/show_bug.cgi?id=174844
                if (node->isBinaryUseKind(DoubleRepUse)) {
                    auto isInt32ConvertedToDouble = [&](Edge& edge) {
                        if (edge->op() == DoubleConstant)
                            return edge->constant()->value().isInt32AsAnyInt();
                        if (edge->op() == DoubleRep)
                            return edge->child1().useKind() == Int32Use;
                        return false;
                    };

                    auto convertToInt32 = [&](Edge& edge) -> Node* {
                        if (edge->op() == DoubleConstant)
                            return m_insertionSet.insertConstant(indexInBlock, node->origin, jsNumber(edge->constant()->value().asInt32AsAnyInt()));
                        ASSERT(edge->op() == DoubleRep);
                        return edge->child1().node();
                    };

                    if (isInt32ConvertedToDouble(node->child1()) && isInt32ConvertedToDouble(node->child2())) {
                        m_interpreter.execute(indexInBlock); // Push CFA over this node after we get the state before.
                        alreadyHandled = true; // Don't allow the default constant folder to do things to this.
                        node->child1() = Edge(convertToInt32(node->child1()), Int32Use);
                        node->child2() = Edge(convertToInt32(node->child2()), Int32Use);
                        changed = true;
                        break;
                    }
                }

                if (node->isBinaryUseKind(Int52RepUse)) {
                    auto isInt32ConvertedToInt52 = [&](Edge& edge) {
                        if (edge->op() == Int52Constant)
                            return edge->constant()->value().isInt32AsAnyInt();
                        if (edge->op() == Int52Rep)
                            return edge->child1().useKind() == Int32Use;
                        return false;
                    };

                    auto convertToInt32 = [&](Edge& edge) -> Node* {
                        if (edge->op() == Int52Constant)
                            return m_insertionSet.insertConstant(indexInBlock, node->origin, jsNumber(edge->constant()->value().asInt32AsAnyInt()));
                        ASSERT(edge->op() == Int52Rep);
                        return edge->child1().node();
                    };

                    if (isInt32ConvertedToInt52(node->child1()) && isInt32ConvertedToInt52(node->child2())) {
                        m_interpreter.execute(indexInBlock); // Push CFA over this node after we get the state before.
                        alreadyHandled = true; // Don't allow the default constant folder to do things to this.
                        node->child1() = Edge(convertToInt32(node->child1()), Int32Use);
                        node->child2() = Edge(convertToInt32(node->child2()), Int32Use);
                        changed = true;
                        break;
                    }
                }

                if (tryNarrowUntypedCompare(node))
                    changed = true;
                break;
            }

            case CompareStrictEq:
            case SameValue: {
                if (node->isBinaryUseKind(UntypedUse)) {
                    JSValue child1Constant = m_state.forNode(node->child1().node()).value();
                    JSValue child2Constant = m_state.forNode(node->child2().node()).value();

                    auto isNonStringAndNonBigIntCellConstant = [] (JSValue value) {
                        return value && value.isCell() && !value.isString() && !value.isHeapBigInt();
                    };

                    if (isNonStringAndNonBigIntCellConstant(child1Constant)) {
                        node->convertToCompareEqPtr(m_graph.freezeStrong(child1Constant.asCell()), node->child2());
                        changed = true;
                        break;
                    }
                    if (isNonStringAndNonBigIntCellConstant(child2Constant)) {
                        node->convertToCompareEqPtr(m_graph.freezeStrong(child2Constant.asCell()), node->child1());
                        changed = true;
                        break;
                    }
                    if (tryNarrowUntypedCompare(node))
                        changed = true;
                }
                break;
            }

            case CheckStructureOrEmpty: {
                const AbstractValue& value = m_state.forNode(node->child1());
                if (value.m_type & SpecEmpty)
                    break;
                node->convertCheckStructureOrEmptyToCheckStructure();
                changed = true;
                [[fallthrough]];
            }
            case CheckStructure:
            case ArrayifyToStructure: {
                AbstractValue& value = m_state.forNode(node->child1());
                RegisteredStructureSet set;
                if (node->op() == ArrayifyToStructure) {
                    set = node->structure();
                    ASSERT(!isCopyOnWrite(node->structure()->indexingMode()));
                } else {
                    set = node->structureSet();
                    if ((SpecCellCheck & SpecEmpty) && node->child1().useKind() == CellUse && m_state.forNode(node->child1()).m_type & SpecEmpty) {
                        m_insertionSet.insertNode(
                            indexInBlock, SpecNone, AssertNotEmpty, node->origin, Edge(node->child1().node(), UntypedUse));
                    }
                }

                if (value.m_structure.isSubsetOf(set)) {
                    m_interpreter.execute(indexInBlock); // Catch the fact that we may filter on cell.
                    node->remove(m_graph);
                    eliminated = true;
                    break;
                }

                if (node->op() == CheckStructure) {
                    Edge incoming = node->child1();
                    if (set.onlyStructure().get() == m_graph.m_vm.stringStructure.get()) {
                        m_interpreter.execute(indexInBlock); // Catch the fact that we may filter on cell.
                        node->remove(m_graph);
                        m_insertionSet.insertCheck(indexInBlock + 1, node->origin, Edge(incoming.node(), StringUse));
                        eliminated = true;
                        break;
                    }
                    if (set.onlyStructure().get() == m_graph.m_vm.symbolStructure.get()) {
                        m_interpreter.execute(indexInBlock); // Catch the fact that we may filter on cell.
                        node->remove(m_graph);
                        m_insertionSet.insertCheck(indexInBlock + 1, node->origin, Edge(incoming.node(), SymbolUse));
                        eliminated = true;
                        break;
                    }
                    if (set.onlyStructure().get() == m_graph.m_vm.bigIntStructure.get()) {
                        m_interpreter.execute(indexInBlock); // Catch the fact that we may filter on cell.
                        node->remove(m_graph);
                        m_insertionSet.insertCheck(indexInBlock + 1, node->origin, Edge(incoming.node(), HeapBigIntUse));
                        eliminated = true;
                        break;
                    }
                }

                break;
            }

            case CheckJSCast: {
                JSValue constant = m_state.forNode(node->child1()).value();
                if (constant) {
                    if (constant.isCell() && constant.asCell()->inherits(node->classInfo())) {
                        m_interpreter.execute(indexInBlock);
                        node->remove(m_graph);
                        eliminated = true;
                        break;
                    }
                }

                AbstractValue& value = m_state.forNode(node->child1());

                if (value.m_structure.isSubClassOf(node->classInfo())) {
                    m_interpreter.execute(indexInBlock);
                    node->remove(m_graph);
                    eliminated = true;
                    break;
                }
                break;
            }

            case CheckNotJSCast: {
                JSValue constant = m_state.forNode(node->child1()).value();
                if (constant) {
                    if (constant.isCell() && !constant.asCell()->inherits(node->classInfo())) {
                        m_interpreter.execute(indexInBlock);
                        node->remove(m_graph);
                        eliminated = true;
                        break;
                    }
                }

                AbstractValue& value = m_state.forNode(node->child1());

                if (value.m_structure.isNotSubClassOf(node->classInfo())) {
                    m_interpreter.execute(indexInBlock);
                    node->remove(m_graph);
                    eliminated = true;
                    break;
                }
                break;
            }
                
            case GetIndexedPropertyStorage: {
                JSArrayBufferView* view = m_graph.tryGetFoldableView(
                    m_state.forNode(node->child1()).m_value, node->arrayMode());
                if (!view)
                    break;
                
                if (view->mode() == FastTypedArray) {
                    // FIXME: It would be awesome to be able to fold the property storage for
                    // these GC-allocated typed arrays. For now it doesn't matter because the
                    // most common use-cases for constant typed arrays involve large arrays with
                    // aliased buffer views.
                    // https://bugs.webkit.org/show_bug.cgi?id=125425
                    break;
                }

                if (view->isResizableOrGrowableShared()) {
                    // Because resizable and growable-shared views can have their backing store reallocated
                    // by resize() / WebAssembly.Memory.grow(), a folded vector pointer would go stale.
                    break;
                }

                m_interpreter.execute(indexInBlock);
                eliminated = true;
                
                m_insertionSet.insertCheck(indexInBlock, node->origin, node->children);
                // Pairs with the fence in slowDownAndWasteMemory().
                WTF::loadLoadFence();
                node->convertToConstantStoragePointer(view->vector());
                break;
            }
                
            case CheckStructureImmediate: {
                AbstractValue& value = m_state.forNode(node->child1());
                const RegisteredStructureSet& set = node->structureSet();
                
                if (value.value()) {
                    if (Structure* structure = dynamicDowncast<Structure>(value.value())) {
                        if (set.contains(m_graph.registerStructure(structure))) {
                            m_interpreter.execute(indexInBlock);
                            node->remove(m_graph);
                            eliminated = true;
                            break;
                        }
                    }
                }
                
                if (PhiChildren* phiChildren = m_interpreter.phiChildren()) {
                    bool allGood = true;
                    phiChildren->forAllTransitiveIncomingValues(
                        node,
                        [&] (Node* incoming) {
                            if (Structure* structure = incoming->dynamicCastConstant<Structure*>()) {
                                if (set.contains(m_graph.registerStructure(structure)))
                                    return;
                            }
                            allGood = false;
                        });
                    if (allGood) {
                        m_interpreter.execute(indexInBlock);
                        node->remove(m_graph);
                        eliminated = true;
                        break;
                    }
                }
                break;
            }

            case CheckArrayOrEmpty: {
                const AbstractValue& value = m_state.forNode(node->child1());
                if (!(value.m_type & SpecEmpty)) {
                    node->convertCheckArrayOrEmptyToCheckArray();
                    changed = true;
                }
                // Even if the input includes SpecEmpty, we can fall through to CheckArray and remove the node.
                // CheckArrayOrEmpty can be removed when arrayMode meets the requirement. In that case, CellUse's
                // check just remains, and it works as CheckArrayOrEmpty without ArrayMode checking.
                ASSERT(typeFilterFor(node->child1().useKind()) & SpecEmpty);
                [[fallthrough]];
            }

            case CheckArray:
            case Arrayify: {
                if (!node->arrayMode().alreadyChecked(m_graph, node, m_state.forNode(node->child1())))
                    break;
                // The type check can be redundant while the view can still be resizable. Out-of-bounds needs that check.
                if (node->op() == CheckArray && node->arrayMode().isSomeTypedArrayView() && !node->arrayMode().mayBeResizableOrGrowableSharedTypedArray()
                    && !m_graph.isNeverResizableOrGrowableSharedTypedArrayIncludingDataView(m_state.forNode(node->child1())))
                    break;
                node->remove(m_graph);
                eliminated = true;
                break;
            }
                
            case PutStructure: {
                if (m_state.forNode(node->child1()).m_structure.onlyStructure() != node->transition()->next)
                    break;
                
                node->remove(m_graph);
                eliminated = true;
                break;
            }
                
            case CheckIsConstant: {
                AbstractValue& value = m_state.forNode(node->child1());
                if (value.value() != node->constant()->value() || value.valueIsTop())
                    break;
                node->remove(m_graph);
                eliminated = true;
                break;
            }

            case AssertNotEmpty:
            case CheckNotEmpty: {
                if (m_state.forNode(node->child1()).m_type & SpecEmpty)
                    break;
                node->remove(m_graph);
                eliminated = true;
                break;
            }

            case CheckIdent: {
                UniquedStringImpl* uid = node->uidOperand();
                const UniquedStringImpl* constantUid = nullptr;

                JSValue childConstant = m_state.forNode(node->child1()).value();
                if (childConstant) {
                    if (childConstant.isString()) {
                        if (const auto* impl = asString(childConstant)->tryGetValueImpl()) {
                            // Edge filtering requires that a value here should be StringIdent.
                            // However, a constant value propagated in DFG is not filtered.
                            // So here, we check the propagated value is actually an atomic string.
                            // And if it's not, we just ignore.
                            if (impl->isAtom())
                                constantUid = static_cast<const UniquedStringImpl*>(impl);
                        }
                    } else if (childConstant.isSymbol()) {
                        Symbol* symbol = uncheckedDowncast<Symbol>(childConstant);
                        constantUid = &symbol->uid();
                    }
                } else if (node->child1()->hasLazyJSValue()) {
                    LazyJSValue lazyValue = node->child1()->lazyJSValue();
                    if (lazyValue.kind() == LazyJSValue::KnownStringImpl)
                        constantUid = lazyValue.stringImpl();
                }

                if (constantUid == uid) {
                    node->remove(m_graph);
                    eliminated = true;
                }
                break;
            }

            case CheckInBounds: {
                JSValue left = m_state.forNode(node->child1()).value();
                JSValue right = m_state.forNode(node->child2()).value();
                if (left && right && left.isInt32() && right.isInt32()
                    && static_cast<uint32_t>(left.asInt32()) < static_cast<uint32_t>(right.asInt32())) {

                    Node* zero = m_insertionSet.insertConstant(indexInBlock, node->origin, jsNumber(0));
                    node->convertToIdentityOn(zero);
                    eliminated = true;
                    break;
                }
                
                break;
            }
            case CheckInBoundsInt52:
                break;

            case GetArrayLength: {
                ArrayMode arrayMode = node->arrayMode();
                AbstractValue& abstractValue = m_state.forNode(node->child1());
                if (arrayMode.type() != Array::AnyTypedArray && arrayMode.isSomeTypedArrayView() && !arrayMode.mayBeResizableOrGrowableSharedTypedArray()) {
                    if (abstractValue.m_type && abstractValue.isType(SpecObject) && abstractValue.m_structure.isFinite()) {
                        bool canFold = !abstractValue.m_structure.isClear();
                        JSGlobalObject* globalObject = m_graph.globalObjectFor(node->origin.semantic);
                        abstractValue.m_structure.forEach([&](RegisteredStructure structure) {
                            if (!arrayMode.structureWouldPassArrayModeFiltering(structure.get())) {
                                canFold = false;
                                return;
                            }

                            if (structure->realm() != globalObject) {
                                canFold = false;
                                return;
                            }
                        });

                        if (canFold) {
                            if (m_graph.isWatchingArrayBufferDetachWatchpoint(node)) {
                                node->setOp(GetUndetachedTypeArrayLength);
                                node->setArrayMode(arrayMode.withArrayClass(Array::NonArray));
                                changed = true;
                                break;
                            }
                        }
                    }
                }
                break;
            }

            case CheckDetached: {
                AbstractValue& abstractValue = m_state.forNode(node->child1());
                if (abstractValue.m_type && abstractValue.isType(SpecObject) && abstractValue.m_structure.isFinite()) {
                    bool canFold = !abstractValue.m_structure.isClear();
                    JSGlobalObject* globalObject = m_graph.globalObjectFor(node->origin.semantic);
                    abstractValue.m_structure.forEach([&](RegisteredStructure structure) {
                        if (structure->realm() != globalObject) {
                            canFold = false;
                            return;
                        }
                    });

                    if (canFold) {
                        if (m_graph.isWatchingArrayBufferDetachWatchpoint(node)) {
                            m_interpreter.execute(indexInBlock); // Catch the fact that we may filter on cell.
                            node->remove(m_graph);
                            eliminated = true;
                            break;
                        }
                    }
                }
                break;
            }


            case GetMyArgumentByVal:
            case GetMyArgumentByValOutOfBounds: {
                JSValue indexValue = m_state.forNode(node->child2()).value();
                if (!indexValue || !indexValue.isUInt32())
                    break;

                CheckedUint32 checkedIndex = indexValue.asUInt32();
                checkedIndex += node->numberOfArgumentsToSkip();
                if (checkedIndex.hasOverflowed())
                    break;
                
                unsigned index = checkedIndex;
                Node* arguments = node->child1().node();
                InlineCallFrame* inlineCallFrame = arguments->origin.semantic.inlineCallFrame();
                
                // Don't try to do anything if the index is known to be outside our static bounds. Note
                // that our static bounds are usually strictly larger than the dynamic bounds. The
                // exception is something like this, assuming foo() is not inlined:
                //
                // function foo() { return arguments[5]; }
                //
                // Here the static bound on number of arguments is 0, and we're accessing index 5. We
                // will not strength-reduce this to GetStack because GetStack is otherwise assumed by the
                // compiler to access those variables that are statically accounted for; for example if
                // we emitted a GetStack on arg6 we would have out-of-bounds access crashes anywhere that
                // uses an Operands<> map. There is not much cost to continuing to use a
                // GetMyArgumentByVal in such statically-out-of-bounds accesses; we just lose CFA unless
                // GCSE removes the access entirely.
                if (inlineCallFrame) {
                    if (index >= static_cast<unsigned>(inlineCallFrame->argumentCountIncludingThis - 1))
                        break;
                } else {
                    if (index >= m_state.numberOfArguments() - 1)
                        break;
                }
                
                m_interpreter.execute(indexInBlock); // Push CFA over this node after we get the state before.
                
                StackAccessData* data;
                if (inlineCallFrame) {
                    data = m_graph.m_stackAccessData.add(
                        VirtualRegister(
                            inlineCallFrame->stackOffset +
                            CallFrame::argumentOffset(index)),
                        FlushedJSValue);
                } else {
                    data = m_graph.m_stackAccessData.add(
                        virtualRegisterForArgumentIncludingThis(index + 1), FlushedJSValue);
                }
                
                if (inlineCallFrame && !inlineCallFrame->isVarargs() && index < static_cast<unsigned>(inlineCallFrame->argumentCountIncludingThis - 1)) {
                    node->convertToGetStack(data);
                    eliminated = true;
                    break;
                }
                
                if (node->op() == GetMyArgumentByValOutOfBounds)
                    break;
                
                Node* length = emitCodeToGetArgumentsArrayLength(
                    m_insertionSet, arguments, indexInBlock, node->origin);
                Node* check = m_insertionSet.insertNode(
                    indexInBlock, SpecNone, CheckInBounds, node->origin,
                    node->child2(), Edge(length, Int32Use));
                node->convertToGetStack(data);
                node->child1() = Edge(check, UntypedUse);
                eliminated = true;
                break;
            }
                
            case MultiGetByOffset: {
                Edge baseEdge = node->child1();
                Node* base = baseEdge.node();
                MultiGetByOffsetData& data = node->multiGetByOffsetData();

                // First prune the variants, then check if the MultiGetByOffset can be
                // strength-reduced to a GetByOffset.
                
                AbstractValue baseValue = m_state.forNode(base);
                
                m_interpreter.execute(indexInBlock); // Push CFA over this node after we get the state before.
                alreadyHandled = true; // Don't allow the default constant folder to do things to this.
                
                for (unsigned i = 0; i < data.cases.size(); ++i) {
                    MultiGetByOffsetCase& getCase = data.cases[i];
                    getCase.set().filter(baseValue);
                    if (getCase.set().isEmpty()) {
                        data.cases[i--] = data.cases.last();
                        data.cases.removeLast();
                        changed = true;
                    }
                }
                
                if (data.cases.size() != 1)
                    break;
                
                // A MultiGetByOffset with a double result exits if its value is not a number.
                if (node->hasDoubleResult() && data.cases[0].method().kind() == GetByOffsetMethod::Constant && !data.cases[0].method().constant()->value().isNumber())
                    break;

                emitGetByOffset(indexInBlock, node, baseValue, data.cases[0], data.identifierNumber);
                changed = true;
                break;
            }
                
            case MultiPutByOffset: {
                Edge baseEdge = node->child1();
                Node* base = baseEdge.node();
                MultiPutByOffsetData& data = node->multiPutByOffsetData();
                
                AbstractValue baseValue = m_state.forNode(base);

                m_interpreter.execute(indexInBlock); // Push CFA over this node after we get the state before.
                alreadyHandled = true; // Don't allow the default constant folder to do things to this.
                

                for (unsigned i = 0; i < data.variants.size(); ++i) {
                    PutByVariant& variant = data.variants[i];
                    variant.oldStructure().genericFilter([&] (Structure* structure) -> bool {
                        return baseValue.contains(m_graph.registerStructure(structure));
                    });
                    
                    if (variant.oldStructure().isEmpty()) {
                        data.variants[i--] = data.variants.last();
                        data.variants.removeLast();
                        changed = true;
                        continue;
                    }
                    
                    if (variant.kind() == PutByVariant::Transition
                        && variant.oldStructure().onlyStructure() == variant.newStructure()) {
                        variant = PutByVariant::replace(variant.identifier(), variant.oldStructure(), variant.offset(), variant.viaGlobalProxy());
                        changed = true;
                    }
                }

                if (data.variants.size() != 1)
                    break;
                
                emitPutByOffset(
                    indexInBlock, node, baseValue, data.variants[0], data.identifierNumber);
                changed = true;
                break;
            }

            case MultiDeleteByOffset: {
                Edge baseEdge = node->child1();
                Node* base = baseEdge.node();
                MultiDeleteByOffsetData& data = node->multiDeleteByOffsetData();

                AbstractValue baseValue = m_state.forNode(base);

                m_interpreter.execute(indexInBlock); // Push CFA over this node after we get the state before.
                alreadyHandled = true; // Don't allow the default constant folder to do things to this.

                for (unsigned i = 0; i < data.variants.size(); ++i) {
                    DeleteByVariant& variant = data.variants[i];

                    if (!baseValue.contains(m_graph.registerStructure(variant.oldStructure()))) {
                        data.variants[i--] = data.variants.last();
                        data.variants.removeLast();
                        changed = true;
                        continue;
                    }
                }

                if (data.variants.size() != 1)
                    break;

                emitDeleteByOffset(
                    indexInBlock, node, baseValue, data.variants[0], data.identifierNumber);
                changed = true;
                break;
            }
                
            case MatchStructure: {
                Edge baseEdge = node->child1();
                Node* base = baseEdge.node();
                MatchStructureData& data = node->matchStructureData();
                
                AbstractValue baseValue = m_state.forNode(base);

                m_interpreter.execute(indexInBlock); // Push CFA over this node after we get the state before.
                alreadyHandled = true; // Don't allow the default constant folder to do things to this.
                
                BooleanLattice result = BooleanLattice::Bottom;
                for (unsigned i = 0; i < data.variants.size(); ++i) {
                    if (!baseValue.contains(data.variants[i].structure)) {
                        data.variants[i--] = data.variants.last();
                        data.variants.removeLast();
                        changed = true;
                        continue;
                    }
                    result = leastUpperBoundOfBooleanLattices(
                        result,
                        data.variants[i].result ? BooleanLattice::True : BooleanLattice::False);
                }
                
                if (result == BooleanLattice::False || result == BooleanLattice::True) {
                    RegisteredStructureSet structureSet;
                    for (MatchStructureVariant& variant : data.variants)
                        structureSet.add(variant.structure);
                    addBaseCheck(indexInBlock, node, baseValue, structureSet);
                    m_graph.convertToConstant(
                        node, m_graph.freeze(jsBoolean(result == BooleanLattice::True)));
                    changed = true;
                }
                break;
            }
        
            case GetByIdDirect:
            case GetByIdDirectFlush:
            case GetById:
            case GetByIdFlush:
            case GetByIdMegamorphic:
            case GetPrivateNameById: {
                Edge childEdge = node->child1();
                Node* child = childEdge.node();
                CacheableIdentifier identifier = node->cacheableIdentifier();
                
                AbstractValue baseValue = m_state.forNode(child);

                m_interpreter.execute(indexInBlock); // Push CFA over this node after we get the state before.
                alreadyHandled = true; // Don't allow the default constant folder to do things to this.

                if (!Options::useAccessInlining())
                    break;

                if (!baseValue.m_structure.isFinite()
                    || (node->child1().useKind() == UntypedUse || (baseValue.m_type & ~SpecCell)))
                    break;

                GetByStatus::LookupMode lookupMode = node->propertyLookupMode();
                GetByStatus status = GetByStatus::computeFor(m_graph.globalObjectFor(node->origin.semantic), baseValue.m_structure.toStructureSet(), identifier, lookupMode);
                if (!status.isSimple())
                    break;


                auto addFilterStatus = [&] () {
                    m_insertionSet.insertNode(
                        indexInBlock, SpecNone, FilterGetByStatus, node->origin,
                        OpInfo(m_graph.m_plan.recordedStatuses().addGetByStatus(node->origin.semantic, status)),
                        Edge(child));
                };

                // AI already concluded this was a constant so we're safe to do so as well.
                if (AbstractValue constantResult = m_state.forNode(node); constantResult.value()) {
                    addFilterStatus();
                    m_graph.convertToConstant(node, constantResult.value());
                    changed = true;
                    break;
                }

                if (status.numVariants() == 1) {
                    auto variant = status[0];
                    if (!variant.conditionSet().isEmpty())
                        break;
                }

                for (unsigned i = status.numVariants(); i--;) {
                    if (!status[i].conditionSet().isEmpty())
                        break;
                }

                if (status.numVariants() == 1) {
                    unsigned identifierNumber = m_graph.identifiers().ensure(identifier.uid());
                    addFilterStatus();
                    emitGetByOffset(indexInBlock, node, baseValue, status[0], identifierNumber);
                    changed = true;
                    break;
                }

                if (!m_graph.m_plan.isFTL())
                    break;
                
                unsigned identifierNumber = m_graph.identifiers().ensure(identifier.uid());
                addFilterStatus();
                MultiGetByOffsetData* data = m_graph.m_multiGetByOffsetData.add();
                for (const GetByVariant& variant : status.variants()) {
                    data->cases.append(
                        MultiGetByOffsetCase(
                            *m_graph.addStructureSet(variant.structureSet()),
                            GetByOffsetMethod::load(variant.offset())));
                }
                data->identifierNumber = identifierNumber;
                node->convertToMultiGetByOffset(data);
                changed = true;
                break;
            }
                
            case PutPrivateNameById: {
                bool isDirect = true;
                tryFoldAsPutByOffset(node, indexInBlock, node->child1(), node->child2(), isDirect, node->privateFieldPutKind(), changed, alreadyHandled);
                break;
            }

            case PutById:
            case PutByIdDirect:
            case PutByIdFlush:
            case PutByIdMegamorphic: {
                bool isDirect = node->op() == PutByIdDirect;
                tryFoldAsPutByOffset(node, indexInBlock, node->child1(), node->child2(), isDirect, PrivateFieldPutKind::none(), changed, alreadyHandled);
                break;
            }

            case InByVal:
            case InByValMegamorphic: {
                if (auto identifier = tryFoldConstantPropertyKey(node->child2())) {
                    m_insertionSet.insertCheck(m_graph, indexInBlock, node);
                    node->convertToInByIdMaybeMegamorphic(m_graph, *identifier);
                    changed = true;
                }
                break;
            }

            case GetByVal:
            case GetByValMegamorphic: {
                UseKind baseUseKind = m_graph.child(node, 0).useKind();
                if ((baseUseKind == ObjectUse || (node->op() == GetByValMegamorphic && baseUseKind == CellUse)) && node->arrayMode().type() == Array::Generic) {
                    if (auto identifier = tryFoldConstantPropertyKey(m_graph.child(node, 1))) {
                        m_insertionSet.insertCheck(m_graph, indexInBlock, node);
                        node->convertToGetByIdMaybeMegamorphic(m_graph, *identifier);
                        changed = true;
                    }
                }
                break;
            }

            case PutByVal:
            case PutByValMegamorphic: {
                Edge baseEdge = m_graph.child(node, 0);
                Edge propertyEdge = m_graph.child(node, 1);
                if (baseEdge.useKind() == CellUse
                    && (propertyEdge.useKind() == StringUse || propertyEdge.useKind() == SymbolUse)
                    && node->arrayMode().modeForPut().type() == Array::Generic) {
                    if (auto identifier = tryFoldConstantPropertyKey(propertyEdge)) {
                        m_insertionSet.insertCheck(m_graph, indexInBlock, node);
                        node->convertToPutByIdMaybeMegamorphic(m_graph, *identifier);
                        changed = true;
                    }
                }
                break;
            }

            case PutByValDirect: {
                Edge baseEdge = m_graph.child(node, 0);
                Edge propertyEdge = m_graph.child(node, 1);
                Edge valueEdge = m_graph.child(node, 2);
                if (baseEdge.useKind() == CellUse
                    && (propertyEdge.useKind() == StringUse || propertyEdge.useKind() == SymbolUse)
                    && node->arrayMode().modeForPut().type() == Array::Generic) {
                    if (auto identifier = tryFoldConstantPropertyKey(propertyEdge)) {
                        m_insertionSet.insertCheck(m_graph, indexInBlock, node);
                        node->convertToPutByIdDirect(m_graph, Edge(baseEdge.node(), CellUse), Edge(valueEdge.node()), *identifier, node->ecmaMode());
                        changed = true;
                    }
                }
                break;
            }

            case DeleteByVal: {
                if (auto identifier = tryFoldConstantPropertyKey(node->child2())) {
                    m_insertionSet.insertCheck(m_graph, indexInBlock, node);
                    node->convertToDeleteById(*identifier);
                    changed = true;
                }
                break;
            }

            case HasOwnProperty: {
                AbstractValue& baseValue = m_state.forNode(node->child1());
                if (!baseValue.m_structure.isFinite() || !baseValue.m_structure.size())
                    break;

                bool keyIsValid = false;
                RefPtr<UniquedStringImpl> uid;
                if (JSValue keyValue = m_state.forNode(node->child2()).value()) {
                    if (keyValue.isSymbol()) {
                        Symbol* symbol = asSymbol(keyValue);
                        if (!symbol->uid().isPrivate()) {
                            uid = &symbol->uid();
                            keyIsValid = true;
                        }
                    } else if (keyValue.isString()) {
                        if (const StringImpl* impl = asString(keyValue)->tryGetValueImpl()) {
                            if (!parseIndex(*impl)) {
                                uid = AtomStringImpl::lookUp(const_cast<StringImpl*>(impl));
                                keyIsValid = true;
                            }
                        }
                    }
                } else if (String string = node->child2()->tryGetString(StringImpl::MaxLength); !string.isNull()) {
                    if (!parseIndex(*string.impl())) {
                        uid = AtomStringImpl::lookUp(string.impl());
                        keyIsValid = true;
                    }
                }
                if (!keyIsValid)
                    break;

                BooleanLattice result = BooleanLattice::Bottom;
                SUPPRESS_UNCOUNTED_LAMBDA_CAPTURE baseValue.m_structure.forEach([&, uid = uid.get()](RegisteredStructure registered) {
                    Structure* structure = registered.get();
                    if (!structure->typeInfo().isObject()
                        || structure->typeInfo().type() == GlobalProxyType
                        || structure->isDictionary()
                        || structure->typeInfo().overridesGetOwnPropertySlot()
                        || structure->typeInfo().prohibitsPropertyCaching()
                        || !structure->propertyAccessesAreCacheable()
                        || !structure->propertyAccessesAreCacheableForAbsence()
                        || structure->takesSlowPathInDFGForImpureProperty()
                        || structure->hasNonReifiedStaticProperties()) {
                        result = BooleanLattice::Top;
                        return;
                    }
                    bool hasOwn = uid && structure->getConcurrently(uid) != invalidOffset;
                    result = leastUpperBoundOfBooleanLattices(result, hasOwn ? BooleanLattice::True : BooleanLattice::False);
                });

                if (result == BooleanLattice::True || result == BooleanLattice::False) {
                    m_insertionSet.insertCheck(m_graph, indexInBlock, node);
                    m_graph.convertToConstant(node, m_graph.freeze(jsBoolean(result == BooleanLattice::True)));
                    changed = true;
                }
                break;
            }

            case ToPrimitive: {
                if (m_state.forNode(node->child1()).m_type & ~(SpecFullNumber | SpecBoolean | SpecString | SpecSymbol | SpecBigInt))
                    break;
                
                node->convertToIdentity();
                changed = true;
                break;
            }

            case ToPropertyKey: {
                if (m_state.forNode(node->child1()).m_type & ~(SpecString | SpecSymbol))
                    break;

                node->convertToIdentity();
                changed = true;
                break;
            }

            case ToPropertyKeyOrNumber: {
                if (m_state.forNode(node->child1()).m_type & ~(SpecFullNumber | SpecString | SpecSymbol))
                    break;

                node->convertToIdentity();
                changed = true;
                break;
            }

            case ToThis: {
                ToThisResult result = isToThisAnIdentity(node->ecmaMode(), m_state.forNode(node->child1()));
                if (result == ToThisResult::Identity) {
                    node->convertToIdentity();
                    changed = true;
                    break;
                }
                if (result == ToThisResult::GlobalThis) {
                    node->convertToGetGlobalThis();
                    changed = true;
                    break;
                }
                break;
            }

            case CreateThis: {
                if (JSValue base = m_state.forNode(node->child1()).m_value) {
                    if (auto* function = dynamicDowncast<JSFunction>(base)) {
                        if (FunctionRareData* rareData = function->rareData()) {
                            if (rareData->allocationProfileWatchpointSet().isStillValid() && m_graph.isWatchingStructureCacheClearedWatchpoint(node)) {
                                Structure* structure = rareData->objectAllocationStructure();
                                JSObject* prototype = rareData->objectAllocationPrototype();
                                if (structure
                                    && (structure->hasMonoProto() || prototype)) {
                                    m_graph.freeze(rareData);
                                    m_graph.watchpoints().addLazily(rareData->allocationProfileWatchpointSet());
                                    node->convertToNewObject(m_graph.registerStructure(structure));

                                    if (structure->hasPolyProto()) {
                                        StorageAccessData* data = m_graph.m_storageAccessData.add();
                                        data->offset = knownPolyProtoOffset;
                                        data->identifierNumber = m_graph.identifiers().ensure(Identifiers::polyProtoPrivateName().impl());
                                        NodeOrigin origin = node->origin.withInvalidExit();
                                        Node* prototypeNode = m_insertionSet.insertConstant(
                                            indexInBlock + 1, origin, m_graph.freeze(prototype));

                                        ASSERT(isInlineOffset(knownPolyProtoOffset));
                                        m_insertionSet.insertNode(
                                            indexInBlock + 1, SpecNone, PutByOffset, origin, OpInfo(data),
                                            Edge(node, KnownStorageUse), Edge(node, KnownCellUse), Edge(prototypeNode, UntypedUse));
                                    }
                                    changed = true;
                                    break;
                                }
                            }
                        }
                    }
                }
                break;
            }

            case CreatePromise: {
                JSGlobalObject* globalObject = m_graph.globalObjectFor(node->origin.semantic);
                if (JSValue base = m_state.forNode(node->child1()).m_value) {
                    if (base == globalObject->promiseConstructor()) {
                        node->convertToNewPromise(m_graph.registerStructure(globalObject->promiseStructure()));
                        changed = true;
                        break;
                    }
                    if (auto* function = dynamicDowncast<JSFunction>(base)) {
                        if (FunctionRareData* rareData = function->rareData()) {
                            if (rareData->allocationProfileWatchpointSet().isStillValid() && m_graph.isWatchingStructureCacheClearedWatchpoint(node)) {
                                Structure* structure = rareData->internalFunctionAllocationStructure();
                                if (structure
                                    && structure->classInfoForCells() == JSPromise::info()
                                    && structure->realm() == globalObject) {
                                    m_graph.freeze(rareData);
                                    m_graph.watchpoints().addLazily(rareData->allocationProfileWatchpointSet());
                                    node->convertToNewPromise(m_graph.registerStructure(structure));
                                    changed = true;
                                    break;
                                }
                            }
                        }
                    }
                }
                break;
            }

            case CreateGenerator:
            case CreateAsyncGenerator: {
                auto foldConstant = [&] (const ClassInfo* classInfo) {
                    JSGlobalObject* globalObject = m_graph.globalObjectFor(node->origin.semantic);
                    if (JSValue base = m_state.forNode(node->child1()).m_value) {
                        if (auto* function = dynamicDowncast<JSFunction>(base)) {
                            if (FunctionRareData* rareData = function->rareData()) {
                                if (rareData->allocationProfileWatchpointSet().isStillValid() && m_graph.isWatchingStructureCacheClearedWatchpoint(node)) {
                                    Structure* structure = rareData->internalFunctionAllocationStructure();
                                    if (structure
                                        && structure->classInfoForCells() == classInfo
                                        && structure->realm() == globalObject) {
                                        m_graph.freeze(rareData);
                                        m_graph.watchpoints().addLazily(rareData->allocationProfileWatchpointSet());
                                        node->convertToNewInternalFieldObject(m_graph.registerStructure(structure));
                                        changed = true;
                                        return;
                                    }
                                }
                            }
                        }
                    }
                };

                switch (node->op()) {
                case CreateGenerator:
                    foldConstant(JSGenerator::info());
                    break;
                case CreateAsyncGenerator:
                    foldConstant(JSAsyncGenerator::info());
                    break;
                default:
                    RELEASE_ASSERT_NOT_REACHED();
                    break;
                }
                break;
            }

            case ObjectCreate: {
                if (JSValue base = m_state.forNode(node->child1()).m_value) {
                    JSGlobalObject* globalObject = m_graph.globalObjectFor(node->origin.semantic);
                    Structure* structure = nullptr;
                    if (base.isNull())
                        structure = globalObject->nullPrototypeObjectStructure();
                    else if (base.isObject()) {
                        // Having a bad time clears the structureCache, and so it should invalidate this structure.
                        if (m_graph.isWatchingStructureCacheClearedWatchpoint(node))
                            structure = globalObject->structureCache().emptyObjectStructureConcurrently(base.getObject(), JSFinalObject::defaultInlineCapacity);
                    }
                    
                    if (structure) {
                        m_interpreter.execute(indexInBlock); // Push CFA over this node after we get the state before.
                        alreadyHandled = true; // Don't allow the default constant folder to do things to this.
                        m_insertionSet.insertCheck(indexInBlock, node->origin, node->children);
                        node->convertToNewObject(m_graph.registerStructure(structure));
                        changed = true;
                        break;
                    }
                }
                break;
            }

            case ObjectKeys:
            case ObjectGetOwnPropertyNames:
            case ObjectGetOwnPropertySymbols:
            case ReflectOwnKeys: {
                if (node->child1().useKind() == ObjectUse) {
                    auto& structureSet = m_state.forNode(node->child1()).m_structure;
                    if (structureSet.isFinite() && structureSet.size() == 1) {
                        RegisteredStructure structure = structureSet.onlyStructure();
                        if (auto* rareData = structure->rareDataConcurrently()) {
                            if (auto* immutableButterfly = rareData->cachedPropertyNamesConcurrently(node->cachedPropertyNamesKind())) {
                                if (m_graph.isWatchingHavingABadTimeWatchpoint(node)) {
                                    m_interpreter.execute(indexInBlock); // Push CFA over this node after we get the state before.
                                    alreadyHandled = true; // Don't allow the default constant folder to do things to this.
                                    m_insertionSet.insertCheck(indexInBlock, node->origin, node->children);
                                    node->convertToNewArrayBuffer(m_graph.freeze(immutableButterfly));
                                    changed = true;
                                    break;
                                }
                            }
                        }
                    }
                }
                break;
            }

            case NewArrayWithSpread: {
                if (m_graph.isWatchingHavingABadTimeWatchpoint(node)) {
                    BitVector* bitVector = node->bitVector();
                    if (node->numChildren() == 1 && bitVector->get(0)) {
                        Edge use = m_graph.varArgChild(node, 0);
                        if (use->op() == PhantomSpread) {
                            if (use->child1()->op() == PhantomNewArrayBuffer) {
                                auto* immutableButterfly = use->child1()->castOperand<JSCellButterfly*>();
                                if (hasContiguous(immutableButterfly->indexingType())) {
                                    node->convertToNewArrayBuffer(m_graph.freeze(immutableButterfly));
                                    changed = true;
                                    break;
                                }
                            }
                        }
                    }
                }
                break;
            }

            case NewArray: {
                // Splitting a small literal array into a butterfly, an array, and initializing stores
                // is the form object allocation sinking can eliminate.
                constexpr unsigned maxNewArraySizeToSplitForSinking = 8;
                if (!m_graph.m_plan.isFTL() || m_graph.m_form != SSA)
                    break;
                if (!Options::useObjectAllocationSinking() || !Options::useArrayAllocationSinking())
                    break;
                unsigned length = node->numChildren();
                if (!length || length > maxNewArraySizeToSplitForSinking || node->indexingType() != ArrayWithContiguous)
                    break;

                bool hasOnlyUntypedValues = true;
                for (unsigned i = 0; i < length; ++i) {
                    if (m_graph.varArgChild(node, i).useKind() != UntypedUse) {
                        hasOnlyUntypedValues = false;
                        break;
                    }
                }
                if (!hasOnlyUntypedValues)
                    break;
                if (!m_graph.isWatchingHavingABadTimeWatchpoint(node) || !m_graph.isWatchingArrayPrototypeChainIsSaneWatchpoint(node))
                    break;

                m_interpreter.execute(indexInBlock);
                alreadyHandled = true;

                Node* size = m_insertionSet.insertConstant(indexInBlock, node->origin, jsNumber(length));
                Edge sizeEdge(size, Int32Use, IsProved);
                Node* butterfly = m_insertionSet.insertNode(indexInBlock, SpecNone, NewButterflyWithSize, node->origin, OpInfo(node->indexingType()), OpInfo(node->vectorLengthHint()), sizeEdge);

                NodeOrigin storeOrigin = node->origin.withInvalidExit();
                ArrayMode mode(Array::Contiguous, Array::Array, Array::Write);
                for (unsigned i = 0; i < length; ++i) {
                    Edge value = m_graph.varArgChild(node, i);
                    Node* index = m_insertionSet.insertConstant(indexInBlock + 1, storeOrigin, jsNumber(i));
                    unsigned start = m_graph.m_varArgChildren.size();
                    m_graph.m_varArgChildren.append(Edge(node, KnownCellUse));
                    m_graph.m_varArgChildren.append(Edge(index, KnownInt32Use));
                    m_graph.m_varArgChildren.append(value);
                    m_graph.m_varArgChildren.append(Edge(butterfly, KnownStorageUse));
                    m_graph.m_varArgChildren.constructAndAppend();
                    m_insertionSet.insertNode(indexInBlock + 1, SpecNone, Node::VarArg, PutByValDirectResolved, storeOrigin,
                        OpInfo(mode.asWord()), OpInfo(ECMAMode::strict()), start, m_graph.m_varArgChildren.size() - start);
                }
                node->convertToNewArrayWithButterfly(sizeEdge, butterfly);
                if (node->origin.exitOK)
                    m_insertionSet.insertNode(indexInBlock + 1, SpecNone, ExitOK, node->origin);
                changed = true;
                break;
            }

            case NewArrayWithSize: {
                if (m_graph.isWatchingHavingABadTimeWatchpoint(node)) {
                    if (node->child1().useKind() == Int32Use && node->child1()->isInt32Constant()) {
                        int32_t length = node->child1()->asInt32();
                        if (0 <= length
                            && length < MIN_ARRAY_STORAGE_CONSTRUCTION_LENGTH
                            && !hasAnyArrayStorage(node->indexingType())) {
                                m_interpreter.execute(indexInBlock); // Push CFA over this node after we get the state before.
                                alreadyHandled = true; // Don't allow the default constant folder to do things to this.

                                Node* butterfly = m_insertionSet.insertNode(indexInBlock, SpecNone, NewButterflyWithSize, node->origin, OpInfo(node->indexingType()), OpInfo(node->vectorLengthHint()), node->child1());
                                node->convertToNewArrayWithButterfly(node->child1(), butterfly);
                                changed = true;
                        }
                    }
                }
                break;
            }

            case ResolveRope: {
                if (!m_state.forNode(node->child1()).isType(SpecStringResolved))
                    break;

                node->convertToIdentity();
                changed = true;
                break;
            }

            case ToNumber:
            case CallNumberConstructor: {
                if (node->child1().useKind() != UntypedUse)
                    break;
                if (m_state.forNode(node->child1()).m_type & ~SpecBytecodeNumber)
                    break;

                node->convertToIdentity();
                changed = true;
                break;
            }

            case ToNumeric: {
                if (m_state.forNode(node->child1()).m_type & ~(SpecBytecodeNumber | SpecBigInt))
                    break;

                node->convertToIdentity();
                changed = true;
                break;
            }

            case NormalizeMapKey: {
                SpeculatedType typesNeedingNormalization = (SpecFullNumber & ~SpecInt32Only) | SpecHeapBigInt;
                if (m_state.forNode(node->child1()).m_type & typesNeedingNormalization)
                    break;

                node->convertToIdentity();
                changed = true;
                break;
            }

            case ParseInt: {
                AbstractValue& value = m_state.forNode(node->child1());
                if (!value.m_type || (value.m_type & ~SpecInt32Only))
                    break;

                JSValue radix;
                if (!node->child2())
                    radix = jsNumber(0);
                else
                    radix = m_state.forNode(node->child2()).m_value;

                if (!radix.isInt32())
                    break;

                if (radix.asNumber() == 0 || radix.asNumber() == 10) {
                    node->child2() = Edge();
                    node->convertToIdentity();
                    changed = true;
                }

                break;
            }

            case FunctionBind: {
                if (m_graph.m_plan.isUnlinked())
                    break;

                // Don't constant fold for tainted code
                if (m_graph.m_profiledBlock->couldBeTainted())
                    break;

                JSGlobalObject* globalObject = m_graph.globalObjectFor(node->origin.semantic);
                Edge target = m_graph.child(node, 0);
                AbstractValue& targetValue = m_state.forNode(target);
                auto& structureSet = targetValue.m_structure;
                if (!(targetValue.m_type & ~SpecFunction) && structureSet.isFinite() && structureSet.size() >= 1) {
                    bool allCanSkip = true;
                    structureSet.forEach([&](RegisteredStructure structure) {
                        if (!JSBoundFunction::canSkipNameAndLengthMaterialization(globalObject, structure.get()))
                            allCanSkip = false;
                    });
                    if (allCanSkip) {
                        node->convertToNewBoundFunction(m_graph.freeze(m_graph.m_vm.getBoundFunction(/* isJSFunction */ true, SourceTaintedOrigin::Untainted)));
                        changed = true;
                        break;
                    }
                }
                break;
            }

            case NumberToStringWithRadix: {
                JSValue radixValue = m_state.forNode(node->child2()).m_value;
                if (radixValue && radixValue.isInt32()) {
                    int32_t radix = radixValue.asInt32();
                    if (2 <= radix && radix <= 36) {
                        if (radix == 10 && node->child1()->shouldSpeculateNumber()) {
                            node->setOpAndDefaultFlags(ToString);
                            node->clearFlags(NodeMustGenerate);
                            node->child2() = Edge();
                        } else
                            node->convertToNumberToStringWithValidRadixConstant(radix);
                        changed = true;
                        break;
                    }
                }
                break;
            }

            case ObjectDefineProperty: {
                Edge keyEdge = node->child2();
                bool canFoldKey = false;
                switch (keyEdge.useKind()) {
                case StringUse:
                case SymbolUse:
                case Int32Use:
                case NumberUse:
                    canFoldKey = true;
                    break;
                case UntypedUse: {
                    SpeculatedType keyType = m_state.forNode(keyEdge).m_type;
                    canFoldKey = keyType && !(keyType & SpecObject);
                    break;
                }
                default:
                    RELEASE_ASSERT_NOT_REACHED();
                    break;
                }
                if (!canFoldKey)
                    break;

                JSGlobalObject* globalObject = m_graph.globalObjectFor(node->origin.semantic);

                AbstractValue& descriptor = m_state.forNode(node->child3());
                RegisteredStructure registered = descriptor.m_structure.onlyStructure();
                if (!registered)
                    break;

                Structure* descriptorStructure = registered.get();
                if (descriptorStructure->typeInfo().type() != FinalObjectType)
                    break;
                // Common (not Enumeration) is enough: we only read six named offsets below and never
                // iterate indexed storage, so indexed properties on the descriptor cannot affect the fold.
                if (!descriptorStructure->canPerformFastPropertyEnumerationCommon())
                    break;
                // CacheableDictionary (and UncacheableDictionary) is not usable here as it can add more properties without transition.
                // This means we may start seeing new descriptor related properties while compiler believes we will not have them.
                if (descriptorStructure->isDictionary())
                    break;
                if (descriptorStructure->hasNonReifiedStaticProperties())
                    break;
                if (descriptorStructure->hasPolyProto())
                    break;

                JSValue descriptorPrototype = descriptorStructure->storedPrototype();
                bool hasNullPrototype = descriptorPrototype.isNull();
                bool hasObjectPrototype = descriptorPrototype == globalObject->objectPrototype();
                if (!hasNullPrototype && !hasObjectPrototype)
                    break;

                std::array<UniquedStringImpl*, Node::numberOfDescriptorSlots> descriptorKeyImpls = {
                    Identifiers::enumerableAtom().impl(),
                    Identifiers::configurableAtom().impl(),
                    Identifiers::valueAtom().impl(),
                    Identifiers::writableAtom().impl(),
                    Identifiers::getAtom().impl(),
                    Identifiers::setAtom().impl(),
                };

                std::array<PropertyOffset, Node::numberOfDescriptorSlots> offsets;
                offsets.fill(invalidOffset);

                bool ok = true;
                descriptorStructure->forEachPropertyConcurrently([&](const PropertyTableEntry& entry) -> bool {
                    // The structure's getter/setter summary bit can be stale on a compiler thread, so reading
                    // an accessor slot by offset would pass its GetterSetter cell as the descriptor's value.
                    if (entry.attributes() & PropertyAttribute::AccessorOrCustomAccessorOrValue) {
                        ok = false;
                        return false;
                    }

                    UniquedStringImpl* impl = entry.key();
                    for (unsigned i = 0; i < Node::numberOfDescriptorSlots; ++i) {
                        if (impl == descriptorKeyImpls[i]) {
                            offsets[i] = entry.offset();
                            return true;
                        }
                    }
                    ok = false;
                    return false;
                });
                if (!ok)
                    break;

                // If [[Prototype]] is null, we do not need to watch these watchpoints.
                if (hasObjectPrototype) {
                    if (globalObject->propertyDescriptorFastPathWatchpointSet().state() != IsWatched)
                        break;
                    if (!globalObject->objectPrototypeChainIsSaneWatchpointSet().isStillValid())
                        break;

                    m_graph.watchpoints().addLazily(globalObject->propertyDescriptorFastPathWatchpointSet());
                    m_graph.watchpoints().addLazily(globalObject->objectPrototypeChainIsSaneWatchpointSet());
                }

                m_interpreter.execute(indexInBlock);
                alreadyHandled = true;
                if (!m_state.isValid())
                    break;

                NodeOrigin origin = node->origin;
                Edge targetEdge = node->child1();
                Edge descriptorEdge = node->child3();

                m_insertionSet.insertCheck(m_graph, indexInBlock, node);

                std::array<Edge, Node::numberOfDescriptorSlots> slotEdges;
                Node* butterfly = nullptr;
                Node* emptyConstant = nullptr;
                for (unsigned i = 0; i < Node::numberOfDescriptorSlots; ++i) {
                    if (offsets[i] != invalidOffset) {
                        unsigned identifierNumber = m_graph.identifiers().ensure(descriptorKeyImpls[i]);
                        Edge storageEdge;
                        if (isInlineOffset(offsets[i]))
                            storageEdge = Edge(descriptorEdge.node(), KnownStorageUse);
                        else {
                            if (!butterfly)
                                butterfly = m_insertionSet.insertNode(indexInBlock, SpecNone, GetButterfly, origin, Edge(descriptorEdge.node(), KnownCellUse));
                            storageEdge = Edge(butterfly, KnownStorageUse);
                        }
                        StorageAccessData& data = *m_graph.m_storageAccessData.add();
                        data.offset = offsets[i];
                        data.identifierNumber = identifierNumber;
                        Node* getByOffset = m_insertionSet.insertNode(indexInBlock, SpecBytecodeTop, GetByOffset, origin, OpInfo(&data), storageEdge, Edge(descriptorEdge.node(), KnownCellUse));
                        slotEdges[i] = Edge(getByOffset, UntypedUse);
                    } else {
                        if (!emptyConstant)
                            emptyConstant = m_insertionSet.insertConstant(indexInBlock, origin, JSValue());
                        slotEdges[i] = Edge(emptyConstant, UntypedUse);
                    }
                }

                node->convertToObjectDefinePropertyFromFields(
                    m_graph,
                    Edge(targetEdge.node(), ObjectUse),
                    Edge(keyEdge.node(), keyEdge.useKind()),
                    slotEdges[Node::EnumerableSlot],
                    slotEdges[Node::ConfigurableSlot],
                    slotEdges[Node::ValueSlot],
                    slotEdges[Node::WritableSlot],
                    slotEdges[Node::GetSlot],
                    slotEdges[Node::SetSlot]);

                changed = true;
                break;
            }

            case ObjectDefinePropertyFromFields: {
                ASSERT(node->numChildren() == 8);

                auto slotEdge = [&](unsigned i) -> Edge {
                    return m_graph.varArgChild(node, 2 + i);
                };

                auto isAbsent = [&](Edge edge) -> bool {
                    auto* n = edge.node();
                    return n->isConstant() && !n->constant()->value();
                };

                auto asBoolAttribute = [&](Edge edge) -> std::optional<bool> {
                    JSValue v = m_state.forNode(edge).m_value;
                    if (!v)
                        return std::nullopt;
                    switch (v.pureToBoolean()) {
                    case TriState::True:
                        return true;
                    case TriState::False:
                        return false;
                    case TriState::Indeterminate:
                        return std::nullopt;
                    }
                    return std::nullopt;
                };

                auto isProvenCallable = [&](Edge edge) -> bool {
                    auto& value = m_state.forNode(edge);
                    return value.m_type != SpecNone && value.isType(SpecFunction);
                };

                bool getAbsent = isAbsent(slotEdge(Node::GetSlot));
                bool setAbsent = isAbsent(slotEdge(Node::SetSlot));
                bool valueAbsent = isAbsent(slotEdge(Node::ValueSlot));
                bool writableAbsent = isAbsent(slotEdge(Node::WritableSlot));
                bool enumerableAbsent = isAbsent(slotEdge(Node::EnumerableSlot));
                bool configurableAbsent = isAbsent(slotEdge(Node::ConfigurableSlot));

                auto tryBuildBaseAttributes = [&]() -> std::optional<DefinePropertyAttributes> {
                    DefinePropertyAttributes attrs;
                    if (!enumerableAbsent) {
                        auto b = asBoolAttribute(slotEdge(Node::EnumerableSlot));
                        if (!b)
                            return std::nullopt;
                        attrs.setEnumerable(*b);
                    }
                    if (!configurableAbsent) {
                        auto b = asBoolAttribute(slotEdge(Node::ConfigurableSlot));
                        if (!b)
                            return std::nullopt;
                        attrs.setConfigurable(*b);
                    }
                    return attrs;
                };

                NodeOrigin origin = node->origin;
                Edge targetEdge = m_graph.varArgChild(node, 0);
                Edge keyEdge = m_graph.varArgChild(node, 1);

                if (getAbsent && setAbsent) {
                    // DefineDataProperty (covers generic descriptors too). The follow-up
                    // DefineDataProperty → PutByIdDirect lowering runs on the next iteration via
                    // the DefineDataProperty case, so we don't chain it here.
                    auto attrsOpt = tryBuildBaseAttributes();
                    if (!attrsOpt)
                        break;

                    DefinePropertyAttributes attrs = *attrsOpt;
                    if (!writableAbsent) {
                        auto b = asBoolAttribute(slotEdge(Node::WritableSlot));
                        if (!b)
                            break;
                        attrs.setWritable(*b);
                    }

                    // Execute the original ObjectDefinePropertyFromFields (clobbers world) on the
                    // unmodified node so the state we propagate matches what the converted
                    // DefineDataProperty's clobber would produce; then set alreadyHandled so the
                    // main loop doesn't re-execute.
                    m_interpreter.execute(indexInBlock);
                    alreadyHandled = true;

                    Node* valueNode;
                    if (valueAbsent)
                        valueNode = m_insertionSet.insertConstant(indexInBlock, origin, jsUndefined());
                    else {
                        attrs.setValue();
                        valueNode = slotEdge(Node::ValueSlot).node();
                    }

                    Node* attrsNode = m_insertionSet.insertConstant(indexInBlock, origin, jsNumber(static_cast<int32_t>(attrs.rawRepresentation())));

                    node->convertToDefineDataProperty(
                        m_graph,
                        Edge(targetEdge.node(), ObjectUse),
                        Edge(keyEdge.node(), keyEdge.useKind()),
                        Edge(valueNode, UntypedUse),
                        Edge(attrsNode, Int32Use));

                    changed = true;
                    break;
                }

                if (valueAbsent && writableAbsent && (!getAbsent || !setAbsent)) {
                    // DefineAccessorProperty. Each present side must be provably callable (DefineAccessorProperty
                    // speculates CellUse and the runtime dereferences it when hasGet/hasSet is set). For the
                    // absent side we reuse the present side's cell as a dummy — toPropertyDescriptor skips it
                    // when the corresponding hasGet/hasSet bit is unset, so the value is never observed.
                    if (!getAbsent && !isProvenCallable(slotEdge(Node::GetSlot)))
                        break;
                    if (!setAbsent && !isProvenCallable(slotEdge(Node::SetSlot)))
                        break;

                    auto attrsOpt = tryBuildBaseAttributes();
                    if (!attrsOpt)
                        break;

                    DefinePropertyAttributes attrs = *attrsOpt;
                    if (!getAbsent)
                        attrs.setGet();
                    if (!setAbsent)
                        attrs.setSet();

                    // See the DefineDataProperty branch above for the execute/alreadyHandled rationale.
                    m_interpreter.execute(indexInBlock);
                    alreadyHandled = true;

                    Node* getterNode = getAbsent ? slotEdge(Node::SetSlot).node() : slotEdge(Node::GetSlot).node();
                    Node* setterNode = setAbsent ? slotEdge(Node::GetSlot).node() : slotEdge(Node::SetSlot).node();

                    Node* attrsNode = m_insertionSet.insertConstant(indexInBlock, origin, jsNumber(static_cast<int32_t>(attrs.rawRepresentation())));

                    node->convertToDefineAccessorProperty(
                        m_graph,
                        Edge(targetEdge.node(), ObjectUse),
                        Edge(keyEdge.node(), keyEdge.useKind()),
                        Edge(getterNode, CellUse),
                        Edge(setterNode, CellUse),
                        Edge(attrsNode, Int32Use));

                    changed = true;
                    break;
                }

                break;
            }

            case DefineDataProperty: {
                if (tryFoldDefineDataPropertyToPutByIdDirect(node, indexInBlock)) {
                    alreadyHandled = true;
                    changed = true;
                }
                break;
            }

            case Check: {
                alreadyHandled = true;
                m_interpreter.execute(indexInBlock);
                for (unsigned i = 0; i < AdjacencyList::Size; ++i) {
                    Edge edge = node->children.child(i);
                    if (!edge)
                        break;
                    if (edge.isProved() || edge.willNotHaveCheck()) {
                        node->children.removeEdge(i--);
                        changed = true;
                    }
                }
                break;
            }

            case CheckVarargs: {
                alreadyHandled = true;
                m_interpreter.execute(indexInBlock);
                unsigned targetIndex = 0;
                for (unsigned i = 0; i < node->numChildren(); ++i) {
                    Edge& edge = m_graph.varArgChild(node, i);
                    if (!edge)
                        continue;
                    if (edge.isProved() || edge.willNotHaveCheck()) {
                        edge = Edge();
                        changed = true;
                        continue;
                    }
                    Edge& dst = m_graph.varArgChild(node, targetIndex++);
                    std::swap(dst, edge);
                }
                node->children.setNumChildren(targetIndex);
                break;
            }

            case StrCat: {
                bool goodToGo = true;
                m_graph.doToChildren(
                    node,
                    [&](Edge& edge) {
                        if (m_state.forNode(edge).isType(SpecString))
                            return;
                        goodToGo = false;
                    });
                if (!goodToGo)
                    break;

                node->setOpAndDefaultFlags(MakeRope);
                m_graph.doToChildren(
                    node,
                    [&] (Edge& edge) {
                        edge.setUseKind(KnownStringUse);
                    });
                changed = true;
                [[fallthrough]];
            }

            case MakeRope:
            case MakeAtomString: {
                for (unsigned i = 0; i < AdjacencyList::Size; ++i) {
                    Edge& edge = node->children.child(i);
                    if (!edge)
                        break;
                    JSValue childConstant = m_state.forNode(edge).value();
                    if (!childConstant)
                        continue;
                    if (!childConstant.isString())
                        continue;
                    if (asString(childConstant)->length())
                        continue;

                    // Don't allow the MakeRope to have zero children.
                    if (!i && !node->child2())
                        break;

                    node->children.removeEdge(i--);
                    changed = true;
                }

                if (!node->child2()) {
                    ASSERT(!node->child3());
                    if (node->op() != MakeAtomString || m_state.forNode(node->child1()).isType(SpecStringIdent)) {
                        node->convertToIdentity();
                        changed = true;
                    }
                }
                break;
            }

            case CheckTypeInfoFlags: {
                const AbstractValue& abstractValue = m_state.forNode(node->child1());
                unsigned bits = node->typeInfoOperand();
                ASSERT(bits);

                if (JSValue value = abstractValue.value()) {
                    if (value.isCell()) {
                        // This works because if we see a cell here, we know it's fully constructed
                        // and we can read its inline type info flags. These flags don't change over the
                        // object's lifetime.
                        if ((value.asCell()->inlineTypeFlags() & bits) == bits) {
                            eliminated = true;
                            node->remove(m_graph);
                            break;
                        }
                    }
                }

                if (abstractValue.m_structure.isFinite()) {
                    bool ok = true;
                    abstractValue.m_structure.forEach([&] (RegisteredStructure structure) {
                        ok &= (structure->typeInfo().inlineTypeFlags() & bits) == bits;
                    });
                    if (ok) {
                        eliminated = true;
                        node->remove(m_graph);
                        break;
                    }
                }

                break;
            }

            case HasStructureWithFlags: {
                const AbstractValue& child = m_state.forNode(node->child1());
                unsigned flags = node->structureFlags();
                ASSERT(flags);

                if (Structure::bitFieldFlagsCantBeChangedWithoutTransition(flags) && child.m_type && !(child.m_type & ~SpecCell) && child.m_structure.isFinite()) {
                    bool canFoldToTrue = true;
                    bool canFoldToFalse = true;

                    child.m_structure.forEach([&] (RegisteredStructure structure) {
                        bool notDictionary = !structure->isDictionary();
                        bool hasAnyOfBitFieldFlags = structure->hasAnyOfBitFieldFlags(flags);

                        canFoldToTrue &= notDictionary && hasAnyOfBitFieldFlags;
                        canFoldToFalse &= notDictionary && !hasAnyOfBitFieldFlags;
                    });

                    if (canFoldToTrue) {
                        m_graph.convertToConstant(node, jsBoolean(true));
                        changed = true;
                    } else if (canFoldToFalse) {
                        m_graph.convertToConstant(node, jsBoolean(false));
                        changed = true;
                    }
                }

                break;
            }

            case GetScope: {
                if (JSValue base = m_state.forNode(node->child1()).m_value) {
                    if (JSFunction* function = dynamicDowncast<JSFunction>(base)) {
                        m_graph.convertToConstant(node, function->scope());
                        changed = true;
                        break;
                    }
                }

                switch (node->child1()->op()) {
                case NewFunction:
                case NewGeneratorFunction:
                case NewAsyncGeneratorFunction:
                case NewAsyncFunction: {
                    node->convertToIdentityOn(node->child1()->child1().node());
                    node->child1().setUseKind(KnownCellUse);
                    m_interpreter.execute(indexInBlock); // Catch the fact that we may overwrite a stale AbstractValue.
                    eliminated = true;
                    break;
                }
                default:
                    break;
                }
                break;
            }

            case Construct: {
                Edge calleeNode = m_graph.child(node, 0);
                Edge newTargetNode = m_graph.child(node, 1);
                JSValue calleeValue = m_state.forNode(calleeNode).m_value;
                JSValue newTargetValue = m_state.forNode(newTargetNode).m_value;
                if (calleeValue && newTargetValue) {
                    auto* callee = dynamicDowncast<JSObject>(calleeValue);
                    auto* newTarget = dynamicDowncast<JSFunction>(newTargetValue);
                    if (callee && newTarget) {
                        JSGlobalObject* globalObject = m_graph.globalObjectFor(node->origin.semantic);
                        if (callee->realmMayBeNull() == globalObject) {
                            if (FunctionRareData* rareData = newTarget->rareData()) {
                                if (rareData->allocationProfileWatchpointSet().isStillValid() && globalObject->structureCacheClearedWatchpointSet().isStillValid()) {
                                    Structure* structure = rareData->internalFunctionAllocationStructure();
                                    if (callee->classInfo() == ObjectConstructor::info() && node->numChildren() == 2) {
                                        if (structure && structure->classInfoForCells() == JSFinalObject::info() && structure->hasMonoProto()) {
                                            m_graph.freeze(rareData);
                                            m_graph.watchpoints().addLazily(rareData->allocationProfileWatchpointSet());
                                            m_graph.freeze(globalObject);
                                            m_graph.watchpoints().addLazily(globalObject->structureCacheClearedWatchpointSet());
                                            node->convertToNewObject(m_graph.registerStructure(structure));
                                            changed = true;
                                            break;
                                        }
                                    }

                                    if (callee->classInfo() == ArrayConstructor::info() && node->numChildren() == 3 && !m_graph.hasExitSite(node->origin.semantic, BadType) && !m_graph.hasExitSite(node->origin.semantic, OutOfBounds)) {
                                        if (structure && structure->classInfoForCells() == JSArray::info() && structure->hasMonoProto() && !hasAnyArrayStorage(structure->indexingType())) {
                                            if (m_graph.isWatchingHavingABadTimeWatchpoint(node)) {
                                                m_graph.freeze(rareData);
                                                m_graph.watchpoints().addLazily(rareData->allocationProfileWatchpointSet());
                                                m_graph.freeze(globalObject);
                                                m_graph.watchpoints().addLazily(globalObject->structureCacheClearedWatchpointSet());
                                                node->convertToNewArrayWithSizeAndStructure(m_graph, m_graph.registerStructure(structure));
                                                changed = true;
                                                break;
                                            }
                                        }
                                    }
                                }
                            }
                        }
                    }
                }
                break;
            }

            case ArithBitAnd: {
                if (node->child1().useKind() == UntypedUse || node->child2().useKind() == UntypedUse)
                    break;

                if ((node->child2()->isInt32Constant() && node->child2()->asInt32() == -1) || (node->child1() == node->child2())) {
                    m_insertionSet.insertCheck(m_graph, indexInBlock, node);
                    node->convertToIdentityOn(node->child1().node());
                    changed = true;
                    break;
                }
                break;
            }

            case ArithBitOr: {
                if (node->child1().useKind() == UntypedUse || node->child2().useKind() == UntypedUse)
                    break;

                if ((node->child2()->isInt32Constant() && !node->child2()->asInt32()) || (node->child1() == node->child2())) {
                    m_insertionSet.insertCheck(m_graph, indexInBlock, node);
                    node->convertToIdentityOn(node->child1().node());
                    changed = true;
                    break;
                }
                break;
            }

            case ArithBitXor: {
                if (node->child1().useKind() == UntypedUse || node->child2().useKind() == UntypedUse)
                    break;

                if (node->child2()->isInt32Constant() && !node->child2()->asInt32()) {
                    m_insertionSet.insertCheck(m_graph, indexInBlock, node);
                    node->convertToIdentityOn(node->child1().node());
                    changed = true;
                    break;
                }
                break;
            }

            case ValueBitXor:
            case ValueBitAnd:
            case ValueBitOr:
            case ValueBitRShift:
            case ValueBitLShift:
            case ValueBitURShift: {
                if (node->binaryUseKind() == UntypedUse) {
                    auto& value1 = m_state.forNode(node->child1());
                    auto& value2 = m_state.forNode(node->child2());
                    if (value1.isType(SpecInt32Only) && value2.isType(SpecInt32Only)) {
                        switch (node->op()) {
                        case ValueBitXor:
                            node->setOp(ArithBitXor);
                            break;
                        case ValueBitOr:
                            node->setOp(ArithBitOr);
                            break;
                        case ValueBitAnd:
                            node->setOp(ArithBitAnd);
                            break;
                        case ValueBitLShift:
                            node->setOp(ArithBitLShift);
                            break;
                        case ValueBitRShift:
                            node->setOp(ArithBitRShift);
                            break;
                        case ValueBitURShift:
                            node->setOp(ArithBitURShift);
                            break;
                        default:
                            DFG_CRASH(m_graph, node, "Unexpected node"_s);
                            break;
                        }
                        node->child1() = Edge(node->child1().node(), KnownInt32Use);
                        node->child2() = Edge(node->child2().node(), KnownInt32Use);
                        node->clearFlags(NodeMustGenerate);
                        node->setResult(NodeResultInt32);
                        changed = true;
                        break;
                    }
                }
                break;
            }

            case PurifyNaN: {
                auto abstractValue = m_state.forNode(node->child1());
                if (!abstractValue.couldBeType(SpecDoubleImpureNaN)) {
                    node->convertToIdentityOn(node->child1().node());
                    changed = true;
                }
                break;
            }

            case ValuePow: {
                bool isBigIntBinaryUsedKind = node->isBinaryUseKind(HeapBigIntUse);
                if (node->mustGenerate() && isBigIntBinaryUsedKind) {
                    JSValue right = m_state.forNode(node->child2()).value();
                    if (right && right.isBigInt() && !isNegativeBigInt(right)) {
                        node->clearFlags(NodeMustGenerate);
                        changed = true;
                    }
                }
                break;
            }

            case ValueMod:
            case ValueDiv: {
                bool isBigIntBinaryUsedKind = node->isBinaryUseKind(HeapBigIntUse);
                if (node->mustGenerate() && isBigIntBinaryUsedKind) {
                    JSValue right = m_state.forNode(node->child2()).value();
                    if (right && right.isBigInt() && !isZeroBigInt(right)) {
                        node->clearFlags(NodeMustGenerate);
                        changed = true;
                    }
                }
                break;
            }

            case ArithSub: {
                switch (node->binaryUseKind()) {
                case Int52RepUse: {
                    if (shouldCheckOverflow(node->arithMode())) {
                        auto& leftValue = m_state.forNode(node->child1());
                        auto& rightValue = m_state.forNode(node->child2());
                        if (!leftValue.couldBeType(SpecNonInt32AsInt52) && !rightValue.couldBeType(SpecNonInt32AsInt52)) {
                            node->setArithMode(Arith::Unchecked);
                            changed = true;
                            break;
                        }
                    }
                    break;
                }

                default:
                    break;
                }
                break;
            }

            case ArithAdd: {
                JSValue left = m_state.forNode(node->child1()).value();
                JSValue right = m_state.forNode(node->child2()).value();
                switch (node->binaryUseKind()) {
                case DoubleRepUse: {
                    // Addition is subtle with doubles. Zero is not the neutral value, negative zero is:
                    //    0 + 0 = 0
                    //    0 + -0 = 0
                    //    -0 + 0 = 0
                    //    -0 + -0 = -0
                    if (left && left.isNumber()) {
                        if (isNegativeZero(left.asNumber())) {
                            node->convertToPurifyNaN(node->child2().node());
                            changed = true;
                            break;
                        }
                    }

                    if (right && right.isNumber()) {
                        if (isNegativeZero(right.asNumber())) {
                            node->convertToPurifyNaN(node->child1().node());
                            changed = true;
                            break;
                        }
                    }
                    break;
                }

                case Int52RepUse: {
                    if (shouldCheckOverflow(node->arithMode())) {
                        auto& leftValue = m_state.forNode(node->child1());
                        auto& rightValue = m_state.forNode(node->child2());
                        if (!leftValue.couldBeType(SpecNonInt32AsInt52) && !rightValue.couldBeType(SpecNonInt32AsInt52)) {
                            node->setArithMode(Arith::Unchecked);
                            changed = true;
                            break;
                        }
                    }
                    break;
                }

                default:
                    break;
                }
                break;
            }

            case ArithMul: {
                JSValue left = m_state.forNode(node->child1()).value();
                JSValue right = m_state.forNode(node->child2()).value();
                switch (node->binaryUseKind()) {
                case DoubleRepUse: {
                    if (left && left.isNumber()) {
                        if (left.asNumber() == 1) {
                            node->convertToPurifyNaN(node->child2().node());
                            changed = true;
                            break;
                        }
                    }

                    if (right && right.isNumber()) {
                        if (right.asNumber() == 1) {
                            node->convertToPurifyNaN(node->child1().node());
                            changed = true;
                            break;
                        }
                    }
                    break;
                }
                default:
                    break;
                }
                break;
            }

            case ResolvePromiseFirstResolving: {
                AbstractValue& argument = m_state.forNode(node->child2());
                if (argument.isType(~SpecObject)) {
                    node->setOpAndDefaultFlags(FulfillPromiseFirstResolving);
                    changed = true;
                    break;
                }

                // SpecObject | something.
                // Only for types having structures, we check "then" existence. A promise resolved with
                // itself must reject, so the argument must not be a promise.
                auto& structureSet = argument.m_structure;
                if (argument.isType(~SpecPromiseObject) && structureSet.isFinite() && structureSet.size() == 1) {
                    JSGlobalObject* globalObject = m_graph.globalObjectFor(node->origin.semantic);
                    auto conditionSet = m_graph.tryEnsureAbsence(globalObject, structureSet.toStructureSet(), CacheableIdentifier::createFromImmortalIdentifier(Identifiers::thenAtom().impl()));
                    if (conditionSet.isValid()) {
                        if (m_graph.watchConditions(conditionSet)) {
                            node->setOpAndDefaultFlags(FulfillPromiseFirstResolving);
                            changed = true;
                            break;
                        }
                    }
                }

                break;
            }

            case NewResolvedPromise: {
                if (node->isResolvedValueKnownNonThenable())
                    break;

                AbstractValue& argument = m_state.forNode(node->child1());
                if (argument.isType(~SpecObject)) {
                    node->setResolvedValueKnownNonThenable();
                    changed = true;
                    break;
                }

                auto& structureSet = argument.m_structure;
                if (structureSet.isFinite() && structureSet.size() == 1) {
                    JSGlobalObject* globalObject = m_graph.globalObjectFor(node->origin.semantic);
                    auto conditionSet = m_graph.tryEnsureAbsence(globalObject, structureSet.toStructureSet(), CacheableIdentifier::createFromImmortalIdentifier(Identifiers::thenAtom().impl()));
                    if (conditionSet.isValid()) {
                        if (m_graph.watchConditions(conditionSet)) {
                            node->setResolvedValueKnownNonThenable();
                            changed = true;
                            break;
                        }
                    }
                }

                break;
            }

            case PromiseResolve: {
                JSGlobalObject* globalObject = m_graph.globalObjectFor(node->origin.semantic);
                if (JSValue constructor = m_state.forNode(node->child1()).m_value) {
                    if (constructor == globalObject->promiseConstructor()) {
                        auto& argument = m_state.forNode(node->child2());
                        if (argument.isType(~SpecObject)) {
                            m_interpreter.execute(indexInBlock); // Push CFA over this node after we get the state before.
                            alreadyHandled = true; // Don't allow the default constant folder to do things to this.
                            node->convertToNewResolvedPromise(node->child2(), /* isResolvedValueKnownNonThenable */ true);
                            changed = true;
                            break;
                        }

                        if (argument.isType(SpecPromiseObject)) {
                            if (m_graph.isWatchingPromiseSpeciesWatchpoint(node)) {
                                if (auto structure = argument.m_structure.onlyStructure()) {
                                    if (structure.get() == globalObject->promiseStructure()) {
                                        m_interpreter.execute(indexInBlock); // Push CFA over this node after we get the state before.
                                        alreadyHandled = true; // Don't allow the default constant folder to do things to this.
                                        node->convertToIdentityOn(node->child2().node());
                                        changed = true;
                                        break;
                                    }
                                }
                            }
                        }

                        // SpecObject | something.
                        // Only for types having structures, we check "then" existence.
                        if (argument.isType(~SpecPromiseObject)) {
                            auto& structureSet = argument.m_structure;
                            if (structureSet.isFinite() && structureSet.size() == 1) {
                                JSGlobalObject* globalObject = m_graph.globalObjectFor(node->origin.semantic);
                                auto conditionSet = m_graph.tryEnsureAbsence(globalObject, structureSet.toStructureSet(), CacheableIdentifier::createFromImmortalIdentifier(Identifiers::thenAtom().impl()));
                                if (conditionSet.isValid()) {
                                    if (m_graph.watchConditions(conditionSet)) {
                                        m_interpreter.execute(indexInBlock); // Push CFA over this node after we get the state before.
                                        alreadyHandled = true; // Don't allow the default constant folder to do things to this.
                                        node->convertToNewResolvedPromise(node->child2(), /* isResolvedValueKnownNonThenable */ true);
                                        changed = true;
                                        break;
                                    }
                                }
                            }
                        }
                        break;
                    }
                }
                break;
            }

            case PromiseThen: {
                JSGlobalObject* globalObject = m_graph.globalObjectFor(node->origin.semantic);
                auto& promise = m_state.forNode(node->child1());
                if (promise.isType(SpecPromiseObject)) {
                    auto& structureSet = promise.m_structure;
                    if (structureSet.isFinite()) {
                        if (auto structure = structureSet.onlyStructure()) {
                            if (structure.get() == globalObject->promiseStructure()) {
                                if (m_graph.isWatchingPromiseSpeciesWatchpoint(node)) {
                                    m_interpreter.execute(indexInBlock);
                                    alreadyHandled = true;

                                    auto* resultPromise = m_insertionSet.insertNode(indexInBlock, SpecPromiseObject, NewPromise, node->origin, OpInfo(m_graph.registerStructure(globalObject->promiseStructure())));
                                    m_insertionSet.insertNode(indexInBlock, SpecNone, ExitOK, node->origin);

                                    Edge onFulfilled = node->child2();
                                    Edge onRejected = node->child3();
                                    if (auto kindOpt = classifyPerformPromiseThen(m_state.forNode(onFulfilled), m_state.forNode(onRejected))) {
                                        Edge handlerEdge = (*kindOpt == JSPromise::InlineReactionKind::FulfillHandler) ? onFulfilled : onRejected;

                                        m_insertionSet.insertNode(indexInBlock, SpecNone, PerformPromiseThenOneHandler, node->origin,
                                            OpInfo(static_cast<uint32_t>(*kindOpt)),
                                            Edge(node->child1().node(), KnownCellUse),
                                            Edge(handlerEdge.node(), KnownCellUse),
                                            Edge(resultPromise, KnownCellUse));
                                    } else {
                                        unsigned firstChild = m_graph.m_varArgChildren.size();
                                        m_graph.m_varArgChildren.append(Edge(node->child1().node(), KnownCellUse));
                                        m_graph.m_varArgChildren.append(onFulfilled);
                                        m_graph.m_varArgChildren.append(onRejected);
                                        m_graph.m_varArgChildren.append(Edge(resultPromise, KnownCellUse));
                                        m_insertionSet.insertNode(indexInBlock, SpecNone, PerformPromiseThen, node->origin, AdjacencyList(AdjacencyList::Variable, firstChild, 4));
                                    }
                                    m_insertionSet.insertNode(indexInBlock, SpecNone, ExitOK, node->origin);

                                    node->convertToIdentityOn(resultPromise);
                                    changed = true;
                                    break;
                                }
                            }
                        }
                    }
                }
                break;
            }

            case PerformPromiseThen: {
                Edge onFulfilled = m_graph.varArgChild(node, 1);
                Edge onRejected = m_graph.varArgChild(node, 2);
                if (auto kindOpt = classifyPerformPromiseThen(m_state.forNode(onFulfilled), m_state.forNode(onRejected))) {
                    m_interpreter.execute(indexInBlock);
                    alreadyHandled = true;

                    Edge inputPromise = m_graph.varArgChild(node, 0);
                    Edge resultPromise = m_graph.varArgChild(node, 3);
                    Edge handlerEdge = (*kindOpt == JSPromise::InlineReactionKind::FulfillHandler) ? onFulfilled : onRejected;

                    m_insertionSet.insertNode(indexInBlock, SpecNone, PerformPromiseThenOneHandler, node->origin,
                        OpInfo(static_cast<uint32_t>(*kindOpt)),
                        Edge(inputPromise.node(), KnownCellUse),
                        Edge(handlerEdge.node(), KnownCellUse),
                        Edge(resultPromise.node(), KnownCellUse));
                    m_insertionSet.insertNode(indexInBlock, SpecNone, ExitOK, node->origin);
                    node->remove(m_graph);
                    changed = true;
                }
                break;
            }

            case DoubleRep: {
                switch (node->child1().useKind()) {
                case NotCellNorBigIntUse:
                case NumberUse: {
                    auto& abstractValue = m_state.forNode(node->child1());
                    if (abstractValue.isType(SpecInt32Only)) {
                        node->child1() = Edge(node->child1().node(), Int32Use);
                        changed = true;
                        break;
                    }
                    break;
                }
                default:
                    break;
                }
                break;
            }

            case PhantomNewObject:
            case PhantomNewArrayWithButterfly:
            case PhantomNewButterflyWithSize:
            case PhantomNewFunction:
            case PhantomNewGeneratorFunction:
            case PhantomNewAsyncGeneratorFunction:
            case PhantomNewAsyncFunction:
            case PhantomNewInternalFieldObject:
            case PhantomNewPromise:
            case PhantomCreateActivation:
            case PhantomDirectArguments:
            case PhantomClonedArguments:
            case PhantomCreateRest:
            case PhantomSpread:
            case PhantomNewArrayWithSpread:
            case PhantomNewArrayBuffer:
            case PhantomNewRegExp:
            case BottomValue:
                alreadyHandled = true;
                break;

            default:
                break;
            }
            
            if (eliminated) {
                changed = true;
                continue;
            }
                
            if (alreadyHandled)
                continue;
            
            m_interpreter.execute(indexInBlock);
            if (!m_state.isValid()) {
                // If we invalidated then we shouldn't attempt to constant-fold. Here's an
                // example:
                //
                //     c: JSConstant(4.2)
                //     x: ValueToInt32(Check:Int32:@const)
                //
                // It would be correct for an analysis to assume that execution cannot
                // proceed past @x. Therefore, constant-folding @x could be rather bad. But,
                // the CFA may report that it found a constant even though it also reported
                // that everything has been invalidated. This will only happen in a couple of
                // the constant folding cases; most of them are also separately defensive
                // about such things.
                break;
            }
            if (!node->shouldGenerate() || m_state.didClobber() || node->hasConstant() || !node->result())
                continue;
            
            // Interesting fact: this freezing that we do right here may turn an fragile value into
            // a weak value. See DFGValueStrength.h.
            FrozenValue* value = m_graph.freeze(m_state.forNode(node).value());
            if (!*value)
                continue;
            
            if (node->op() == GetLocal) {
                // Need to preserve bytecode liveness in ThreadedCPS form. This wouldn't be necessary
                // if it wasn't for https://bugs.webkit.org/show_bug.cgi?id=144086.
                m_insertionSet.insertNode(
                    indexInBlock, SpecNone, PhantomLocal, node->origin,
                    OpInfo(node->variableAccessData()));
                m_graph.dethread();
            } else
                m_insertionSet.insertCheck(m_graph, indexInBlock, node);
            m_graph.convertToConstant(node, value);
            
            changed = true;
        }
        if (m_graph.m_form == SSA || m_graph.m_form == ThreadedCPS)
            m_state.endBasicBlock();
        m_state.reset();
        m_insertionSet.execute(block);
        
        return changed;
    }
    
    void emitGetByOffset(unsigned indexInBlock, Node* node, const AbstractValue& baseValue, const MultiGetByOffsetCase& getCase, unsigned identifierNumber)
    {
        // When we get to here we have already emitted all of the requisite checks for everything.
        // So, we just need to emit what the method object tells us to emit.
        
        addBaseCheck(indexInBlock, node, baseValue, getCase.set());

        GetByOffsetMethod method = getCase.method();
        
        switch (method.kind()) {
        case GetByOffsetMethod::Invalid:
            RELEASE_ASSERT_NOT_REACHED();
            return;
            
        case GetByOffsetMethod::Constant:
            m_graph.convertToConstant(node, method.constant());
            return;
            
        case GetByOffsetMethod::Load:
            emitGetByOffset(indexInBlock, node, node->child1(), identifierNumber, method.offset());
            return;
            
        case GetByOffsetMethod::LoadFromPrototype: {
            Node* child = m_insertionSet.insertConstant(
                indexInBlock, node->origin, method.prototype());
            emitGetByOffset(
                indexInBlock, node, Edge(child, KnownCellUse), identifierNumber, method.offset());
            return;
        } }
        
        RELEASE_ASSERT_NOT_REACHED();
    }
    
    void emitGetByOffset(unsigned indexInBlock, Node* node, const AbstractValue& baseValue, const GetByVariant& variant, unsigned identifierNumber)
    {
        Edge childEdge = node->child1();

        addBaseCheck(indexInBlock, node, baseValue, variant.structureSet());
        
        // We aren't set up to handle prototype stuff.
        DFG_ASSERT(m_graph, node, variant.conditionSet().isEmpty());

        if (JSValue value = m_graph.tryGetConstantProperty(baseValue.m_value, *m_graph.addStructureSet(variant.structureSet()), variant.offset())) {
            m_graph.convertToConstant(node, m_graph.freeze(value));
            return;
        }
        
        emitGetByOffset(indexInBlock, node, childEdge, identifierNumber, variant.offset());
    }
    
    void emitGetByOffset(
        unsigned indexInBlock, Node* node, Edge childEdge, unsigned identifierNumber,
        PropertyOffset offset)
    {
        childEdge.setUseKind(KnownCellUse);
        
        Edge propertyStorage;
        
        if (isInlineOffset(offset))
            propertyStorage = childEdge;
        else {
            propertyStorage = Edge(m_insertionSet.insertNode(
                indexInBlock, SpecNone, GetButterfly, node->origin, childEdge));
        }
        propertyStorage.setUseKind(KnownStorageUse);
        
        StorageAccessData& data = *m_graph.m_storageAccessData.add();
        data.offset = offset;
        data.identifierNumber = identifierNumber;
        
        node->convertToGetByOffset(data, propertyStorage, childEdge);
    }

    void emitPutByOffset(unsigned indexInBlock, Node* node, const AbstractValue& baseValue, const PutByVariant& variant, unsigned identifierNumber)
    {
        NodeOrigin origin = node->origin;
        Edge childEdge = node->child1();

        addBaseCheck(indexInBlock, node, baseValue, variant.oldStructure());

        node->child1().setUseKind(KnownCellUse);
        childEdge.setUseKind(KnownCellUse);

        Transition* transition = nullptr;
        if (variant.kind() == PutByVariant::Transition) {
            transition = m_graph.m_transitions.add(
                m_graph.registerStructure(variant.oldStructureForTransition()), m_graph.registerStructure(variant.newStructure()));
        } else {
#if ASSERT_ENABLED
            for (auto structure : variant.oldStructure())
                ASSERT(!structure->propertyReplacementWatchpointSet(variant.offset())->isStillValid());
#endif
        }

        Edge propertyStorage;

        DFG_ASSERT(m_graph, node, origin.exitOK);
        bool canExit = true;
        bool didAllocateStorage = false;

        if (isInlineOffset(variant.offset()))
            propertyStorage = childEdge;
        else if (!variant.reallocatesStorage()) {
            propertyStorage = Edge(m_insertionSet.insertNode(
                indexInBlock, SpecNone, GetButterfly, origin, childEdge));
        } else if (!variant.oldStructureForTransition()->outOfLineCapacity()) {
            ASSERT(variant.newStructure()->outOfLineCapacity());
            ASSERT(!isInlineOffset(variant.offset()));
            Node* allocatePropertyStorage = m_insertionSet.insertNode(
                indexInBlock, SpecNone, AllocatePropertyStorage,
                origin, OpInfo(transition), childEdge);
            propertyStorage = Edge(allocatePropertyStorage);
            didAllocateStorage = true;
        } else {
            ASSERT(variant.oldStructureForTransition()->outOfLineCapacity());
            ASSERT(variant.newStructure()->outOfLineCapacity() > variant.oldStructureForTransition()->outOfLineCapacity());
            ASSERT(!isInlineOffset(variant.offset()));
            Node* butterfly = m_insertionSet.insertNode(indexInBlock, SpecNone, GetButterfly, origin, childEdge);
            Node* reallocatePropertyStorage = m_insertionSet.insertNode(
                indexInBlock, SpecNone, ReallocatePropertyStorage, origin,
                OpInfo(transition), childEdge,
                Edge(butterfly, KnownStorageUse));
            propertyStorage = Edge(reallocatePropertyStorage);
            didAllocateStorage = true;
        }
        propertyStorage.setUseKind(KnownStorageUse);

        StorageAccessData& data = *m_graph.m_storageAccessData.add();
        data.offset = variant.offset();
        data.identifierNumber = identifierNumber;
        
        node->convertToPutByOffset(data, propertyStorage, childEdge);
        node->origin.exitOK = canExit;

        if (variant.kind() == PutByVariant::Transition) {
            if (didAllocateStorage) {
                m_insertionSet.insertNode(
                    indexInBlock + 1, SpecNone, NukeStructureAndSetButterfly,
                    origin.withInvalidExit(), childEdge, propertyStorage);
            }
            
            // FIXME: PutStructure goes last until we fix either
            // https://bugs.webkit.org/show_bug.cgi?id=142921 or
            // https://bugs.webkit.org/show_bug.cgi?id=142924.
            m_insertionSet.insertNode(
                indexInBlock + 1, SpecNone, PutStructure, origin.withInvalidExit(), OpInfo(transition),
                childEdge);
        }
    }

    void emitDeleteByOffset(unsigned indexInBlock, Node* node, const AbstractValue& baseValue, const DeleteByVariant& variant, unsigned identifierNumber)
    {
        NodeOrigin origin = node->origin;
        DFG_ASSERT(m_graph, node, origin.exitOK);
        addBaseCheck(indexInBlock, node, baseValue, m_graph.registerStructure(variant.oldStructure()));
        node->child1().setUseKind(KnownCellUse);

        if (!variant.newStructure()) {
            m_graph.convertToConstant(node, jsBoolean(variant.result()));
            node->origin = node->origin.withInvalidExit();
            return;
        }

        Transition* transition = m_graph.m_transitions.add(
            m_graph.registerStructure(variant.oldStructure()), m_graph.registerStructure(variant.newStructure()));

        Edge propertyStorage;

        if (isInlineOffset(variant.offset()))
            propertyStorage = node->child1();
        else
            propertyStorage = Edge(m_insertionSet.insertNode(
                indexInBlock, SpecNone, GetButterfly, origin, node->child1()));
        propertyStorage.setUseKind(KnownStorageUse);

        StorageAccessData& data = *m_graph.m_storageAccessData.add();
        data.offset = variant.offset();
        data.identifierNumber = identifierNumber;

        Node* clearValue = m_insertionSet.insertNode(indexInBlock, SpecNone, JSConstant, origin, OpInfo(m_graph.freezeStrong(JSValue())));
        m_insertionSet.insertNode(
            indexInBlock, SpecNone, PutByOffset, origin, OpInfo(&data), propertyStorage, node->child1(), Edge(clearValue));
        origin = origin.withInvalidExit();
        m_insertionSet.insertNode(
            indexInBlock, SpecNone, PutStructure, origin, OpInfo(transition),
            node->child1());
        m_graph.convertToConstant(node, jsBoolean(variant.result()));
        node->origin = origin;
    }
    
    void addBaseCheck(
        unsigned indexInBlock, Node* node, const AbstractValue& baseValue, const StructureSet& set)
    {
        addBaseCheck(indexInBlock, node, baseValue, *m_graph.addStructureSet(set));
    }

    bool tryNarrowUntypedCompare(Node* node)
    {
        if (!node->isBinaryUseKind(UntypedUse))
            return false;

        const AbstractValue& value1 = m_state.forNode(node->child1());
        const AbstractValue& value2 = m_state.forNode(node->child2());

        auto canNarrowTo = [&](Edge edge, const AbstractValue& value, auto predicate) {
            if (predicate(value.m_type))
                return true;
            return node->origin.exitOK && predicate(edge->prediction() & value.m_type);
        };

        auto narrow = [&](UseKind useKind) {
            node->child1().setUseKind(useKind);
            node->child2().setUseKind(useKind);
            if (node->op() == SameValue)
                node->setOpAndDefaultFlags(CompareStrictEq);
            node->clearFlags(NodeMustGenerate);
            return true;
        };

        if ((node->op() == CompareEq || node->op() == CompareStrictEq || node->op() == SameValue)
            && canNarrowTo(node->child1(), value1, isBooleanSpeculation)
            && canNarrowTo(node->child2(), value2, isBooleanSpeculation))
            return narrow(BooleanUse);

        if (canNarrowTo(node->child1(), value1, isInt32Speculation)
            && canNarrowTo(node->child2(), value2, isInt32Speculation))
            return narrow(Int32Use);

        return false;
    }

    void addBaseCheck(
        unsigned indexInBlock, Node* node, const AbstractValue& baseValue, const RegisteredStructureSet& set)
    {
        if (!baseValue.m_structure.isSubsetOf(set)) {
            // Arises when we prune MultiGetByOffset. We could have a
            // MultiGetByOffset with a single variant that checks for structure S,
            // and the input has structures S and T, for example.
            ASSERT(node->child1());
            m_insertionSet.insertNode(
                indexInBlock, SpecNone, CheckStructure, node->origin,
                OpInfo(m_graph.addStructureSet(set.toStructureSet())), node->child1());
            return;
        }
        
        if (baseValue.m_type & ~SpecCell)
            m_insertionSet.insertCheck(indexInBlock, node->origin, node->child1());
    }
    
    void addStructureTransitionCheck(NodeOrigin origin, unsigned indexInBlock, JSCell* cell, Structure* structure)
    {
        {
            if (m_graph.tryWatch(cell->structure()))
                return;
        }
        
        m_graph.registerStructure(structure);

        Node* weakConstant = m_insertionSet.insertNode(
            indexInBlock, speculationFromValue(cell), JSConstant, origin,
            OpInfo(m_graph.freeze(cell)));
        
        m_insertionSet.insertNode(
            indexInBlock, SpecNone, CheckStructure, origin,
            OpInfo(m_graph.addStructureSet(structure)), Edge(weakConstant, CellUse));
    }

    std::optional<CacheableIdentifier> tryFoldConstantPropertyKey(Edge propertyEdge)
    {
        if (JSValue constant = m_state.forNode(propertyEdge).value()) {
            if (constant.isSymbol()) {
                Symbol* symbol = asSymbol(constant);
                if (symbol->uid().isPrivate())
                    return std::nullopt;
                m_graph.freezeStrong(symbol);
                m_graph.identifiers().ensure(&symbol->uid());
                return CacheableIdentifier::createFromCell(symbol);
            }
            if (constant.isString()) {
                JSString* string = asString(constant);
                if (CacheableIdentifier::isCacheableIdentifierCell(string)) {
                    CacheableIdentifier identifier = CacheableIdentifier::createFromCell(string);
                    if (parseIndex(identifier.uid()))
                        return std::nullopt;
                    m_graph.freezeStrong(string);
                    m_graph.identifiers().ensure(identifier.uid());
                    return identifier;
                }
                const StringImpl* impl = string->tryGetValueImpl();
                if (!impl || impl->length() > Graph::maxFoldedIdentifierLength || parseIndex(*impl))
                    return std::nullopt;
                RefPtr<AtomStringImpl> atom = AtomStringImpl::add(const_cast<StringImpl*>(impl));
                m_graph.identifiers().ensure(atom.get());
                return CacheableIdentifier::createFromIdentifierOwnedByCodeBlock(&m_graph.identifiers(), atom.get());
            }
            return std::nullopt;
        }

        String string = propertyEdge->tryGetString(Graph::maxFoldedIdentifierLength);
        if (string.isNull() || parseIndex(*string.impl()))
            return std::nullopt;
        RefPtr<AtomStringImpl> atom = AtomStringImpl::add(string.impl());
        m_graph.identifiers().ensure(atom.get());
        return CacheableIdentifier::createFromIdentifierOwnedByCodeBlock(&m_graph.identifiers(), atom.get());
    }

    bool tryFoldDefineDataPropertyToPutByIdDirect(Node* node, unsigned indexInBlock)
    {
        ASSERT(node->op() == DefineDataProperty);

        Edge baseEdge = m_graph.varArgChild(node, 0);
        Edge propertyEdge = m_graph.varArgChild(node, 1);
        Edge valueEdge = m_graph.varArgChild(node, 2);
        Edge attrsEdge = m_graph.varArgChild(node, 3);

        if (!attrsEdge.node()->isInt32Constant())
            return false;

        DefinePropertyAttributes attrs(static_cast<unsigned>(attrsEdge.node()->asInt32()));
        if (!attrs.hasValue())
            return false;
        if (attrs.hasGet() || attrs.hasSet())
            return false;
        if (attrs.writable() != std::optional<bool>(true))
            return false;
        if (attrs.enumerable() != std::optional<bool>(true))
            return false;
        if (attrs.configurable() != std::optional<bool>(true))
            return false;

        AbstractValue& baseValue = m_state.forNode(baseEdge);
        if (!baseValue.m_structure.isFinite() || !baseValue.m_structure.size())
            return false;

        RefPtr<UniquedStringImpl> existingUid;
        if (JSValue propValue = m_state.forNode(propertyEdge).value()) {
            if (propValue.isSymbol()) {
                Symbol* symbol = asSymbol(propValue);
                if (symbol->uid().isPrivate())
                    return false;
                existingUid = &symbol->uid();
            } else if (propValue.isString()) {
                const StringImpl* impl = asString(propValue)->tryGetValueImpl();
                if (!impl || (!impl->isAtom() && impl->length() > Graph::maxFoldedIdentifierLength) || parseIndex(*impl))
                    return false;
                existingUid = AtomStringImpl::lookUp(const_cast<StringImpl*>(impl));
            } else
                return false;
        } else {
            String string = propertyEdge->tryGetString(Graph::maxFoldedIdentifierLength);
            if (string.isNull() || parseIndex(*string.impl()))
                return false;
            existingUid = AtomStringImpl::lookUp(string.impl());
        }

        bool ok = true;
        SUPPRESS_UNCOUNTED_LAMBDA_CAPTURE baseValue.m_structure.forEach([&, uid = existingUid.get()](RegisteredStructure registered) {
            Structure* structure = registered.get();
            if (structure->typeInfo().type() != FinalObjectType) {
                ok = false;
                return;
            }
            if (structure->isDictionary()) {
                ok = false;
                return;
            }
            if (!structure->isStructureExtensible()) {
                ok = false;
                return;
            }
            if (structure->typeInfo().overridesPut()) {
                ok = false;
                return;
            }
            if (uid && structure->getConcurrently(uid) != invalidOffset) {
                ok = false;
                return;
            }
        });
        if (!ok)
            return false;

        auto cacheableIdentifier = tryFoldConstantPropertyKey(propertyEdge);
        if (!cacheableIdentifier)
            return false;

        // Execute the original DefineDataProperty (clobbers world) before we mutate the node,
        // so the abstract state we propagate matches post-fold semantics -- PutByIdDirect also
        // clobbers world. The caller sets alreadyHandled to suppress the default execute.
        m_interpreter.execute(indexInBlock);

        NodeOrigin origin = node->origin;
        m_insertionSet.insertNode(indexInBlock, SpecNone, Check, origin, Edge(baseEdge.node(), baseEdge.useKind()));
        m_insertionSet.insertNode(indexInBlock, SpecNone, Check, origin, Edge(propertyEdge.node(), propertyEdge.useKind()));
        m_insertionSet.insertNode(indexInBlock, SpecNone, Check, origin, Edge(attrsEdge.node(), attrsEdge.useKind()));

        node->convertToPutByIdDirect(m_graph, Edge(baseEdge.node(), CellUse), Edge(valueEdge.node()), *cacheableIdentifier, ECMAMode::strict());
        return true;
    }

    void fixUpsilons(BasicBlock* block)
    {
        for (unsigned nodeIndex = block->size(); nodeIndex--;) {
            Node* node = block->at(nodeIndex);
            if (node->op() != Upsilon)
                continue;
            switch (node->phi()->op()) {
            case Phi:
                break;
            case JSConstant:
            case DoubleConstant:
            case Int52Constant:
            case ConstantStoragePointer:
                node->remove(m_graph);
                break;
            default:
                DFG_CRASH(m_graph, node, "Bad Upsilon phi() pointer"_s);
                break;
            }
        }
    }
    
    void tryFoldAsPutByOffset(Node* node, unsigned indexInBlock, Edge baseEdge, Edge valueEdge, bool isDirect, PrivateFieldPutKind privateFieldPutKind, bool& changed, bool& alreadyHandled)
    {
        if (!Options::useAccessInlining())
            return;

        NodeOrigin origin = node->origin;
        Node* baseNode = baseEdge.node();
        UniquedStringImpl* uid = node->cacheableIdentifier().uid();

        ASSERT(baseEdge.useKind() == CellUse);

        AbstractValue baseValue = m_state.forNode(baseNode);
        AbstractValue valueValue = m_state.forNode(valueEdge);

        if (!baseValue.m_structure.isFinite())
            return;

        PutByStatus status = PutByStatus::computeFor(
            m_graph.globalObjectFor(origin.semantic),
            baseValue.m_structure.toStructureSet(),
            node->cacheableIdentifier(),
            isDirect, privateFieldPutKind);

        if (!status.isSimple())
            return;

        ASSERT(status.numVariants());

        if (status.numVariants() > 1 && !m_graph.m_plan.isFTL())
            return;

        changed = true;

        RegisteredStructureSet newSet;
        TransitionVector transitions;
        for (const PutByVariant& variant : status.variants()) {
            if (variant.kind() == PutByVariant::Transition) {
                for (const ObjectPropertyCondition& condition : variant.conditionSet()) {
                    if (m_graph.watchCondition(condition))
                        continue;

                    Structure* structure = condition.object()->structure();
                    if (!condition.structureEnsuresValidity(Concurrency::ConcurrentThread, structure))
                        return;

                    m_insertionSet.insertNode(
                        indexInBlock, SpecNone, CheckStructure, node->origin,
                        OpInfo(m_graph.addStructureSet(structure)),
                        m_insertionSet.insertConstantForUse(
                            indexInBlock, node->origin, condition.object(), KnownCellUse));
                }

                ASSERT(privateFieldPutKind.isNone() || privateFieldPutKind.isDefine());
                RegisteredStructure newStructure = m_graph.registerStructure(variant.newStructure());
                transitions.append(
                    Transition(
                        m_graph.registerStructure(variant.oldStructureForTransition()), newStructure));
                newSet.add(newStructure);
            } else {
                // We do not need to handle Replace PropertyCondition here. This conversion happens only when AI proves that
                // baseValue has finite number of structures. And when calling PutByStatus::computeFor to collect Replace
                // PutByVariant, we already ensured that each structure in each variant has the invalidated replacement watchpoint condition.
                // Thus, even though baseValue's structure gets changed whatever, it is within baseValue.m_structures (since AI proved and
                // configured watchpoint to ensure that). And for each structure in this, if it gets Replace type, then we already validated
                // watchpoint's status.
                ASSERT(variant.kind() == PutByVariant::Replace);
                ASSERT(privateFieldPutKind.isNone() || privateFieldPutKind.isSet());
                DFG_ASSERT(m_graph, node, variant.conditionSet().isEmpty());
                newSet.merge(*m_graph.addStructureSet(variant.oldStructure()));
            }
        }

        // Push CFA over this node after we get the state before.
        m_interpreter.didFoldClobberWorld();
        m_interpreter.observeTransitions(indexInBlock, transitions);
        if (m_state.forNode(baseEdge).changeStructure(m_graph, newSet) == Contradiction)
            m_state.setIsValid(false);

        alreadyHandled = true; // Don't allow the default constant folder to do things to this.

        m_insertionSet.insertNode(
            indexInBlock, SpecNone, FilterPutByStatus, node->origin,
            OpInfo(m_graph.m_plan.recordedStatuses().addPutByStatus(node->origin.semantic, status)),
            Edge(baseNode));

        unsigned identifierNumber = m_graph.identifiers().ensure(uid);
        if (status.numVariants() == 1) {
            emitPutByOffset(indexInBlock, node, baseValue, status[0], identifierNumber);
            return;
        }

        ASSERT(m_graph.m_plan.isFTL());

        MultiPutByOffsetData* data = m_graph.m_multiPutByOffsetData.add();
        data->variants = status.variants();
        data->identifierNumber = identifierNumber;
        node->convertToMultiPutByOffset(data);
    }

    InPlaceAbstractState m_state;
    AbstractInterpreter<InPlaceAbstractState> m_interpreter;
    InsertionSet m_insertionSet;
};

bool performConstantFolding(Graph& graph)
{
    return runPhase<ConstantFoldingPhase>(graph);
}

} // namespace JSC::DFG

#endif // ENABLE(DFG_JIT)


