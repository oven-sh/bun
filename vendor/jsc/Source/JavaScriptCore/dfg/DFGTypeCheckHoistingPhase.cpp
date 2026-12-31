/*
 * Copyright (C) 2012-2018 Apple Inc. All rights reserved.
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
#include "DFGTypeCheckHoistingPhase.h"

#if ENABLE(DFG_JIT)

#include "DFGBasicBlock.h"
#include "DFGGraph.h"
#include "DFGInsertionSet.h"
#include "DFGPhase.h"
#include "JSCJSValueInlines.h"
#include <wtf/HashMap.h>

namespace JSC::DFG {

enum CheckBallot { VoteOther, VoteStructureCheck = 1, VoteCheckArray = 1 };

struct ArrayTypeCheck;
struct StructureTypeCheck;

struct CheckData {
    Structure* m_structure;
    ArrayMode m_arrayMode;
    bool m_arrayModeIsValid;
    bool m_arrayModeHoistingOkay;
    
    CheckData()
        : m_structure(nullptr)
        , m_arrayModeIsValid(false)
        , m_arrayModeHoistingOkay(false)
    {
    }
    
    CheckData(Structure* structure)
        : m_structure(structure)
        , m_arrayModeIsValid(false)
        , m_arrayModeHoistingOkay(true)
    {
    }

    CheckData(ArrayMode arrayMode)
        : m_structure(nullptr)
        , m_arrayMode(arrayMode)
        , m_arrayModeIsValid(true)
        , m_arrayModeHoistingOkay(true)
    {
    }

    NODELETE void disableCheckArrayHoisting()
    {
        m_arrayModeIsValid = false;
        m_arrayModeHoistingOkay = false;
    }
};
    
class TypeCheckHoistingPhase : public Phase {
public:
    TypeCheckHoistingPhase(Graph& graph)
        : Phase(graph, "structure check hoisting"_s)
    {
    }
    
    bool run()
    {
        ASSERT(m_graph.m_form == ThreadedCPS);
        
        clearVariableVotes();
        identifyRedundantStructureChecks();
        disableHoistingForVariablesWithInsufficientVotes<StructureTypeCheck>();

        clearVariableVotes();
        identifyRedundantArrayChecks();
        disableHoistingForVariablesWithInsufficientVotes<ArrayTypeCheck>();

        disableHoistingAcrossOSREntries<StructureTypeCheck>();
        disableHoistingAcrossOSREntries<ArrayTypeCheck>();

        disableArrayHoistingContravenedByOtherChecks();

        bool changed = false;

        // Place CheckStructure's at SetLocal sites.
        InsertionSet insertionSet(m_graph);
        for (BlockIndex blockIndex = 0; blockIndex < m_graph.numBlocks(); ++blockIndex) {
            BasicBlock* block = m_graph.block(blockIndex);
            if (!block)
                continue;
            unsigned indexForChecks = UINT_MAX;
            NodeOrigin originForChecks;
            for (unsigned indexInBlock = 0; indexInBlock < block->size(); ++indexInBlock) {
                Node* node = block->at(indexInBlock);
                
                if (node->origin.exitOK) {
                    indexForChecks = indexInBlock;
                    originForChecks = node->origin;
                }
                
                // Be careful not to use 'node' after appending to the graph. In those switch
                // cases where we need to append, we first carefully extract everything we need
                // from the node, before doing any appending.
                switch (node->op()) {
                case SetArgumentDefinitely: {
                    // Insert a GetLocal and a CheckStructure immediately following this
                    // SetArgumentDefinitely, if the variable was a candidate for structure hoisting.
                    // If the basic block previously only had the SetArgumentDefinitely as its
                    // variable-at-tail, then replace it with this GetLocal.
                    VariableAccessData* variable = node->variableAccessData();
                    HashMap<VariableAccessData*, CheckData>::iterator iter = m_map.find(variable);
                    if (iter == m_map.end())
                        break;
                    if (!iter->value.m_structure && !iter->value.m_arrayModeIsValid)
                        break;

                    // Currently we should only be doing this hoisting for SetArguments at a CFG root.
                    ASSERT(m_graph.isRoot(block));

                    NodeOrigin origin = node->origin;
                    RELEASE_ASSERT(origin.exitOK);
                    
                    Node* getLocal = insertionSet.insertNode(
                        indexInBlock + 1, variable->prediction(), GetLocal, origin,
                        OpInfo(variable), Edge(node));

                    auto needsEmptyCheck = [](Node* node) -> bool {
                        if (!(SpecCellCheck & SpecEmpty))
                            return false;
                        VirtualRegister local = node->variableAccessData()->operand().virtualRegister();
                        auto* inlineCallFrame = node->origin.semantic.inlineCallFrame();
                        if ((local - (inlineCallFrame ? inlineCallFrame->stackOffset : 0)) == virtualRegisterForArgumentIncludingThis(0)) {
                            // |this| can be the TDZ value. The call entrypoint won't have |this| as TDZ,
                            // but a catch or a loop OSR entry may have |this| be TDZ.
                            return true;
                        }
                        return false;
                    };

                    if (iter->value.m_structure) {
                        auto checkOp = CheckStructure;
                        if (needsEmptyCheck(node))
                            checkOp = CheckStructureOrEmpty;
                        insertionSet.insertNode(
                            indexInBlock + 1, SpecNone, checkOp, origin,
                            OpInfo(m_graph.addStructureSet(iter->value.m_structure)),
                            Edge(getLocal, CellUse));
                    } else if (iter->value.m_arrayModeIsValid) {
                        ASSERT(iter->value.m_arrayModeHoistingOkay);
                        auto checkOp = CheckArray;
                        if (needsEmptyCheck(node))
                            checkOp = CheckArrayOrEmpty;
                        insertionSet.insertNode(
                            indexInBlock + 1, SpecNone, checkOp, origin,
                            OpInfo(iter->value.m_arrayMode.asWord()),
                            Edge(getLocal, CellUse));
                    } else
                        RELEASE_ASSERT_NOT_REACHED();

                    if (block->variablesAtTail.operand(variable->operand()) == node)
                        block->variablesAtTail.operand(variable->operand()) = getLocal;
                    
                    m_graph.substituteGetLocal(*block, indexInBlock, variable, getLocal);
                    
                    changed = true;
                    break;
                }
                    
                case SetLocal: {
                    VariableAccessData* variable = node->variableAccessData();
                    HashMap<VariableAccessData*, CheckData>::iterator iter = m_map.find(variable);
                    if (iter == m_map.end())
                        break;
                    if (!iter->value.m_structure && !iter->value.m_arrayModeIsValid)
                        break;

                    NodeOrigin origin = node->origin;
                    Edge child1 = node->child1();
                    
                    // Note: On 64-bit platforms, cell checks allow the empty value to flow through.
                    // This means that this structure/array check may see the empty value as input. We need
                    // to emit a node that explicitly handles the empty value. Most of the time, CheckStructureOrEmpty/CheckArrayOrEmpty
                    // will be folded to CheckStructure/CheckArray because AI proves that the incoming value is
                    // definitely not empty.
                    if (iter->value.m_structure) {
                        insertionSet.insertNode(
                            indexForChecks, SpecNone, (SpecCellCheck & SpecEmpty) ? CheckStructureOrEmpty : CheckStructure,
                            originForChecks.withSemantic(origin.semantic),
                            OpInfo(m_graph.addStructureSet(iter->value.m_structure)),
                            Edge(child1.node(), CellUse));
                    } else if (iter->value.m_arrayModeIsValid) {
                        ASSERT(iter->value.m_arrayModeHoistingOkay);
                        insertionSet.insertNode(
                            indexForChecks, SpecNone, (SpecCellCheck & SpecEmpty) ? CheckArrayOrEmpty : CheckArray,
                            originForChecks.withSemantic(origin.semantic),
                            OpInfo(iter->value.m_arrayMode.asWord()),
                            Edge(child1.node(), CellUse));
                    } else
                        RELEASE_ASSERT_NOT_REACHED();
                    changed = true;
                    break;
                }
                    
                default:
                    break;
                }
            }
            insertionSet.execute(block);
        }
        
        return changed;
    }

private:
    NODELETE void clearVariableVotes()
    { 
        for (unsigned i = m_graph.m_variableAccessData.size(); i--;) {
            VariableAccessData* variable = &m_graph.m_variableAccessData[i];
            if (!variable->isRoot())
                continue;
            variable->clearVotes();
        }
    }
        
    // Identify the set of variables that are always subject to the same structure
    // checks. For now, only consider monomorphic structure checks (one structure).
    void identifyRedundantStructureChecks()
    {    
        for (BlockIndex blockIndex = 0; blockIndex < m_graph.numBlocks(); ++blockIndex) {
            BasicBlock* block = m_graph.block(blockIndex);
            if (!block)
                continue;
            for (unsigned indexInBlock = 0; indexInBlock < block->size(); ++indexInBlock) {
                Node* node = block->at(indexInBlock);
                switch (node->op()) {
                case CheckStructure: {
                    Node* child = node->child1().node();
                    if (child->op() != GetLocal)
                        break;
                    VariableAccessData* variable = child->variableAccessData();
                    variable->vote(VoteStructureCheck);
                    if (!shouldConsiderForHoisting<StructureTypeCheck>(variable))
                        break;
                    noticeStructureCheck(variable, node->structureSet());
                    break;
                }

                case MultiGetByOffset:
                case MultiPutByOffset:
                case MultiDeleteByOffset: {
                    // Don't count these uses, but do not hoist a check that would contravene the
                    // structures they were profiled with.
                    Node* child = node->child1().node();
                    if (child->op() != GetLocal)
                        break;
                    VariableAccessData* variable = child->variableAccessData();
                    if (!shouldConsiderForHoisting<StructureTypeCheck>(variable))
                        break;
                    noticeStructuresAccessedBy(variable, node);
                    break;
                }

                case MultiGetByVal:
                case MultiPutByVal: {
                    Node* child = m_graph.varArgChild(node, 0).node();
                    if (child->op() != GetLocal)
                        break;
                    VariableAccessData* variable = child->variableAccessData();
                    if (!shouldConsiderForHoisting<StructureTypeCheck>(variable))
                        break;
                    if (std::popcount(node->observedArrayModes()) > 1)
                        noticeStructureCheck(variable, RegisteredStructure());
                    break;
                }

                case ArrayifyToStructure:
                case Arrayify:
                case GetByOffset:
                case PutByOffset:
                case PutStructure:
                case AllocatePropertyStorage:
                case ReallocatePropertyStorage:
                case NukeStructureAndSetButterfly:
                case GetButterfly:
                case EnumeratorGetByVal:
                case GetByVal:
                case PutByValDirect:
                case PutByVal:
                case PutByValDirectResolved:
                case PutByValMegamorphic:
                case EnumeratorPutByVal:
                case GetArrayLength:
                case GetUndetachedTypeArrayLength:
                case GetTypedArrayLengthAsInt52:
                case CheckArray:
                case CheckDetached:
                case GetIndexedPropertyStorage:
                case ResolveRope:
                case GetTypedArrayByteOffset:
                case GetTypedArrayByteOffsetAsInt52:
                case Phantom:
                case MovHint:
                    // Don't count these uses.
                    break;

                case SetLocal: {
                    // Find all uses of the source of the SetLocal. If any of them are a
                    // kind of CheckStructure, then we should notice them to ensure that
                    // we're not hoisting a check that would contravene checks that are
                    // already being performed.
                    VariableAccessData* variable = node->variableAccessData();
                    if (!shouldConsiderForHoisting<StructureTypeCheck>(variable))
                        break;
                    Node* source = node->child1().node();
                    for (auto* subNode : *block) {
                        switch (subNode->op()) {
                        case CheckStructure: {
                            if (subNode->child1() != source)
                                break;
                            
                            noticeStructureCheck(variable, subNode->structureSet());
                            break;
                        }
                        case MultiGetByOffset:
                        case MultiPutByOffset:
                        case MultiDeleteByOffset: {
                            if (subNode->child1() != source)
                                break;

                            noticeStructuresAccessedBy(variable, subNode);
                            break;
                        }
                        case MultiGetByVal:
                        case MultiPutByVal: {
                            if (m_graph.varArgChild(subNode, 0).node() != source)
                                break;
                            if (std::popcount(subNode->observedArrayModes()) > 1)
                                noticeStructureCheck(variable, RegisteredStructure());
                            break;
                        }
                        default:
                            break;
                        }
                    }
                    
                    m_graph.voteChildren(node, VoteOther);
                    break;
                }
                    
                default:
                    m_graph.voteChildren(node, VoteOther);
                    break;
                }
            }
        }
    }
        
    void identifyRedundantArrayChecks()
    {
        for (BlockIndex blockIndex = 0; blockIndex < m_graph.numBlocks(); ++blockIndex) {
            BasicBlock* block = m_graph.block(blockIndex);
            if (!block)
                continue;
            for (auto* node : *block) {
                switch (node->op()) {
                case CheckArray: {
                    Node* child = node->child1().node();
                    if (child->op() != GetLocal)
                        break;
                    VariableAccessData* variable = child->variableAccessData();
                    variable->vote(VoteCheckArray);
                    if (!shouldConsiderForHoisting<ArrayTypeCheck>(variable))
                        break;
                    noticeCheckArray(variable, node->arrayMode());
                    break;
                }

                case CheckStructure:
                case CheckDetached:
                case GetByOffset:
                case PutByOffset:
                case PutStructure:
                case ReallocatePropertyStorage:
                case GetButterfly:
                case EnumeratorGetByVal:
                case GetByVal:
                case MultiGetByVal:
                case PutByValDirect:
                case PutByVal:
                case PutByValDirectResolved:
                case PutByValMegamorphic:
                case MultiPutByVal:
                case EnumeratorPutByVal:
                case GetArrayLength:
                case GetUndetachedTypeArrayLength:
                case GetTypedArrayLengthAsInt52:
                case GetIndexedPropertyStorage:
                case ResolveRope:
                case Phantom:
                case MovHint:
                case MultiGetByOffset:
                case MultiPutByOffset:
                case MultiDeleteByOffset:
                    // Don't count these uses.
                    break;

                case AllocatePropertyStorage:
                case ArrayifyToStructure:
                case Arrayify: {
                    // Any Arrayify could change our indexing type, so disable
                    // all CheckArray hoisting.
                    Node* child = node->child1().node();
                    if (child->op() != GetLocal)
                        break;
                    VariableAccessData* variable = child->variableAccessData();
                    variable->vote(VoteOther);
                    if (!shouldConsiderForHoisting<ArrayTypeCheck>(variable))
                        break;
                    disableCheckArrayHoisting(variable);
                    break;
                }
                    
                case SetLocal: {
                    // Notice any CheckArray on the source of the SetLocal so we do not
                    // hoist a conflicting CheckArray. Structure and polymorphic array
                    // checks on the source are handled in
                    // disableArrayHoistingContravenedByOtherChecks() once all
                    // CheckArray candidates have been collected.
                    VariableAccessData* variable = node->variableAccessData();
                    if (!shouldConsiderForHoisting<ArrayTypeCheck>(variable))
                        break;
                    Node* source = node->child1().node();
                    for (auto subNode : *block) {
                        if (subNode->op() != CheckArray)
                            continue;
                        if (subNode->child1() != source)
                            continue;
                        noticeCheckArray(variable, subNode->arrayMode());
                    }

                    m_graph.voteChildren(node, VoteOther);
                    break;
                }

                default:
                    m_graph.voteChildren(node, VoteOther);
                    break;
                }
            }
        }
    }

    Node* baseForArrayHoistingContraventionCheck(Node* node)
    {
        switch (node->op()) {
        case CheckStructure:
        case CheckStructureOrEmpty:
        case MultiGetByOffset:
        case MultiPutByOffset:
        case MultiDeleteByOffset:
        case MatchStructure:
            return node->child1().node();
        case MultiGetByVal:
        case MultiPutByVal:
            return m_graph.varArgChild(node, 0).node();
        default:
            return nullptr;
        }
    }

    // Disable CheckArray hoisting for a variable when any structure check or polymorphic
    // array check on that variable (via GetLocal or via the source value of a SetLocal)
    // admits a structure or array mode that the candidate ArrayMode would reject.
    //
    // Hoisting places CheckArray / CheckArrayOrEmpty at every SetLocal and
    // SetArgumentDefinitely of the variable, which can run before control flow dispatches
    // on the value's type. For example, after inlining a polymorphic call `receiver.get(i)`
    // where `receiver` is either an Array subclass (Rows, Contiguous) or a plain object
    // (Wrapper, NonArray):
    //
    // Block #0
    //  0: GetByVal(...)                        // receiver (Rows or Wrapper)
    //  -: SetLocal(@0, loc1)
    //  1: MultiGetByOffset(@0, {Rows, Wrapper}, get)
    //  -: Branch / Switch on @1 -> #1, #2
    //
    // Block #1 (inlined Rows.prototype.get)
    //  2: GetLocal(loc1)
    //  -: CheckStructure(@2, {Rows})
    //  -: CheckArray(@2, Contiguous)           // nominates CheckArray(Contiguous) for loc1
    //  3: GetByVal(@2, ...)
    //
    // Block #2 (inlined Wrapper.prototype.get)
    //  4: GetLocal(loc1)
    //  -: CheckStructure(@4, {Wrapper})        // admits a NonArray structure
    //  5: GetByOffset(@4, data)
    //
    // Checking here after all CheckArray candidates across blocks have been collected
    // avoids block-ordering misses (such as visiting Block #0's SetLocal before Block #1's
    // CheckArray) and prevents hoisting Block #1's CheckArray(Contiguous) onto Block #0's
    // SetLocal(@0, loc1).
    void disableArrayHoistingContravenedByOtherChecks()
    {
        unsigned remainingCandidates = 0;
        for (const auto& entry : m_map) {
            if (entry.value.m_arrayModeIsValid && !entry.value.m_structure)
                ++remainingCandidates;
        }
        if (!remainingCandidates)
            return;

        for (BasicBlock* block : m_graph.blocksInNaturalOrder()) {
            for (Node* node : *block) {
                if (node->op() == SetLocal) {
                    auto iter = m_map.find(node->variableAccessData());
                    if (iter == m_map.end() || !iter->value.m_arrayModeIsValid || iter->value.m_structure)
                        continue;
                    Node* source = node->child1().node();
                    for (Node* subNode : *block) {
                        if (baseForArrayHoistingContraventionCheck(subNode) != source)
                            continue;
                        if (!isArrayModeContravenedByNode(iter->value.m_arrayMode, subNode))
                            continue;
                        iter->value.disableCheckArrayHoisting();
                        if (!--remainingCandidates)
                            return;
                        break;
                    }
                    continue;
                }

                Node* child = baseForArrayHoistingContraventionCheck(node);
                if (!child || child->op() != GetLocal)
                    continue;
                auto iter = m_map.find(child->variableAccessData());
                if (iter == m_map.end() || !iter->value.m_arrayModeIsValid || iter->value.m_structure)
                    continue;
                if (!isArrayModeContravenedByNode(iter->value.m_arrayMode, node))
                    continue;
                iter->value.disableCheckArrayHoisting();
                if (!--remainingCandidates)
                    return;
            }
        }
    }

    // Disable hoisting on variables that appear to mostly be used in
    // contexts where it doesn't make sense.
    template <typename TypeCheck>
    void disableHoistingForVariablesWithInsufficientVotes()
    {
        for (unsigned i = m_graph.m_variableAccessData.size(); i--;) {
            VariableAccessData* variable = &m_graph.m_variableAccessData[i];
            if (!variable->isRoot())
                continue;
            if (TypeCheck::hasEnoughVotesToHoist(variable))
                continue;
            HashMap<VariableAccessData*, CheckData>::iterator iter = m_map.find(variable);
            if (iter == m_map.end())
                continue;
            TypeCheck::disableHoisting(iter->value);
        }
    }

    // Disable check hoisting for variables that cross the OSR entry that
    // we're currently taking, and where the value currently does not have the
    // particular form we want (e.g. a contradictory ArrayMode or Struture).
    template <typename TypeCheck>
    void disableHoistingAcrossOSREntries()
    {
        for (BlockIndex blockIndex = 0; blockIndex < m_graph.numBlocks(); ++blockIndex) {
            BasicBlock* block = m_graph.block(blockIndex);
            if (!block)
                continue;
            ASSERT(block->isReachable);
            if (!block->isOSRTarget)
                continue;
            if (block->bytecodeBegin != m_graph.m_plan.osrEntryBytecodeIndex())
                continue;
            const Operands<std::optional<JSValue>>& mustHandleValues = m_graph.m_plan.mustHandleValues();
            for (size_t i = 0; i < mustHandleValues.size(); ++i) {
                Operand operand = mustHandleValues.operandForIndex(i);
                Node* node = block->variablesAtHead.operand(operand);
                if (!node)
                    continue;
                VariableAccessData* variable = node->variableAccessData();
                HashMap<VariableAccessData*, CheckData>::iterator iter = m_map.find(variable);
                if (iter == m_map.end())
                    continue;
                if (!TypeCheck::isValidToHoist(iter->value))
                    continue;
                std::optional<JSValue> value = mustHandleValues[i];
                if (!value || !value.value() || !value.value().isCell() || TypeCheck::isContravenedByValue(iter->value, value.value())) {
                    TypeCheck::disableHoisting(iter->value);
                    continue;
                }
            }
        }
    }

    void disableCheckArrayHoisting(VariableAccessData* variable)
    {
        HashMap<VariableAccessData*, CheckData>::AddResult result = m_map.add(variable, CheckData());
        result.iterator->value.disableCheckArrayHoisting();
    }

    template <typename TypeCheck>
    NODELETE bool shouldConsiderForHoisting(VariableAccessData* variable)
    {
        if (!variable->shouldUnboxIfPossible())
            return false;
        if (TypeCheck::hoistingPreviouslyFailed(variable))
            return false;
        if (!isCellSpeculation(variable->prediction()))
            return false;
        return true;
    }
    
    // We try to hoist checks to where the variable is set, however that set could be above some
    // control flow that limits the value. If the predicted type of the variable is wider than what
    // the check accepts we shouldn't hoist.
    static bool isPredictionAcceptedByCheck(VariableAccessData* variable, SpeculatedType acceptedTypes)
    {
        ASSERT(!speculationContains(variable->prediction(), SpecEmpty));
        return isSubtypeSpeculation(variable->prediction(), acceptedTypes);
    }

    void noticeStructureCheck(VariableAccessData* variable, RegisteredStructure structure)
    {
        if (structure && !isPredictionAcceptedByCheck(variable, speculationFromStructure(structure.get())))
            structure = RegisteredStructure();
        HashMap<VariableAccessData*, CheckData>::AddResult result = m_map.add(variable, CheckData(structure.get()));
        if (result.isNewEntry)
            return;
        if (result.iterator->value.m_structure == structure.get())
            return;
        result.iterator->value.m_structure = nullptr;
    }
    
    void noticeStructureCheck(VariableAccessData* variable, RegisteredStructureSet set)
    {
        if (set.size() != 1) {
            noticeStructureCheck(variable, RegisteredStructure());
            return;
        }
        noticeStructureCheck(variable, set.at(0));
    }

    void noticeStructuresAccessedBy(VariableAccessData* variable, Node* node)
    {
        StructureSet structures;
        switch (node->op()) {
        case MultiGetByOffset:
            for (const MultiGetByOffsetCase& getCase : node->multiGetByOffsetData().cases)
                structures.merge(getCase.set().toStructureSet());
            break;
        case MultiPutByOffset:
            for (const PutByVariant& variant : node->multiPutByOffsetData().variants)
                structures.merge(variant.oldStructure());
            break;
        case MultiDeleteByOffset:
            for (const DeleteByVariant& variant : node->multiDeleteByOffsetData().variants)
                structures.add(variant.oldStructure());
            break;
        default:
            RELEASE_ASSERT_NOT_REACHED();
            break;
        }

        if (structures.size() != 1) {
            noticeStructureCheck(variable, RegisteredStructure());
            return;
        }
        noticeStructureCheck(variable, m_graph.registerStructure(structures.onlyStructure()));
    }

    static SpeculatedType acceptedTypesForArrayMode(ArrayMode arrayMode)
    {
        switch (arrayMode.type()) {
        case Array::String:
            return SpecString;
        case Array::DirectArguments:
            return SpecDirectArguments;
        case Array::ScopedArguments:
            return SpecScopedArguments;
        case Array::Int8Array:
            return SpecInt8Array;
        case Array::Int16Array:
            return SpecInt16Array;
        case Array::Int32Array:
            return SpecInt32Array;
        case Array::Uint8Array:
            return SpecUint8Array;
        case Array::Uint8ClampedArray:
            return SpecUint8ClampedArray;
        case Array::Uint16Array:
            return SpecUint16Array;
        case Array::Uint32Array:
            return SpecUint32Array;
        case Array::Float16Array:
            return SpecFloat16Array;
        case Array::Float32Array:
            return SpecFloat32Array;
        case Array::Float64Array:
            return SpecFloat64Array;
        case Array::BigInt64Array:
            return SpecBigInt64Array;
        case Array::BigUint64Array:
            return SpecBigUint64Array;
        case Array::AnyTypedArray:
            return SpecTypedArrayView;
        case Array::Int32:
        case Array::Double:
        case Array::Contiguous:
        case Array::Undecided:
        case Array::ArrayStorage:
        case Array::SlowPutArrayStorage: {
            SpeculatedType excludedObjects = SpecTypedArrayView | SpecProxyObject;
            if (arrayMode.type() != Array::ArrayStorage && arrayMode.type() != Array::SlowPutArrayStorage)
                excludedObjects |= SpecDirectArguments | SpecScopedArguments;
            switch (arrayMode.arrayClass()) {
            case Array::OriginalArray:
            case Array::OriginalNonCopyOnWriteArray:
            case Array::OriginalCopyOnWriteArray:
                return SpecArray;
            case Array::Array:
                return SpecArray | SpecDerivedArray;
            case Array::NonArray:
            case Array::OriginalNonArray:
                return SpecObject & ~(SpecArray | SpecDerivedArray | excludedObjects);
            case Array::PossiblyArray:
                return SpecObject & ~excludedObjects;
            }
            RELEASE_ASSERT_NOT_REACHED();
        }
        case Array::Generic:
            return SpecCell;
        case Array::ForceExit:
        case Array::SelectUsingPredictions:
        case Array::SelectUsingArguments:
        case Array::Unprofiled:
            return SpecNone;
        }
        RELEASE_ASSERT_NOT_REACHED();
    }

    void noticeCheckArray(VariableAccessData* variable, ArrayMode arrayMode)
    {
        if (!isPredictionAcceptedByCheck(variable, acceptedTypesForArrayMode(arrayMode))) {
            disableCheckArrayHoisting(variable);
            return;
        }
        HashMap<VariableAccessData*, CheckData>::AddResult result = m_map.add(variable, CheckData(arrayMode));
        if (result.isNewEntry)
            return;
        if (!result.iterator->value.m_arrayModeHoistingOkay)
            return;
        if (result.iterator->value.m_arrayMode == arrayMode)
            return;
        if (!result.iterator->value.m_arrayModeIsValid) {
            result.iterator->value.m_arrayMode = arrayMode;
            result.iterator->value.m_arrayModeIsValid = true;
            return;
        }
        result.iterator->value.disableCheckArrayHoisting();
    }

    static bool isArrayModeContravenedByStructureSet(ArrayMode arrayMode, const RegisteredStructureSet& set)
    {
        for (RegisteredStructure structure : set) {
            if (!arrayMode.structureWouldPassArrayModeFiltering(structure.get()))
                return true;
        }
        return false;
    }

    static bool isArrayModeContravenedByStructureSet(ArrayMode arrayMode, const StructureSet& set)
    {
        for (Structure* structure : set) {
            if (!arrayMode.structureWouldPassArrayModeFiltering(structure))
                return true;
        }
        return false;
    }

    static bool isArrayModeContravenedByNode(ArrayMode arrayMode, Node* node)
    {
        switch (node->op()) {
        case CheckStructure:
        case CheckStructureOrEmpty:
            return isArrayModeContravenedByStructureSet(arrayMode, node->structureSet());
        case MultiGetByOffset:
            for (const MultiGetByOffsetCase& getCase : node->multiGetByOffsetData().cases) {
                if (isArrayModeContravenedByStructureSet(arrayMode, getCase.set()))
                    return true;
            }
            return false;
        case MultiPutByOffset:
            for (const PutByVariant& variant : node->multiPutByOffsetData().variants) {
                if (isArrayModeContravenedByStructureSet(arrayMode, variant.oldStructure()))
                    return true;
            }
            return false;
        case MultiDeleteByOffset:
            for (const DeleteByVariant& variant : node->multiDeleteByOffsetData().variants) {
                if (!arrayMode.structureWouldPassArrayModeFiltering(variant.oldStructure()))
                    return true;
            }
            return false;
        case MatchStructure:
            for (const MatchStructureVariant& variant : node->matchStructureData().variants) {
                if (!arrayMode.structureWouldPassArrayModeFiltering(variant.structure.get()))
                    return true;
            }
            return false;
        case MultiGetByVal:
        case MultiPutByVal:
            if (arrayMode.isSomeTypedArrayView() && !arrayMode.mayBeResizableOrGrowableSharedTypedArray()
                && node->arrayMode().mayBeResizableOrGrowableSharedTypedArray())
                return true;
            return !arrayModesAlreadyChecked(node->observedArrayModes(), arrayMode.arrayModesThatPassFiltering());
        default:
            RELEASE_ASSERT_NOT_REACHED();
            return false;
        }
    }

    HashMap<VariableAccessData*, CheckData> m_map;
};

bool performTypeCheckHoisting(Graph& graph)
{
    return runPhase<TypeCheckHoistingPhase>(graph);
}

struct ArrayTypeCheck {
    NODELETE static bool isValidToHoist(CheckData& checkData)
    {
        return checkData.m_arrayModeIsValid;
    }

    NODELETE static void disableHoisting(CheckData& checkData)
    {
        checkData.disableCheckArrayHoisting();
    }

    static bool isContravenedByValue(CheckData& checkData, JSValue value)
    {
        ASSERT(value.isCell());
        return !checkData.m_arrayMode.structureWouldPassArrayModeFiltering(value.asCell()->structure());
    }

    NODELETE static bool hasEnoughVotesToHoist(VariableAccessData* variable)
    {
        return variable->voteRatio() >= Options::checkArrayVoteRatioForHoisting();
    }

    NODELETE static bool hoistingPreviouslyFailed(VariableAccessData* variable)
    {
        return variable->checkArrayHoistingFailed();
    }
};

struct StructureTypeCheck {
    NODELETE static bool isValidToHoist(CheckData& checkData)
    {
        return checkData.m_structure;
    }

    NODELETE static void disableHoisting(CheckData& checkData)
    {
        checkData.m_structure = nullptr;
    }

    NODELETE static bool isContravenedByValue(CheckData& checkData, JSValue value)
    {
        ASSERT(value.isCell());
        return checkData.m_structure != value.asCell()->structure();
    }

    NODELETE static bool hasEnoughVotesToHoist(VariableAccessData* variable)
    {
        return variable->voteRatio() >= Options::structureCheckVoteRatioForHoisting();
    }

    NODELETE static bool hoistingPreviouslyFailed(VariableAccessData* variable)
    {
        return variable->structureCheckHoistingFailed();
    }
};

} // namespace JSC::DFG

#endif // ENABLE(DFG_JIT)


