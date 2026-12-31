/*
 * Copyright (C) 2011-2021 Apple Inc. All rights reserved.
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
#include "DFGGraph.h"

#if ENABLE(DFG_JIT)

#include "ArrayPrototype.h"
#include "CacheableIdentifierInlines.h"
#include "CodeBlock.h"
#include "CodeBlockWithJITType.h"
#include "DFGBackwardsCFG.h"
#include "DFGBackwardsDominators.h"
#include "DFGCFG.h"
#include "DFGClobberSet.h"
#include "DFGClobbersExitState.h"
#include "DFGControlEquivalenceAnalysis.h"
#include "DFGDominators.h"
#include "DFGFlowIndexing.h"
#include "DFGFlowMap.h"
#include "DFGMayExit.h"
#include "DFGNaturalLoops.h"
#include "DFGVariableAccessDataDump.h"
#include "FullBytecodeLiveness.h"
#include "FunctionExecutableDump.h"
#include "GetterSetter.h"
#include "JIT.h"
#include "JSLexicalEnvironment.h"
#include "JSModuleEnvironment.h"
#include "LinkBuffer.h"
#include "MaxFrameExtentForSlowPathCall.h"
#include "OperandsInlines.h"
#include "ProfilerSupport.h"
#include "RegExpObject.h"
#include "SlotVisitorInlines.h"
#include "Snippet.h"
#include "StackAlignment.h"
#include "StructureInlines.h"
#include <array>
#include <wtf/CommaPrinter.h>
#include <wtf/GraphOrdering.h>
#include <wtf/ListDump.h>

WTF_ALLOW_UNSAFE_BUFFER_USAGE_BEGIN

namespace JSC::DFG {

static constexpr bool dumpOSRAvailabilityData = false;

// Creates an array of stringized names.
static constexpr auto dfgOpNames = WTF::toArray<ASCIILiteral>({
#define STRINGIZE_DFG_OP_ENUM(opcode, flags) #opcode ## _s ,
    FOR_EACH_DFG_OP(STRINGIZE_DFG_OP_ENUM)
#undef STRINGIZE_DFG_OP_ENUM
});

Graph::Graph(VM& vm, Plan& plan)
    : m_vm(vm)
    , m_plan(plan)
    , m_codeBlock(m_plan.codeBlock())
    , m_profiledBlock(m_codeBlock->alternative())
    , m_ssaCFG(makeUniqueWithoutFastMallocCheck<SSACFG>(*this))
    , m_nextMachineLocal(0)
    , m_fixpointState(BeforeFixpoint)
    , m_structureRegistrationState(HaveNotStartedRegistering)
    , m_form(LoadStore)
    , m_unificationState(LocallyUnified)
    , m_refCountState(EverythingIsLive)
{
    ASSERT(m_profiledBlock);
    
    m_hasDebuggerEnabled = m_profiledBlock->wasCompiledWithDebuggingOpcodes() || Options::forceDebuggerBytecodeGeneration();
    
    m_indexingCache = makeUniqueWithoutFastMallocCheck<FlowIndexing>(*this);
    m_abstractValuesCache = makeUniqueWithoutFastMallocCheck<FlowMap<AbstractValue>>(*this);

    registerStructure(vm.structureStructure.get());
    this->stringStructure = registerStructure(vm.stringStructure.get());
    this->symbolStructure = registerStructure(vm.symbolStructure.get());

    if (Options::dumpIonGraph()) {
        m_ionGraphFunction = JSON::Object::create();
        auto passes = JSON::Array::create();
        m_ionGraphPasses = passes.get();
        m_ionGraphFunction->setString("name"_s, m_codeBlock->inferredNameWithHash().impl());
        m_ionGraphFunction->setString("tier"_s, m_plan.isFTL() ? "FTL"_s : "DFG"_s);
        m_ionGraphFunction->setBoolean("osr"_s, m_plan.mode() == JITCompilationMode::FTLForOSREntry);
        m_ionGraphFunction->setArray("passes"_s, WTF::move(passes));
    }
}

Graph::~Graph()
{
    dumpAndReleaseIonGraph();
}

ASCIILiteral Graph::opName(NodeType op)
{
    return dfgOpNames[op];
}

static void printWhiteSpace(PrintStream& out, unsigned amount)
{
    while (amount-- > 0)
        out.print(" ");
}

bool Graph::dumpCodeOrigin(PrintStream& out, const char* prefixStr, Node*& previousNodeRef, Node* currentNode, DumpContext* context)
{
    Prefix myPrefix(prefixStr);
    Prefix& prefix = prefixStr ? myPrefix : m_prefix;

    if (!currentNode->origin.semantic)
        return false;
    
    Node* previousNode = previousNodeRef;
    previousNodeRef = currentNode;

    if (!previousNode)
        return false;
    
    if (previousNode->origin.semantic.inlineCallFrame() == currentNode->origin.semantic.inlineCallFrame())
        return false;
    
    Vector<CodeOrigin> previousInlineStack = previousNode->origin.semantic.inlineStack();
    Vector<CodeOrigin> currentInlineStack = currentNode->origin.semantic.inlineStack();
    unsigned commonSize = std::min(previousInlineStack.size(), currentInlineStack.size());
    unsigned indexOfDivergence = commonSize;
    for (unsigned i = 0; i < commonSize; ++i) {
        if (previousInlineStack[i].inlineCallFrame() != currentInlineStack[i].inlineCallFrame()) {
            indexOfDivergence = i;
            break;
        }
    }
    
    bool hasPrinted = false;
    
    // Print the pops.
    for (unsigned i = previousInlineStack.size(); i-- > indexOfDivergence;) {
        out.print(prefix);
        printWhiteSpace(out, i * 2);
        out.print("<-- ", inContext(*previousInlineStack[i].inlineCallFrame(), context), "\n");
        hasPrinted = true;
    }
    
    // Print the pushes.
    for (unsigned i = indexOfDivergence; i < currentInlineStack.size(); ++i) {
        out.print(prefix);
        printWhiteSpace(out, i * 2);
        out.print("--> ", inContext(*currentInlineStack[i].inlineCallFrame(), context), "\n");
        hasPrinted = true;
    }
    
    return hasPrinted;
}

int Graph::amountOfNodeWhiteSpace(Node* node)
{
    return (node->origin.semantic.inlineDepth() - 1) * 2;
}

void Graph::printNodeWhiteSpace(PrintStream& out, Node* node)
{
    printWhiteSpace(out, amountOfNodeWhiteSpace(node));
}

void Graph::dump(PrintStream& out, const char* prefixStr, Node* node, DumpContext* context, bool inIonGraph)
{
    NodeType op = node->op();

    unsigned refCount = node->refCount();
    bool mustGenerate = node->mustGenerate();
    if (mustGenerate)
        --refCount;

    CommaPrinter comma;
    if (inIonGraph) {
        out.print(opName(op), "("_s);
        DFG_NODE_DO_TO_CHILDREN(*this, node, [&](Node*, Edge edge) {
            out.print(comma);
            if (!edge.isProved())
                out.print("Check:");
            out.print(edge.useKind(), ":");
            if (DFG::doesKill(edge.killStatusUnchecked()))
                out.print("Kill:");
            out.print(opName(edge->op()), "#"_s, edge->index());
        });
    } else {
        Prefix myPrefix(prefixStr);
        Prefix& prefix = prefixStr ? myPrefix : m_prefix;
        out.print(prefix);
        printNodeWhiteSpace(out, node);

        // Example/explanation of dataflow dump output
        //
        //   D@14:   <!2:7>  GetByVal(@3, @13)
        //     ^1     ^2 ^3     ^4       ^5
        //
        // (1) The nodeIndex of this operation.
        // (2) The reference count. The number printed is the 'real' count,
        //     not including the 'mustGenerate' ref. If the node is
        //     'mustGenerate' then the count it prefixed with '!'.
        // (3) The virtual register slot assigned to this node.
        // (4) The name of the operation.
        // (5) The arguments to the operation. The may be of the form:
        //         D@#  - a NodeIndex referencing a prior node in the graph.
        //         arg# - an argument number.
        //         id#  - the index in the CodeBlock of an identifier { if codeBlock is passed to dump(), the string representation is displayed }.
        //         var# - the index of a var on the global object, used by GetGlobalVar/GetGlobalLexicalVariable/PutGlobalVariable operations.
        int nodeIndex = node->index();
        const char* prefixPadding = nodeIndex < 10 ? "   " : nodeIndex < 100 ? "  " : " ";
        out.printf("%sD@%d:<%c%u:", prefixPadding, nodeIndex, mustGenerate ? '!' : ' ', refCount);
        if (node->hasResult() && node->hasVirtualRegister() && node->virtualRegister().isValid())
            out.print(node->virtualRegister());
        else
            out.print("-"_s);
        out.print(">\t"_s, opName(op), "("_s);
        DFG_NODE_DO_TO_CHILDREN(*this, node, [&](Node*, Edge edge) {
            out.print(comma, edge);
        });
    }

    if (toUTF8CString(NodeFlagsDump(node->flags())) != "<empty>"_s)
        out.print(comma, NodeFlagsDump(node->flags()));
    if (node->prediction())
        out.print(comma, SpeculationDump(node->prediction()));
    if (node->hasNumberOfArgumentsToSkip())
        out.print(comma, "numberOfArgumentsToSkip = "_s, node->numberOfArgumentsToSkip());
    if (node->hasNumberOfBoundArguments())
        out.print(comma, "numberOfBoundArguments = "_s, node->numberOfBoundArguments());
    if (node->hasArrayMode())
        out.print(comma, node->arrayMode());
    if (node->hasArrayModes())
        out.print(comma, ArrayModesDump(node->arrayModes()));
    if (node->hasArithUnaryType())
        out.print(comma, "Type:"_s, node->arithUnaryType());
    if (node->hasArithMode())
        out.print(comma, node->arithMode());
    if (node->hasArithRoundingMode())
        out.print(comma, "Rounding:"_s, node->arithRoundingMode());
    if (node->hasScopeOffset())
        out.print(comma, node->scopeOffset());
    if (node->hasDirectArgumentsOffset())
        out.print(comma, node->capturedArgumentsOffset());
    if (node->hasArgumentIndex())
        out.print(comma, node->argumentIndex());
    if (node->hasRegisterPointer())
        out.print(comma, "global", "("_s, RawPointer(node->variablePointer()), ")"_s);
    if (node->hasIdentifier() && node->identifierNumber() != UINT32_MAX)
        out.print(comma, "id"_s, node->identifierNumber(), "{"_s, identifiers()[node->identifierNumber()], "}"_s);
    if (node->hasCacheableIdentifier() && node->cacheableIdentifier())
        out.print(comma, "cachable-id {"_s, node->cacheableIdentifier(), "}"_s);
    if (node->hasCacheType())
        out.print(comma, node->cacheType());
    if (node->hasPromotedLocationDescriptor())
        out.print(comma, node->promotedLocationDescriptor());
    if (node->hasClassInfo())
        out.print(comma, *node->classInfo());
    if (node->hasStructureSet())
        out.print(comma, inContext(node->structureSet().toStructureSet(), context));
    if (node->hasStructure())
        out.print(comma, inContext(*node->structure().get(), context));
    if (node->op() == CPUIntrinsic)
        out.print(comma, intrinsicName(node->intrinsic()));
    if (node->hasTransition()) {
        out.print(comma, pointerDumpInContext(node->transition(), context));
        out.print(", ID:"_s, node->transition()->next->id().bits());
    }
    if (node->hasCellOperand()) {
        if (!node->cellOperand()->value() || !node->cellOperand()->value().isCell())
            out.print(comma, "invalid cell operand: "_s, node->cellOperand()->value());
        else {
            out.print(comma, pointerDump(node->cellOperand()->value().asCell()));
            if (node->cellOperand()->value().isCell()) {
                CallVariant variant(node->cellOperand()->value().asCell());
                if (ExecutableBase* executable = variant.executable()) {
                    if (executable->isHostFunction())
                        out.print(comma, "<host function>"_s);
                    else if (FunctionExecutable* functionExecutable = dynamicDowncast<FunctionExecutable>(executable))
                        out.print(comma, FunctionExecutableDump(functionExecutable));
                    else
                        out.print(comma, "<non-function executable>"_s);
                }
            }
        }
    }
    if (node->hasQueriedType()) {
        JSTypeRange range = node->queriedType();
        if (range.first == range.last)
            out.print(comma, range.first);
        else
            out.print(comma, range.first, "..."_s, range.last);
    }
    if (node->hasStructureFlags())
        out.print(comma, node->structureFlags());
    if (node->hasStorageAccessData()) {
        StorageAccessData& storageAccessData = node->storageAccessData();
        out.print(comma, "id"_s, storageAccessData.identifierNumber, "{"_s, identifiers()[storageAccessData.identifierNumber], "}"_s);
        out.print(", "_s, static_cast<ptrdiff_t>(storageAccessData.offset));
    }
    if (node->hasMultiGetByOffsetData()) {
        MultiGetByOffsetData& data = node->multiGetByOffsetData();
        out.print(comma, "id", data.identifierNumber, "{", identifiers()[data.identifierNumber], "}");
        for (unsigned i = 0; i < data.cases.size(); ++i)
            out.print(comma, inContext(data.cases[i], context));
    }
    if (node->hasMultiPutByOffsetData()) {
        MultiPutByOffsetData& data = node->multiPutByOffsetData();
        out.print(comma, "id"_s, data.identifierNumber, "{"_s, identifiers()[data.identifierNumber], "}"_s);
        for (unsigned i = 0; i < data.variants.size(); ++i)
            out.print(comma, inContext(data.variants[i], context));
    }
    if (node->hasMultiDeleteByOffsetData()) {
        MultiDeleteByOffsetData& data = node->multiDeleteByOffsetData();
        out.print(comma, "id"_s, data.identifierNumber, "{"_s, identifiers()[data.identifierNumber], "}"_s);
        for (unsigned i = 0; i < data.variants.size(); ++i)
            out.print(comma, inContext(data.variants[i], context));
    }
    if (node->hasMatchStructureData()) {
        for (MatchStructureVariant& variant : node->matchStructureData().variants)
            out.print(comma, inContext(*variant.structure.get(), context), "=>"_s, variant.result);
    }
    ASSERT(node->hasVariableAccessData(*this) == node->accessesStack(*this));
    if (node->hasVariableAccessData(*this)) {
        VariableAccessData* variableAccessData = node->tryGetVariableAccessData();
        if (variableAccessData) {
            Operand operand = variableAccessData->operand();
            out.print(comma, variableAccessData->operand(), "("_s, VariableAccessDataDump(*this, variableAccessData), ")"_s);
            operand = variableAccessData->machineLocal();
            if (operand.isValid())
                out.print(comma, "machine:"_s, operand);
        }
    }
    if (node->hasStackAccessData()) {
        StackAccessData* data = node->stackAccessData();
        out.print(comma, data->operand);
        if (data->machineLocal.isValid())
            out.print(comma, "machine:"_s, data->machineLocal);
        out.print(comma, data->format);
    }
    if (node->hasUnlinkedOperand())
        out.print(comma, node->unlinkedOperand());
    if (node->hasVectorLengthHint())
        out.print(comma, "vectorLengthHint = "_s, node->vectorLengthHint());
    if (node->hasLazyJSValue())
        out.print(comma, node->lazyJSValue());
    if (node->hasIndexingType())
        out.print(comma, IndexingTypeDump(node->indexingMode()));
    if (node->hasTypedArrayType())
        out.print(comma, node->typedArrayType());
    if (node->hasPhi())
        out.print(comma, "^"_s, node->phi()->index());
    if (node->hasExecutionCounter())
        out.print(comma, RawPointer(node->executionCounter()));
    if (node->hasWatchpointSet())
        out.print(comma, RawPointer(node->watchpointSet()));
    if (node->hasStoragePointer())
        out.print(comma, RawPointer(node->storagePointer()));
    if (node->hasObjectMaterializationData())
        out.print(comma, node->objectMaterializationData());
    if (node->hasCallVarargsData())
        out.print(comma, "firstVarArgOffset = "_s, node->callVarargsData()->firstVarArgOffset);
    if (node->hasLoadVarargsData()) {
        LoadVarargsData* data = node->loadVarargsData();
        out.print(comma, "start = "_s, data->start, ", count = "_s, data->count);
        if (data->machineStart.isValid())
            out.print(", machineStart = ", data->machineStart);
        if (data->machineCount.isValid())
            out.print(", machineCount = "_s, data->machineCount);
        out.print(", offset = "_s, data->offset, ", mandatoryMinimum = "_s, data->mandatoryMinimum);
        out.print(", limit = "_s, data->limit);
    }
    if (node->hasInternalFieldIndex())
        out.print(comma, "internalFieldIndex = "_s, node->internalFieldIndex());
    if (node->hasCallDOMGetterData()) {
        CallDOMGetterData* data = node->callDOMGetterData();
        out.print(comma, "id"_s, data->identifierNumber, "{"_s, identifiers()[data->identifierNumber], "}"_s);
        out.print(", domJIT = "_s, RawPointer(data->domJIT));
    }
    if (node->hasIgnoreLastIndexIsWritable())
        out.print(comma, "ignoreLastIndexIsWritable = "_s, node->ignoreLastIndexIsWritable());
    if (node->hasIntrinsic())
        out.print(comma, "intrinsic = "_s, node->intrinsic());
    if (node->isConstant())
        out.print(comma, pointerDumpInContext(node->constant(), context));
    if (node->hasCallLinkStatus())
        out.print(comma, *node->callLinkStatus());
    if (node->hasGetByStatus())
        out.print(comma, *node->getByStatus());
    if (node->hasInByStatus())
        out.print(comma, *node->inByStatus());
    if (node->hasPutByStatus())
        out.print(comma, *node->putByStatus());
    if (node->hasEnumeratorMetadata())
        out.print(comma, "enumeratorModes = "_s, node->enumeratorMetadata().toRaw());
    if (node->hasExtractOffset())
        out.print(comma, "<<"_s, node->extractOffset());
    if (node->isJump())
        out.print(comma, "T:"_s, *node->targetBlock());
    if (node->isBranch())
        out.print(comma, "T:"_s, node->branchData()->taken, ", F:"_s, node->branchData()->notTaken);
    if (node->isSwitch()) {
        SwitchData* data = node->switchData();
        out.print(comma, data->kind);
        for (unsigned i = 0; i < data->cases.size(); ++i)
            out.print(comma, inContext(data->cases[i].value, context), ":"_s, data->cases[i].target);
        out.print(comma, "default:"_s, data->fallThrough);
    }
    if (node->isEntrySwitch()) {
        EntrySwitchData* data = node->entrySwitchData();
        for (unsigned i = 0; i < data->cases.size(); ++i)
            out.print(comma, BranchTarget(data->cases[i]));
    }
    ClobberSet reads;
    ClobberSet writes;
    addReadsAndWrites(*this, node, reads, writes);
    if (!reads.isEmpty())
        out.print(comma, "R:"_s, sortedListDump(reads.direct(), ","_s));
    if (!writes.isEmpty())
        out.print(comma, "W:"_s, sortedListDump(writes.direct(), ","_s));
    ExitMode exitMode = mayExit(*this, node);
    if (exitMode != DoesNotExit)
        out.print(comma, exitMode);
    if (clobbersExitState(*this, node))
        out.print(comma, "ClobbersExit"_s);
    if (node->origin.isSet()) {
        out.print(comma);
        node->origin.semantic.bytecodeIndex().dump(out, inIonGraph);
        if (node->origin.semantic != node->origin.forExit && node->origin.forExit.isSet()) {
            out.print(comma, "exit: "_s);
            node->origin.forExit.dump(out, inIonGraph);
        }
    }
    out.print(comma, node->origin.exitOK ? "ExitValid"_s : "ExitInvalid"_s);
    if (node->origin.wasHoisted)
        out.print(comma, "WasHoisted"_s);
    out.print(")");

    if (node->accessesStack(*this) && node->tryGetVariableAccessData())
        out.print("  predicting "_s, SpeculationDump(node->tryGetVariableAccessData()->prediction()));
    else if (node->hasHeapPrediction())
        out.print("  predicting "_s, SpeculationDump(node->getHeapPrediction()));

    if (!inIonGraph)
        out.print("\n"_s);
}

bool Graph::terminalsAreValid()
{
    for (BasicBlock* block : blocksInNaturalOrder()) {
        if (!block->terminal())
            return false;
    }
    return true;
}

NODELETE static BasicBlock* unboxLoopNode(const CPSCFG::Node& node) { return node.node(); }
NODELETE static BasicBlock* unboxLoopNode(BasicBlock* block LIFETIME_BOUND) { return block; }

void Graph::dumpBlockHeader(PrintStream& out, const char* prefixStr, BasicBlock* block, PhiNodeDumpMode phiNodeDumpMode, DumpContext* context)
{
    Prefix myPrefix(prefixStr);
    Prefix& prefix = prefixStr ? myPrefix : m_prefix;

    out.print(prefix, "Block ", *block);
#if ASSERT_ENABLED
    if (block->cloneSource)
        out.print("<-", block->cloneSource);
#endif
    out.print(" (", inContext(block->at(0)->origin.semantic, context), "):", block->isReachable ? "" : " (skipped)", block->isOSRTarget ? " (OSR target)" : "", block->isCatchEntrypoint ? " (Catch Entrypoint)" : "", "\n");
    if (block->executionCount == block->executionCount)
        out.print(prefix, "  Execution count: ", block->executionCount, "\n");
    out.print(prefix, "  Predecessors:");
    for (size_t i = 0; i < block->predecessors.size(); ++i)
        out.print(" ", *block->predecessors[i]);
    out.print("\n");
    out.print(prefix, "  Successors:");
    if (block->terminal()) {
        for (BasicBlock* successor : block->successors()) {
            out.print(" ", *successor);
        }
    } else
        out.print(" <invalid>");
    out.print("\n");

    auto printDominators = [&] (auto& dominators) {
        out.print(prefix, "  Dominated by: ", dominators.dominatorsOf(block), "\n");
        out.print(prefix, "  Dominates: ", dominators.blocksDominatedBy(block), "\n");
        out.print(prefix, "  Dominance Frontier: ", dominators.dominanceFrontierOf(block), "\n");
        out.print(prefix, "  Iterated Dominance Frontier: ",
            dominators.iteratedDominanceFrontierOf(typename std::remove_reference<decltype(dominators)>::type::List { block }), "\n");
    };

    if (terminalsAreValid()) {
        if (m_ssaDominators)
            printDominators(*m_ssaDominators);
        else if (m_cpsDominators)
            printDominators(*m_cpsDominators);
    }

    if (m_backwardsDominators && terminalsAreValid()) {
        out.print(prefix, "  Backwards dominates by: ", m_backwardsDominators->dominatorsOf(block), "\n");
        out.print(prefix, "  Backwards dominates: ", m_backwardsDominators->blocksDominatedBy(block), "\n");
    }
    if (m_controlEquivalenceAnalysis && terminalsAreValid()) {
        out.print(prefix, "  Control equivalent to:");
        for (BasicBlock* otherBlock : blocksInNaturalOrder()) {
            if (m_controlEquivalenceAnalysis->areEquivalent(block, otherBlock))
                out.print(" ", *otherBlock);
        }
        out.print("\n");
    }

    auto printNaturalLoops = [&] (auto& naturalLoops) {
        if (const auto* loop = naturalLoops->headerOf(block)) {
            out.print(prefix, "  Loop header, contains:");
            Vector<BlockIndex> sortedBlockList;
            for (unsigned i = 0; i < loop->size(); ++i)
                sortedBlockList.append(unboxLoopNode(loop->at(i))->index());
            std::ranges::sort(sortedBlockList);
            for (unsigned i = 0; i < sortedBlockList.size(); ++i)
                out.print(" #", sortedBlockList[i]);
            out.print("\n");
        }
        
        auto containingLoops = naturalLoops->loopsOf(block);
        if (!containingLoops.isEmpty()) {
            out.print(prefix, "  Containing loop headers:");
            for (unsigned i = 0; i < containingLoops.size(); ++i)
                out.print(" ", *unboxLoopNode(containingLoops[i]->header()));
            out.print("\n");
        }
    };

    if (m_ssaNaturalLoops)
        printNaturalLoops(m_ssaNaturalLoops);
    else if (m_cpsNaturalLoops)
        printNaturalLoops(m_cpsNaturalLoops);

    if (!block->phis.isEmpty()) {
        out.print(prefix, "  Phi Nodes:");
        for (size_t i = 0; i < block->phis.size(); ++i) {
            Node* phiNode = block->phis[i];
            ASSERT(phiNode->op() == Phi);
            if (!phiNode->shouldGenerate() && phiNodeDumpMode == DumpLivePhisOnly)
                continue;

            out.print(" D@", phiNode->index(), "<", phiNode->operand(), ",", phiNode->refCount());
            if (toUTF8CString(NodeFlagsDump(phiNode->flags())) != "<empty>"_s)
                out.print(", ", NodeFlagsDump(phiNode->flags()));
            out.print(">->(");
            if (phiNode->child1()) {
                out.print("D@", phiNode->child1()->index());
                if (phiNode->child2()) {
                    out.print(", D@", phiNode->child2()->index());
                    if (phiNode->child3())
                        out.print(", D@", phiNode->child3()->index());
                }
            }
            out.print(")", i + 1 < block->phis.size() ? "," : "");
        }
        out.print("\n");
    }
}

void Graph::dump(PrintStream& out, DumpContext* context)
{
    Prefix& prefix = m_prefix;
    DumpContext myContext;
    myContext.graph = this;
    if (!context)
        context = &myContext;
    
    out.print("\n");
    out.print(prefix, "DFG for ", CodeBlockWithJITType(m_codeBlock, JITType::DFGJIT), ":\n");
    out.print(prefix, "  Fixpoint state: ", m_fixpointState, "; Form: ", m_form, "; Unification state: ", m_unificationState, "; Ref count state: ", m_refCountState, "\n");
    if (m_form == SSA) {
        for (unsigned entrypointIndex = 0; entrypointIndex < m_argumentFormats.size(); ++entrypointIndex)
            out.print(prefix, "  Argument formats for entrypoint index: ", entrypointIndex, " : ", listDump(m_argumentFormats[entrypointIndex]), "\n");
    }
    else {
        for (const auto& pair : m_rootToArguments)
            out.print(prefix, "  Arguments for block#", pair.key->index(), ": ", listDump(pair.value), "\n");
    }
    out.print("\n");
    
    Node* lastNode = nullptr;
    for (size_t b = 0; b < m_blocks.size(); ++b) {
        BasicBlock* block = m_blocks[b].get();
        if (!block)
            continue;
        prefix.blockIndex = block->index();
        dumpBlockHeader(out, Prefix::noString, block, DumpAllPhis, context);
        out.print(prefix, "  States: ", block->cfaStructureClobberStateAtHead);
        if (!block->cfaHasVisited)
            out.print(", CurrentlyCFAUnreachable");
        if (!block->intersectionOfCFAHasVisited)
            out.print(", CFAUnreachable");
        out.print("\n");
        switch (m_form) {
        case LoadStore:
        case ThreadedCPS: {
            out.print(prefix, "  Vars Before: ");
            if (block->cfaHasVisited)
                out.print(inContext(block->valuesAtHead, context));
            else
                out.print("<empty>");
            out.print("\n");
            out.print(prefix, "  Intersected Vars Before: ");
            if (block->intersectionOfCFAHasVisited && block->intersectionOfPastValuesAtHead.size())
                out.print(inContext(block->intersectionOfPastValuesAtHead, context));
            else
                out.print("<empty>");
            out.print("\n");
            out.print(prefix, "  Var Links: ", block->variablesAtHead, "\n");
            break;
        }
            
        case SSA: {
            RELEASE_ASSERT(block->ssa);
            if (dumpOSRAvailabilityData)
                out.print(prefix, "  Availability: ", block->ssa->availabilityAtHead, "\n");
            out.print(prefix, "  Live: ", nodeListDump(block->ssa->liveAtHead), "\n");
            out.print(prefix, "  Values: ", nodeValuePairListDump(block->ssa->valuesAtHead, context), "\n");
            break;
        } }
        for (size_t i = 0; i < block->size(); ++i) {
            prefix.clearNodeIndex();
            dumpCodeOrigin(out, Prefix::noString, lastNode, block->at(i), context);
            prefix.nodeIndex = i;
            dump(out, Prefix::noString, block->at(i), context);
        }
        prefix.clearNodeIndex();
        out.print(prefix, "  States: ", block->cfaBranchDirection, ", ", block->cfaStructureClobberStateAtTail);
        if (!block->cfaDidFinish)
            out.print(", CFAInvalidated");
        out.print("\n");
        switch (m_form) {
        case LoadStore:
        case ThreadedCPS: {
            out.print(prefix, "  Vars After: ");
            if (block->cfaHasVisited)
                out.print(inContext(block->valuesAtTail, context));
            else
                out.print("<empty>");
            out.print("\n");
            out.print(prefix, "  Var Links: ", block->variablesAtTail, "\n");
            break;
        }
            
        case SSA: {
            RELEASE_ASSERT(block->ssa);
            if (dumpOSRAvailabilityData)
                out.print(prefix, "  Availability: ", block->ssa->availabilityAtTail, "\n");
            out.print(prefix, "  Live: ", nodeListDump(block->ssa->liveAtTail), "\n");
            out.print(prefix, "  Values: ", nodeValuePairListDump(block->ssa->valuesAtTail, context), "\n");
            break;
        } }
        out.print("\n");
    }
    prefix.clearBlockIndex();

    out.print(prefix, "GC Values:\n");
    for (FrozenValue& value : m_frozenValues) {
        if (value.pointsToHeap())
            out.print(prefix, "    ", inContext(value, &myContext), "\n");
    }

    out.print(inContext(watchpoints(), &myContext));
    
    if (!myContext.isEmpty()) {
        StringPrintStream prefixStr;
        prefixStr.print(prefix);
        myContext.dump(out, prefixStr.toUTF8CString());
        out.print("\n");
    }
}

void Graph::deleteNode(Node* node)
{
    if (validationEnabled() && m_form == SSA) {
        for (BasicBlock* block : blocksInNaturalOrder()) {
            DFG_ASSERT(*this, node, !block->ssa->liveAtHead.contains(node));
            DFG_ASSERT(*this, node, !block->ssa->liveAtTail.contains(node));
        }
    }

    m_nodes.remove(node);
}

void Graph::packNodeIndices()
{
    m_nodes.packIndices();
}

void Graph::clearAbstractValues()
{
    m_abstractValuesCache->clear();
}

void Graph::dethread()
{
    if (m_form == LoadStore || m_form == SSA)
        return;

    for (BlockIndex blockIndex = m_blocks.size(); blockIndex--;) {
        BasicBlock* block = m_blocks[blockIndex].get();
        if (!block)
            continue;
        for (unsigned phiIndex = block->phis.size(); phiIndex--;) {
            Node* phi = block->phis[phiIndex];
            phi->children.reset();
        }
    }
    
    m_form = LoadStore;
}

void Graph::handleSuccessor(Vector<BasicBlock*, 16>& worklist, BasicBlock* block, BasicBlock* successor)
{
    if (!successor->isReachable) {
        successor->isReachable = true;
        worklist.append(successor);
    }
    
    // Each block is visited once, so several edges from one block to the same successor are
    // appended back to back, and comparing with the last predecessor dedups them.
    if (successor->predecessors.isEmpty() || successor->predecessors.last() != block)
        successor->predecessors.append(block);
}

void Graph::determineReachability()
{
    Vector<BasicBlock*, 16> worklist;
    for (BasicBlock* entrypoint : m_roots) {
        if (entrypoint->isReachable)
            continue;
        entrypoint->isReachable = true;
        worklist.append(entrypoint);
    }
    while (!worklist.isEmpty()) {
        BasicBlock* block = worklist.takeLast();
        for (unsigned i = block->numSuccessors(); i--;)
            handleSuccessor(worklist, block, block->successor(i));
    }
}

void Graph::clearReachability()
{
    for (BlockIndex blockIndex = m_blocks.size(); blockIndex--;) {
        BasicBlock* block = m_blocks[blockIndex].get();
        if (!block)
            continue;
        block->isReachable = false;
        block->predecessors.clear();
    }
}

void Graph::resetReachability()
{
    clearReachability();
    determineReachability();
}

namespace {

class RefCountCalculator {
public:
    RefCountCalculator(Graph& graph)
        : m_graph(graph)
    {
    }
    
    void calculate()
    {
        // First reset the counts to 0 for all nodes.
        for (BlockIndex blockIndex = 0; blockIndex < m_graph.numBlocks(); ++blockIndex) {
            BasicBlock* block = m_graph.block(blockIndex);
            if (!block)
                continue;
            for (unsigned indexInBlock = block->size(); indexInBlock--;)
                block->at(indexInBlock)->setRefCount(0);
            for (unsigned phiIndex = block->phis.size(); phiIndex--;)
                block->phis[phiIndex]->setRefCount(0);
        }
        for (auto& tupleData : m_graph.m_tupleData)
            tupleData.refCount = 0;

        // Now find the roots:
        // - Nodes that are must-generate.
        // - Nodes that are reachable from type checks.
        // Set their ref counts to 1 and put them on the worklist.
        for (BlockIndex blockIndex = 0; blockIndex < m_graph.numBlocks(); ++blockIndex) {
            BasicBlock* block = m_graph.block(blockIndex);
            if (!block)
                continue;
            for (unsigned indexInBlock = block->size(); indexInBlock--;) {
                Node* node = block->at(indexInBlock);
                DFG_NODE_DO_TO_CHILDREN(m_graph, node, findTypeCheckRoot);
                if (!(node->flags() & NodeMustGenerate))
                    continue;
                if (!node->postfixRef())
                    m_worklist.append(node);
            }
        }
        
        while (!m_worklist.isEmpty()) {
            while (!m_worklist.isEmpty()) {
                Node* node = m_worklist.last();
                m_worklist.removeLast();
                ASSERT(node->shouldGenerate()); // It should not be on the worklist unless it's ref'ed.
                DFG_NODE_DO_TO_CHILDREN(m_graph, node, countEdge);
            }
            
            if (m_graph.m_form == SSA) {
                // Find Phi->Upsilon edges, which are represented as meta-data in the
                // Upsilon.
                for (BlockIndex blockIndex = m_graph.numBlocks(); blockIndex--;) {
                    BasicBlock* block = m_graph.block(blockIndex);
                    if (!block)
                        continue;
                    for (unsigned nodeIndex = block->size(); nodeIndex--;) {
                        Node* node = block->at(nodeIndex);
                        if (node->op() != Upsilon)
                            continue;
                        if (node->shouldGenerate())
                            continue;
                        if (node->phi()->shouldGenerate())
                            countNode(node);
                    }
                }
            }
        }
    }
    
private:
    void findTypeCheckRoot(Node*, Edge edge)
    {
        // We may have an "unproved" untyped use for code that is unreachable. The CFA
        // will just not have gotten around to it.
        if (edge.isProved() || edge.willNotHaveCheck())
            return;
        countNode(edge.node());
    }
    
    void countNode(Node* node)
    {
        if (node->postfixRef())
            return;
        m_worklist.append(node);
    }
    
    void countEdge(Node* node, Edge edge)
    {
        // Don't count edges that are already counted for their type checks.
        if (!(edge.isProved() || edge.willNotHaveCheck()))
            return;
        // Tuples are special and have a reference count for each result.
        if (node->op() == ExtractFromTuple)
            m_graph.m_tupleData.at(node->tupleIndex()).refCount++;
        countNode(edge.node());
    }
    
    Graph& m_graph;
    Vector<Node*, 128> m_worklist;
};

} // anonymous namespace

void Graph::computeRefCounts()
{
    RefCountCalculator calculator(*this);
    calculator.calculate();
}

void Graph::killBlockAndItsContents(BasicBlock* block)
{
    if (auto& ssaData = block->ssa)
        ssaData->invalidate();
    for (unsigned phiIndex = block->phis.size(); phiIndex--;)
        deleteNode(block->phis[phiIndex]);
    for (Node* node : *block)
        deleteNode(node);
    
    killBlock(block);
}

void Graph::killUnreachableBlocks()
{
    invalidateNodeLiveness();

    for (BlockIndex blockIndex = 0; blockIndex < numBlocks(); ++blockIndex) {
        BasicBlock* block = this->block(blockIndex);
        if (!block)
            continue;
        if (block->isReachable)
            continue;

        dataLogIf(Options::verboseDFGBytecodeParsing(), "Basic block #", blockIndex, " was killed because it was unreachable\n");
        killBlockAndItsContents(block);
    }
}

void Graph::invalidateCFG()
{
    m_cpsDominators = nullptr;
    m_ssaDominators = nullptr;
    m_cpsNaturalLoops = nullptr;
    m_ssaNaturalLoops = nullptr;
    m_controlEquivalenceAnalysis = nullptr;
    m_backwardsDominators = nullptr;
    m_backwardsCFG = nullptr;
    m_cpsCFG = nullptr;
}

void Graph::invalidateNodeLiveness()
{
    if (m_form != SSA)
        return;

    for (BasicBlock* block : blocksInNaturalOrder())
        block->ssa->invalidate();
}

void Graph::substituteGetLocal(BasicBlock& block, unsigned startIndexInBlock, VariableAccessData* variableAccessData, Node* newGetLocal)
{
    for (unsigned indexInBlock = startIndexInBlock; indexInBlock < block.size(); ++indexInBlock) {
        Node* node = block[indexInBlock];
        bool shouldContinue = true;
        switch (node->op()) {
        case SetLocal: {
            if (node->operand() == variableAccessData->operand())
                shouldContinue = false;
            break;
        }
                
        case GetLocal: {
            if (node->variableAccessData() != variableAccessData)
                continue;
            substitute(block, indexInBlock, node, newGetLocal);
            Node* oldTailNode = block.variablesAtTail.operand(variableAccessData->operand());
            if (oldTailNode == node)
                block.variablesAtTail.operand(variableAccessData->operand()) = newGetLocal;
            shouldContinue = false;
            break;
        }
                
        default:
            break;
        }
        if (!shouldContinue)
            break;
    }
}

BlockList Graph::blocksInPreOrder()
{
    BlockList result(ReserveCapacityTag { }, m_blocks.size());
    CFG cfg(*this);
    appendNodesInOrder(cfg, m_roots, GraphOrder::PreOrder, result);

    if (validationEnabled()) {
        // When iterating over pre order, we should see dominators
        // before things they dominate.
        auto validateResults = [&] (auto& dominators) {
            for (unsigned i = 0; i < result.size(); ++i) {
                BasicBlock* a = result[i];
                if (!a)
                    continue;
                for (unsigned j = 0; j < result.size(); ++j) {
                    BasicBlock* b = result[j];
                    if (!b || a == b)
                        continue;
                    if (dominators.dominates(a, b))
                        RELEASE_ASSERT(i < j);
                }
            }
        };

        if (m_form == SSA || m_isInSSAConversion)
            validateResults(ensureSSADominators());
        else
            validateResults(ensureCPSDominators());
    }
    return result;
}

BlockList Graph::blocksInPostOrder()
{
    BlockList result(ReserveCapacityTag { }, m_blocks.size());
    CFG cfg(*this);
    appendNodesInOrder(cfg, m_roots, GraphOrder::PostOrder, result);

    if (validationEnabled()) {
        auto validateResults = [&] (auto& dominators) {
            // When iterating over reverse post order, we should see dominators
            // before things they dominate.
            for (unsigned i = 0; i < result.size(); ++i) {
                BasicBlock* a = result[i];
                if (!a)
                    continue;
                for (unsigned j = 0; j < result.size(); ++j) {
                    BasicBlock* b = result[j];
                    if (!b || a == b)
                        continue;
                    if (dominators.dominates(a, b))
                        RELEASE_ASSERT(i > j);
                }
            }
        };

        if (m_form == SSA || m_isInSSAConversion)
            validateResults(ensureSSADominators());
        else
            validateResults(ensureCPSDominators());
    }

    return result;
}

void Graph::clearReplacements()
{
    for (BlockIndex blockIndex = numBlocks(); blockIndex--;) {
        BasicBlock* block = m_blocks[blockIndex].get();
        if (!block)
            continue;
        for (unsigned phiIndex = block->phis.size(); phiIndex--;)
            block->phis[phiIndex]->setReplacement(nullptr);
        for (unsigned nodeIndex = block->size(); nodeIndex--;)
            block->at(nodeIndex)->setReplacement(nullptr);
    }
}

void Graph::clearEpochs()
{
    for (BlockIndex blockIndex = numBlocks(); blockIndex--;) {
        BasicBlock* block = m_blocks[blockIndex].get();
        if (!block)
            continue;
        for (unsigned phiIndex = block->phis.size(); phiIndex--;)
            block->phis[phiIndex]->setEpoch(Epoch());
        for (unsigned nodeIndex = block->size(); nodeIndex--;)
            block->at(nodeIndex)->setEpoch(Epoch());
    }
}

void Graph::initializeNodeOwners()
{
    for (BlockIndex blockIndex = numBlocks(); blockIndex--;) {
        BasicBlock* block = m_blocks[blockIndex].get();
        if (!block)
            continue;
        for (unsigned phiIndex = block->phis.size(); phiIndex--;)
            block->phis[phiIndex]->owner = block;
        for (unsigned nodeIndex = block->size(); nodeIndex--;)
            block->at(nodeIndex)->owner = block;
    }
}

void Graph::clearFlagsOnAllNodes(NodeFlags flags)
{
    for (BlockIndex blockIndex = numBlocks(); blockIndex--;) {
        BasicBlock* block = m_blocks[blockIndex].get();
        if (!block)
            continue;
        for (unsigned phiIndex = block->phis.size(); phiIndex--;)
            block->phis[phiIndex]->clearFlags(flags);
        for (unsigned nodeIndex = block->size(); nodeIndex--;)
            block->at(nodeIndex)->clearFlags(flags);
    }
}

bool Graph::watchCondition(const ObjectPropertyCondition& key)
{
    if (m_plan.isUnlinked())
        return false;

    if (!key.isWatchable(PropertyCondition::MakeNoChanges))
        return false;

    DesiredWeakReferences& weakReferences = m_plan.weakReferences();
    weakReferences.addLazily(key.object());
    if (key.hasPrototype())
        weakReferences.addLazily(key.prototype());
    if (key.hasRequiredValue())
        weakReferences.addLazily(key.requiredValue());

    m_plan.watchpoints().addLazily(key);

    if (key.kind() == PropertyCondition::Presence)
        m_safeToLoad.add(std::make_pair(key.object(), key.offset()));
    
    return true;
}

bool Graph::watchConditions(const ObjectPropertyConditionSet& keys)
{
    if (m_plan.isUnlinked())
        return false;

    if (!keys.isValid())
        return false;

    for (const ObjectPropertyCondition& key : keys) {
        if (!watchCondition(key))
            return false;
    }
    return true;
}

bool Graph::isSafeToLoad(JSObject* base, PropertyOffset offset)
{
    return m_safeToLoad.contains(std::make_pair(base, offset));
}

GetByOffsetMethod Graph::promoteToConstant(GetByOffsetMethod method)
{
    if (method.kind() == GetByOffsetMethod::LoadFromPrototype
        && tryWatch(method.prototype()->structure())) {
        if (JSValue constant = tryGetConstantProperty(method.prototype()->value(), method.prototype()->structure(), method.offset()))
            return GetByOffsetMethod::constant(freeze(constant));
    }

    return method;
}

bool Graph::watchGlobalProperty(JSGlobalObject* globalObject, unsigned identifierNumber)
{
    if (m_plan.isUnlinked())
        return false;

    UniquedStringImpl* uid = identifiers()[identifierNumber];
    // If we already have a WatchpointSet, and it is already invalidated, it means that this scope operation must be changed from GlobalProperty to GlobalLexicalVar,
    // but we still have stale metadata here since we have not yet executed this bytecode operation since the invalidation. Just emitting ForceOSRExit to update the
    // metadata when it reaches to this code.
    if (auto* watchpoint = globalObject->getReferencedPropertyWatchpointSet(uid)) {
        if (!watchpoint->isStillValid())
            return false;
    }
    watchpoints().addLazily(DesiredGlobalProperty(globalObject, identifierNumber));
    return true;
}

FullBytecodeLiveness& Graph::livenessFor(CodeBlock* codeBlock)
{
    HashMap<CodeBlock*, std::unique_ptr<FullBytecodeLiveness>>::iterator iter = m_bytecodeLiveness.find(codeBlock);
    if (iter != m_bytecodeLiveness.end())
        return *iter->value;
    
    std::unique_ptr<FullBytecodeLiveness> liveness = codeBlock->livenessAnalysis().computeFullLiveness(codeBlock);
    FullBytecodeLiveness& result = *liveness;
    m_bytecodeLiveness.add(codeBlock, WTF::move(liveness));
    return result;
}

FullBytecodeLiveness& Graph::livenessFor(InlineCallFrame* inlineCallFrame)
{
    return livenessFor(baselineCodeBlockFor(inlineCallFrame));
}

bool Graph::isLiveInBytecode(Operand operand, CodeOrigin codeOrigin)
{
    static constexpr bool verbose = false;
    
    dataLogLnIf(verbose, "Checking of operand is live: ", operand);
    bool isCallerOrigin = false;

    CodeOrigin* codeOriginPtr = &codeOrigin;
    auto* inlineCallFrame = codeOriginPtr->inlineCallFrame();
    // We need to handle tail callers because we may decide to exit to the
    // the return bytecode following the tail call.
    for (; codeOriginPtr; codeOriginPtr = inlineCallFrame ? &inlineCallFrame->directCaller : nullptr) {
        inlineCallFrame = codeOriginPtr->inlineCallFrame();
        if (operand.isTmp()) {
            unsigned tmpOffset = inlineCallFrame ? inlineCallFrame->tmpOffset : 0;
            unsigned operandIndex = static_cast<unsigned>(operand.value());

            ASSERT(operand.value() >= 0);
            // This tmp should have belonged to someone we inlined.
            if (operandIndex > tmpOffset + maxNumCheckpointTmps)
                return false;

            CodeBlock* codeBlock = baselineCodeBlockFor(inlineCallFrame);
            if (!codeBlock->numTmps() || operandIndex < tmpOffset)
                continue;

            auto bitMap = tmpLivenessForCheckpoint(*codeBlock, codeOriginPtr->bytecodeIndex());
            return bitMap.get(operandIndex - tmpOffset);
        }

        VirtualRegister reg = operand.virtualRegister() - codeOriginPtr->stackOffset();
        
        dataLogLnIf(verbose, "reg = ", reg);

        if (operand.virtualRegister().offset() < codeOriginPtr->stackOffset() + CallFrame::headerSizeInRegisters) {
            if (reg.isArgument()) {
                RELEASE_ASSERT(reg.offset() < CallFrame::headerSizeInRegisters);


                if (inlineCallFrame->isClosureCall
                    && reg == CallFrameSlot::callee) {
                    dataLogLnIf(verbose, "Looks like a callee.");
                    return true;
                }
                
                if (inlineCallFrame->isVarargs()
                    && reg == CallFrameSlot::argumentCountIncludingThis) {
                    dataLogLnIf(verbose, "Looks like the argument count.");
                    return true;
                }
                
                return false;
            }

            dataLogLnIf(verbose, "Asking the bytecode liveness.");
            CodeBlock* codeBlock = baselineCodeBlockFor(inlineCallFrame);
            FullBytecodeLiveness& fullLiveness = livenessFor(codeBlock);
            BytecodeIndex bytecodeIndex = codeOriginPtr->bytecodeIndex();
            return fullLiveness.virtualRegisterIsLive(reg, bytecodeIndex, appropriateLivenessCalculationPoint(*codeOriginPtr, isCallerOrigin));
        }

        // Arguments are always live. This would be redundant if it wasn't for our
        // op_call_varargs inlining.
        if (inlineCallFrame && reg.isArgument()
            && static_cast<size_t>(reg.toArgument()) < inlineCallFrame->m_argumentsWithFixup.size()) {
            dataLogLnIf(verbose, "Argument is live.");
            return true;
        }

        isCallerOrigin = true;
    }

    if (operand.isTmp())
        return false;

    dataLogLnIf(verbose, "Ran out of stack, returning true.");
    return true;    
}

BitVector Graph::localsAndTmpsLiveInBytecode(CodeOrigin codeOrigin)
{
    BitVector result;
    unsigned numLocals = block(0)->variablesAtHead.numberOfLocals();
    result.ensureSize(numLocals + block(0)->variablesAtHead.numberOfTmps());
    forAllLocalsAndTmpsLiveInBytecode(
        codeOrigin,
        [&] (Operand operand) {
            unsigned offset = operand.isTmp() ? numLocals + operand.value() : operand.toLocal();
            result.quickSet(offset);
        });
    return result;
}

unsigned Graph::parameterSlotsForArgCount(unsigned argCount)
{
    size_t frameSize = CallFrame::headerSizeInRegisters + argCount;
    size_t alignedFrameSize = WTF::roundUpToMultipleOf(stackAlignmentRegisters(), frameSize);
    return alignedFrameSize - CallerFrameAndPC::sizeInRegisters;
}

unsigned Graph::frameRegisterCount()
{
    unsigned result = m_nextMachineLocal + std::max(m_parameterSlots, static_cast<unsigned>(maxFrameExtentForSlowPathCallInRegisters));
    return roundLocalRegisterCountForFramePointerOffset(result);
}

unsigned Graph::stackPointerOffset()
{
    return virtualRegisterForLocal(frameRegisterCount() - 1).offset();
}

unsigned Graph::requiredRegisterCountForExit()
{
    unsigned count = JIT::frameRegisterCountFor(m_profiledBlock);
    RefPtr inlineCallFrames = m_plan.inlineCallFrames();
    for (InlineCallFrameSet::iterator iter = inlineCallFrames->begin(); !!iter; ++iter) {
        InlineCallFrame* inlineCallFrame = *iter;
        CodeBlock* codeBlock = baselineCodeBlockForInlineCallFrame(inlineCallFrame);
        unsigned requiredCount = VirtualRegister(inlineCallFrame->stackOffset).toLocal() + 1 + JIT::frameRegisterCountFor(codeBlock);
        count = std::max(count, requiredCount);
    }
    return count;
}

unsigned Graph::requiredRegisterCountForExecutionAndExit()
{
    // FIXME: We should make sure that frameRegisterCount() and requiredRegisterCountForExit()
    // never overflows. https://bugs.webkit.org/show_bug.cgi?id=173852
    return std::max(frameRegisterCount(), requiredRegisterCountForExit());
}

JSValue Graph::tryGetConstantProperty(
    JSValue base, const RegisteredStructureSet& structureSet, PropertyOffset offset)
{
    if (m_plan.isUnlinked())
        return JSValue();

    if (!base || !base.isObject())
        return JSValue();
    
    JSObject* object = asObject(base);
    
    for (unsigned i = structureSet.size(); i--;) {
        RegisteredStructure structure = structureSet[i];

        WatchpointSet* set = structure->propertyReplacementWatchpointSet(offset);
        if (!set || !set->isStillValid())
            return JSValue();
        
        ASSERT(structure->isValidOffset(offset));
        ASSERT(!structure->isUncacheableDictionary());
        
        watchpoints().addLazily(*set);
    }
    
    // What follows may require some extra thought. We need this load to load a valid JSValue. If
    // our profiling makes sense and we're still on track to generate code that won't be
    // invalidated, then we have nothing to worry about. We do, however, have to worry about
    // loading - and then using - an invalid JSValue in the case that unbeknownst to us our code
    // is doomed.
    //
    // The butterfly is always set before the structure, and those stores are fenced while a plan
    // may read the heap. We only shrink the propertyStorage while holding the Structure's lock.
    // https://bugs.webkit.org/show_bug.cgi?id=134641
    //
    // What is left is to defend against the structure right now being incompatible with the
    // getDirect we're trying to do. The easiest way to do that is to determine if the structure
    // belongs to the proven set.

    JSValue result;
    Structure* objectStructure;
    auto set = structureSet.toStructureSet();
    {
        Locker cellLock { object->cellLock() };
        objectStructure = object->structure();
        if (!set.contains(objectStructure))
            return JSValue();
        result = object->getDirectConcurrently(cellLock, objectStructure, offset);
    }

    if (!result)
        return JSValue();

    // If all structures are watched, we don't need to consider whether object transitions and changes the value.
    // If the object gets transition while compiling, then it invalidates the code.
    bool allAreWatchable = true;
    for (unsigned i = structureSet.size(); i--;) {
        RegisteredStructure structure = structureSet[i];
        if (!structure->dfgMayWatch()) {
            allAreWatchable = false;
            break;
        }
    }
    if (allAreWatchable) {
        for (unsigned i = structureSet.size(); i--;)
            watch(structureSet[i].get());
    }

    // However, if structures transitions are not watched, then object can get to the one of the structures transitively while it is changing the value.
    // But we can still optimize it if StructureSet is only one: in that case, there is no way to fulfill Structure requirement while changing the property
    // and avoiding the replacement watchpoint firing.
    if (!allAreWatchable && structureSet.size() != 1)
        return JSValue();

    // Checked again on the main thread when the plan is finalized.
    freeze(object);
    watchpoints().addLoadedProperty(object, objectStructure, offset, result);
    return result;
}

JSValue Graph::tryGetConstantProperty(JSValue base, Structure* structure, PropertyOffset offset)
{
    return tryGetConstantProperty(base, RegisteredStructureSet(registerStructure(structure)), offset);
}

JSValue Graph::tryGetConstantProperty(
    JSValue base, const StructureAbstractValue& structure, PropertyOffset offset)
{
    if (structure.isInfinite()) {
        // FIXME: If we just converted the offset to a uid, we could do ObjectPropertyCondition
        // watching to constant-fold the property.
        // https://bugs.webkit.org/show_bug.cgi?id=147271
        return JSValue();
    }
    
    return tryGetConstantProperty(base, structure.set(), offset);
}

JSValue Graph::tryGetConstantProperty(const AbstractValue& base, PropertyOffset offset)
{
    return tryGetConstantProperty(base.m_value, base.m_structure, offset);
}

AbstractValue Graph::inferredValueForProperty(
    const AbstractValue& base, PropertyOffset offset,
    StructureClobberState clobberState)
{
    if (JSValue value = tryGetConstantProperty(base, offset)) {
        AbstractValue result;
        result.set(*this, *freeze(value), clobberState);
        return result;
    }

    return AbstractValue::heapTop();
}

AbstractValue Graph::inferredValueForProperty(const AbstractValue& base, const RegisteredStructureSet& structureSet, PropertyOffset offset, StructureClobberState clobberState)
{
    if (JSValue value = tryGetConstantProperty(base.m_value, structureSet, offset)) {
        AbstractValue result;
        result.set(*this, *freeze(value), clobberState);
        return result;
    }

    return AbstractValue::heapTop();
}

JSValue Graph::tryGetConstantClosureVar(JSValue base, ScopeOffset offset)
{
    // This has an awesome concurrency story. See comment for GetGlobalVar in ByteCodeParser.

    if (m_plan.isUnlinked())
        return JSValue();
    
    if (!base)
        return JSValue();
    
    JSLexicalEnvironment* activation = dynamicDowncast<JSLexicalEnvironment>(base);
    if (!activation)
        return JSValue();
    
    SymbolTable* symbolTable = activation->symbolTable();

    // A module environment's import slot is written once (empty until then), so a
    // filled slot is a constant without a watchpoint.
    if (auto* moduleEnvironment = dynamicDowncast<JSModuleEnvironment>(activation)) {
        unsigned firstImportSlot = JSModuleEnvironment::importSlotScopeOffset(symbolTable, 0).offset();
        if (offset.offset() >= firstImportSlot && offset.offset() - firstImportSlot < moduleEnvironment->importSlotCount())
            return moduleEnvironment->importSlot(offset.offset() - firstImportSlot).get();
    }

    JSValue value;
    InlineWatchpointSet* set;
    {
        ConcurrentJSLocker locker(symbolTable->m_lock);
        
        SymbolTableEntry* entry = symbolTable->entryFor(locker, offset);
        if (!entry)
            return JSValue();
        
        set = entry->watchpointSet();
        if (!set)
            return JSValue();
        
        if (set->state() != IsWatched)
            return JSValue();
        
        WTF::loadLoadFence();
        ASSERT(entry->scopeOffset() == offset);
        value = activation->variableAt(offset).get();
        if (!value)
            return JSValue();
    }
    
    watchpoints().addLazily(*set);
    
    return value;
}

JSValue Graph::tryGetConstantClosureVar(const AbstractValue& value, ScopeOffset offset)
{
    return tryGetConstantClosureVar(value.m_value, offset);
}

JSValue Graph::tryGetConstantClosureVar(Node* node, ScopeOffset offset)
{
    if (!node->hasConstant())
        return JSValue();
    return tryGetConstantClosureVar(node->asJSValue(), offset);
}

JSArrayBufferView* Graph::tryGetFoldableView(JSValue value)
{
    if (m_plan.isUnlinked())
        return nullptr;
    if (!value)
        return nullptr;
    JSArrayBufferView* view = dynamicDowncast<JSArrayBufferView>(value);
    if (!view)
        return nullptr;
    // No caller folds these.
    if (view->isResizableOrGrowableShared())
        return nullptr;
    if (!view->length())
        return nullptr;
    WTF::loadLoadFence();
    freeze(view);
    watchpoints().addLazily(view);
    return view;
}

JSArrayBufferView* Graph::tryGetFoldableView(JSValue value, ArrayMode arrayMode)
{
    if (arrayMode.type() != Array::AnyTypedArray && arrayMode.typedArrayType() == NotTypedArray)
        return nullptr;
    return tryGetFoldableView(value);
}

JSValue Graph::tryGetConstantGetter(Node* getterSetter)
{
    auto* cell = getterSetter->dynamicCastConstant<GetterSetter*>();
    if (!cell)
        return JSValue();
    return cell->getterConcurrently();
}

JSValue Graph::tryGetConstantSetter(Node* getterSetter)
{
    auto* cell = getterSetter->dynamicCastConstant<GetterSetter*>();
    if (!cell)
        return JSValue();
    return cell->setterConcurrently();
}

ObjectPropertyConditionSet Graph::tryEnsureAbsence(JSGlobalObject* globalObject, const StructureSet& structureSet, CacheableIdentifier identifier)
{
    if (structureSet.isEmpty())
        return ObjectPropertyConditionSet::invalid();

    Structure* headStructure = structureSet.onlyStructure();
    if (!headStructure)
        return ObjectPropertyConditionSet::invalid();

    auto isAbsenceCacheable = [&](Structure* structure) {
        // Absences cannot be cached on any dictionaries, including CachedDictionaryKind, because
        // new properties can be added without structure transitions.
        if (structure->isDictionary())
            return false;
        if (structure->typeInfo().overridesGetOwnPropertySlot())
            return false;
        if (!structure->propertyAccessesAreCacheable())
            return false;
        if (!structure->propertyAccessesAreCacheableForAbsence())
            return false;
        if (structure->isDictionary())
            return false;
        unsigned attributes;
        if (isValidOffset(structure->getConcurrently(identifier.uid(), attributes)))
            return false;
        // getConcurrently sees only the property table, so a structure with
        // a non-reified static property table can still own the property.
        if (structure->hasNonReifiedStaticProperty(identifier.uid()))
            return false;
        if (structure->hasPolyProto())
            return false;
        return true;
    };

    // generateConditionsForPropertyMissConcurrently only walks the prototype chain, so validate
    // headStructure first.
    if (!isAbsenceCacheable(headStructure))
        return ObjectPropertyConditionSet::invalid();

    auto result = generateConditionsForPropertyMissConcurrently(globalObject->vm(), globalObject, headStructure, identifier.uid());
    if (!result.isValid())
        return result;

    for (auto& condition : result) {
        auto* object = condition.object();
        if (!object)
            return ObjectPropertyConditionSet::invalid();

        if (!isAbsenceCacheable(object->structure()))
            return ObjectPropertyConditionSet::invalid();
    }
    return result;
}

static RegExp* constantRegExpFor(Graph& graph, Node* node, JSGlobalObject*& globalObject)
{
    if (RegExpObject* regExpObject = node->dynamicCastConstant<RegExpObject*>()) {
        globalObject = regExpObject->realm();
        return regExpObject->regExp();
    }
    if (node->op() == NewRegExp) {
        globalObject = graph.globalObjectFor(node->origin.semantic);
        return node->castOperand<RegExp*>();
    }
    return nullptr;
}

const WTF::BitSet<256>* Graph::tryGetConstantRegExpFirstCharacterBitmap(Node* node, FirstCharacterFilterPosition position)
{
    JSGlobalObject* globalObject = nullptr;
    RegExp* regExp = constantRegExpFor(*this, node, globalObject);
    if (!regExp)
        return nullptr;

    // The filter reads one fixed position, so the flags must guarantee a match can only begin there.
    switch (position) {
    case FirstCharacterFilterPosition::AtStart:
        if (regExp->globalOrSticky())
            return nullptr;
        break;
    case FirstCharacterFilterPosition::AtLastIndex:
        if (!regExp->sticky())
            return nullptr;
        break;
    }

    if (globalObject->isRegExpRecompiled())
        return nullptr;

    const WTF::BitSet<256>* bitmap = regExpFirstCharacterBitmap(regExp, position);
    if (!bitmap)
        return nullptr;

    // Only now that a filter will really be emitted is it worth constraining this compilation to the
    // realm's RegExp-recompiled watchpoint. Registering it earlier would let any .compile() in the
    // realm jettison code that baked no bitmap at all.
    watchpoints().addLazily(globalObject->regExpRecompiledWatchpointSet());
    return bitmap;
}

// nullopt: not a constant or not compiled yet, read RegExp::m_minimumSize at runtime. 0: constant, but no input length can be rejected.
std::optional<unsigned> Graph::tryGetConstantRegExpTestMinimumSize(Node* node)
{
    JSGlobalObject* globalObject = nullptr;
    RegExp* regExp = constantRegExpFor(*this, node, globalObject);
    if (!regExp || globalObject->isRegExpRecompiled())
        return std::nullopt;

    unsigned minimumSize = 0;
    {
        Locker locker { regExp->cellLock() };
        if (!regExp->hasCode())
            return std::nullopt;
        minimumSize = regExp->minimumSize();
    }

    if (regExp->globalOrSticky() || !minimumSize)
        return 0;

    watchpoints().addLazily(globalObject->regExpRecompiledWatchpointSet());
    return minimumSize;
}

RegExpTestFilter Graph::regExpTestFilter(Node* regExpObject)
{
    for (auto position : { FirstCharacterFilterPosition::AtStart, FirstCharacterFilterPosition::AtLastIndex }) {
        if (auto* bitmap = tryGetConstantRegExpFirstCharacterBitmap(regExpObject, position))
            return { bitmap, position, std::nullopt };
    }
    return { nullptr, FirstCharacterFilterPosition::AtStart, tryGetConstantRegExpTestMinimumSize(regExpObject) };
}

const WTF::BitSet<256>* Graph::regExpFirstCharacterBitmap(RegExp* regExp, FirstCharacterFilterPosition position)
{
    const WTF::BitSet<256>* bitmap = regExp->firstCharacterBitmap(position);
    if (!bitmap)
        return nullptr;

    m_plan.weakReferences().addLazily(regExp);
    return bitmap;
}

void Graph::registerFrozenValues()
{
    ConcurrentJSLocker locker(m_codeBlock->m_lock);
    m_codeBlock->constants().shrink(0);
    for (FrozenValue& value : m_frozenValues) {
        if (!value.pointsToHeap())
            continue;
        
        ASSERT(value.structure());
        ASSERT(m_plan.weakReferences().contains(value.structure()));

        switch (value.strength()) {
        case WeakValue: {
            m_plan.weakReferences().addLazily(value.value().asCell());
            break;
        }
        case StrongValue: {
            unsigned constantIndex = m_codeBlock->addConstantLazily(locker);
            // We already have a barrier on the code block.
            m_codeBlock->constants()[constantIndex].setWithoutWriteBarrier(value.value());
            break;
        } }
    }
    m_codeBlock->constants().shrinkToFit();
}

template<typename Visitor>
ALWAYS_INLINE void Graph::visitChildrenImpl(Visitor& visitor)
{
    for (FrozenValue& value : m_frozenValues) {
        visitor.appendUnbarriered(value.value());
        visitor.appendUnbarriered(value.structure());
    }
}

void Graph::visitChildren(AbstractSlotVisitor& visitor) { visitChildrenImpl(visitor); }
void Graph::visitChildren(SlotVisitor& visitor) { visitChildrenImpl(visitor); }

FrozenValue* Graph::freeze(JSValue value)
{
    RELEASE_ASSERT(!m_plan.isInSafepoint());
    if (!value) [[unlikely]]
        return FrozenValue::emptySingleton();

    // There are weird relationships in how optimized CodeBlocks
    // point to other CodeBlocks. We don't want to have them be
    // part of the weak pointer set. For example, an optimized CodeBlock
    // having a weak pointer to itself will cause it to get collected.
    RELEASE_ASSERT(!is<CodeBlock>(value));
    
    auto result = m_frozenValueMap.add(JSValue::encode(value), nullptr);
    if (!result.isNewEntry) [[likely]]
        return result.iterator->value;

    if (value.isUInt32())
        m_uint32ValuesInUse.append(value.asUInt32());
    
    FrozenValue frozenValue = FrozenValue::freeze(value);
    if (Structure* structure = frozenValue.structure())
        registerStructure(structure);
    
    return result.iterator->value = &m_frozenValues.alloc(frozenValue);
}

FrozenValue* Graph::freezeStrong(JSValue value)
{
    FrozenValue* result = freeze(value);
    result->strengthenTo(StrongValue);
    return result;
}

void Graph::convertToConstant(Node* node, FrozenValue* value)
{
    if (value->structure())
        assertIsRegistered(value->structure());
    node->convertToConstant(value);
}

void Graph::convertToConstant(Node* node, JSValue value)
{
    convertToConstant(node, freeze(value));
}

void Graph::convertToStrongConstant(Node* node, JSValue value)
{
    convertToConstant(node, freezeStrong(value));
}

FrozenValue* Graph::bottomValueMatchingSpeculation(SpeculatedType prediction)
{
    // It probably doesn't matter what we return here.
    if (prediction == SpecNone)
        return freeze(JSValue());

    if (speculationContains(prediction, SpecOther))
        return freeze(jsNull());

    if (speculationContains(prediction, SpecBoolean))
        return freeze(jsBoolean(true));

    if (speculationContains(prediction, SpecFullNumber))
        return freeze(jsNumber(0));

    if (speculationContains(prediction, SpecBigInt))
        return freeze(m_vm.heapBigIntConstantOne.get());

    if (speculationContains(prediction, SpecString | SpecSymbol))
        return freeze(m_vm.smallStrings.emptyString());

    if (speculationContains(prediction, SpecCellOther | SpecObject))
        return freeze(jsNull());

    ASSERT(speculationContains(prediction, SpecEmpty));
    return freeze(JSValue());
}

RegisteredStructure Graph::registerStructure(Structure* structure)
{
    if (!isWatched(structure)) {
        m_plan.weakReferences().addLazily(structure);
        m_plan.watchpoints().addRegisteredNotWatched(structure);
    }
    return RegisteredStructure::createPrivate(structure);
}

bool Graph::tryWatch(Structure* structure)
{
    if (!structure->dfgMayWatch())
        return false;
    watch(structure);
    return true;
}

void Graph::watch(Structure* structure)
{
    if (Options::verboseDFGFailure() && !structure->dfgMayWatch()) [[unlikely]] {
        dataLogLn("DFG: Graph::watch on a non-watchable structure ", RawPointer(structure),
            "; could be caused by race in which mutator fired watchpoint after deciding to watch"
            " or might indicate that we're incorrectly deciding to watch.");
    }
    m_plan.weakReferences().addLazily(structure);
    m_plan.watchpoints().takeRegisteredNotWatched(structure);
    m_plan.watchpoints().addLazily(structure->transitionWatchpointSet());
}

bool Graph::isWatched(Structure* structure)
{
    return m_plan.watchpoints().isWatched(structure->transitionWatchpointSet());
}

void Graph::assertIsRegistered(Structure* structure)
{
    // It's convenient to be able to call this with a maybe-null structure.
    if (!structure)
        return;

    DFG_ASSERT(*this, nullptr, m_plan.weakReferences().contains(structure));

    if (!structure->dfgMayWatch())
        return;
    if (isWatched(structure))
        return;
    if (m_plan.watchpoints().isRegisteredNotWatched(structure))
        return;

    DFG_CRASH(*this, nullptr, toUTF8CString("Structure ", pointerDump(structure), " is watchable but isn't being watched."));
}

static void logDFGAssertionFailure(
    Graph& graph, const UTF8CString& whileText, const char* file, int line, const char* function,
    UTF8CStringView assertion)
{
    startCrashing();
    graph.dumpAndReleaseIonGraph();
    WTF::dataFile().atomically([&](auto&) {
        dataLogLn("DFG ASSERTION FAILED: ", assertion);
        dataLogLn(file, "(", line, ") : ", function);
        dataLogLn();
        dataLog(whileText);
        dataLogLn("Graph at time of failure:");
        dataLog(graph);
        dataLogLn();
        dataLogLn("DFG ASSERTION FAILED: ", assertion);
        dataLogLn(file, "(", line, ") : ", function);
    });
}

void Graph::logAssertionFailure(
    std::nullptr_t, const char* file, int line, const char* function, UTF8CStringView assertion)
{
    logDFGAssertionFailure(*this, ""_s, file, line, function, assertion);
}

void Graph::logAssertionFailure(
    Node* node, const char* file, int line, const char* function, UTF8CStringView assertion)
{
    logDFGAssertionFailure(*this, toUTF8CString("While handling node ", node, "\n\n"), file, line, function, assertion);
}

void Graph::logAssertionFailure(
    BasicBlock* block, const char* file, int line, const char* function, UTF8CStringView assertion)
{
    logDFGAssertionFailure(*this, toUTF8CString("While handling block ", pointerDump(block), "\n\n"), file, line, function, assertion);
}

CPSCFG& Graph::ensureCPSCFG()
{
    RELEASE_ASSERT(m_form != SSA && !m_isInSSAConversion);
    if (!m_cpsCFG)
        m_cpsCFG = makeUnique<CPSCFG>(*this);
    return *m_cpsCFG;
}

CPSDominators& Graph::ensureCPSDominators()
{
    RELEASE_ASSERT(m_form != SSA && !m_isInSSAConversion);
    if (!m_cpsDominators)
        m_cpsDominators = makeUniqueWithoutFastMallocCheck<CPSDominators>(*this);
    return *m_cpsDominators;
}

SSADominators& Graph::ensureSSADominators()
{
    RELEASE_ASSERT(m_form == SSA || m_isInSSAConversion);
    if (!m_ssaDominators)
        m_ssaDominators = makeUniqueWithoutFastMallocCheck<SSADominators>(*this);
    return *m_ssaDominators;
}

CPSNaturalLoops& Graph::ensureCPSNaturalLoops()
{
    RELEASE_ASSERT(m_form != SSA && !m_isInSSAConversion);
    ensureCPSDominators();
    if (!m_cpsNaturalLoops)
        m_cpsNaturalLoops = makeUniqueWithoutFastMallocCheck<CPSNaturalLoops>(*this);
    return *m_cpsNaturalLoops;
}

SSANaturalLoops& Graph::ensureSSANaturalLoops()
{
    RELEASE_ASSERT(m_form == SSA);
    ensureSSADominators();
    if (!m_ssaNaturalLoops)
        m_ssaNaturalLoops = makeUniqueWithoutFastMallocCheck<SSANaturalLoops>(*this);
    return *m_ssaNaturalLoops;
}

BackwardsCFG& Graph::ensureBackwardsCFG()
{
    // We could easily relax this in the future to work over CPS, but today, it's only used in SSA.
    RELEASE_ASSERT(m_form == SSA); 
    if (!m_backwardsCFG)
        m_backwardsCFG = makeUniqueWithoutFastMallocCheck<BackwardsCFG>(*this);
    return *m_backwardsCFG;
}

BackwardsDominators& Graph::ensureBackwardsDominators()
{
    RELEASE_ASSERT(m_form == SSA);
    if (!m_backwardsDominators)
        m_backwardsDominators = makeUniqueWithoutFastMallocCheck<BackwardsDominators>(*this);
    return *m_backwardsDominators;
}

ControlEquivalenceAnalysis& Graph::ensureControlEquivalenceAnalysis()
{
    RELEASE_ASSERT(m_form == SSA);
    if (!m_controlEquivalenceAnalysis)
        m_controlEquivalenceAnalysis = makeUniqueWithoutFastMallocCheck<ControlEquivalenceAnalysis>(*this);
    return *m_controlEquivalenceAnalysis;
}

MethodOfGettingAValueProfile Graph::methodOfGettingAValueProfileFor(Node* currentNode, Node* operandNode)
{
    // This represents IR like `CurrentNode(@operandNode)`. For example: `GetByVal(..., Int32:@GetLocal)`.

    for (Node* node = operandNode; node;) {
        if (node->accessesStack(*this)) {
            if (m_form != SSA && node->operand().isArgument()) {
                int argument = node->operand().toArgument();
                Node* argumentNode = m_rootToArguments.find(block(0))->value[argument];
                // FIXME: We should match SetArgumentDefinitely nodes at other entrypoints as well:
                // https://bugs.webkit.org/show_bug.cgi?id=175841
                if (argumentNode && node->variableAccessData() == argumentNode->variableAccessData())
                    return MethodOfGettingAValueProfile::argumentValueProfile(node->origin.semantic, node->operand());
            }
        }

        // currentNode is null when we're doing speculation checks for checkArgumentTypes().
        if (!currentNode || node->origin.semantic != currentNode->origin.semantic || !currentNode->hasResult()) {
            CodeBlock* profiledBlock = baselineCodeBlockFor(node->origin.semantic);

            if (node->accessesStack(*this)) {
                if (node->op() == GetLocal)
                    return MethodOfGettingAValueProfile::lazyOperandValueProfile(node->origin.semantic, node->operand());
            }

            if (node->hasHeapPrediction()) {
                auto instruction = profiledBlock->instructions().at(node->origin.semantic.bytecodeIndex());
                OpcodeID opcodeID = instruction->opcodeID();
                switch (opcodeID) {
                case op_tail_call:
                case op_tail_call_varargs: {
                    InlineCallFrame* inlineCallFrame = node->origin.semantic.inlineCallFrame();
                    if (!inlineCallFrame)
                        return { }; // TailCall in the outermost function.

                    InlineCallFrame::Kind callerCallKind;
                    CodeOrigin* codeOrigin = inlineCallFrame->getCallerSkippingTailCalls(&callerCallKind);
                    if (!codeOrigin)
                        return { };

                    switch (callerCallKind) {
                    case InlineCallFrame::SetterCall:
                    case InlineCallFrame::ProxyObjectStoreCall:
                    case InlineCallFrame::ProxyObjectInCall:
                    case InlineCallFrame::ArraySortComparatorCall:
                        return { };
                    default:
                        break;
                    }

                    CodeBlock* callerBlock = baselineCodeBlockFor(*codeOrigin);
                    if (!callerBlock->tryGetValueProfileForBytecodeIndex(codeOrigin->bytecodeIndex()))
                        return { };

                    return MethodOfGettingAValueProfile::bytecodeValueProfile(*codeOrigin);
                }
                case op_call_ignore_result:
                    return { };
                case op_restore_generator_locals:
                    return MethodOfGettingAValueProfile::generatorLocalValueProfiles(node->origin.semantic);
                default: {
                    if (!profiledBlock->tryGetValueProfileForBytecodeIndex(node->origin.semantic.bytecodeIndex()))
                        return { };

                    return MethodOfGettingAValueProfile::bytecodeValueProfile(node->origin.semantic);
                }
                }
            }

            if (profiledBlock->hasBaselineJITProfiling()) {
                if (profiledBlock->binaryArithProfileForBytecodeIndex(node->origin.semantic.bytecodeIndex()))
                    return MethodOfGettingAValueProfile::binaryArithProfile(node->origin.semantic);
                if (profiledBlock->unaryArithProfileForBytecodeIndex(node->origin.semantic.bytecodeIndex()))
                    return MethodOfGettingAValueProfile::unaryArithProfile(node->origin.semantic);
            }
        }

        switch (node->op()) {
        case BooleanToNumber:
        case Identity:
        case ValueRep:
        case DoubleRep:
        case Int52Rep:
        case PurifyNaN:
            node = node->child1().node();
            break;
        default:
            node = nullptr;
        }
    }
    
    return { };
}

bool Graph::getPrototypeProperty(JSObject* prototype, Structure* prototypeStructure, UniquedStringImpl* uid, JSValue& returnJSValue)
{
    if (m_plan.isUnlinked())
        return false;

    PropertyOffset offset = prototypeStructure->getConcurrently(uid);
    if (!isValidOffset(offset))
        return false;

    JSValue value = tryGetConstantProperty(prototype, prototypeStructure, offset);
    if (!value)
        return false;

    // We only care about functions and getters at this point. If you want to access other properties
    // you'll have to add code for those types.
    JSFunction* function = dynamicDowncast<JSFunction>(value);
    if (!function) {
        GetterSetter* getterSetter = dynamicDowncast<GetterSetter>(value);

        if (!getterSetter)
            return false;

        returnJSValue = JSValue(getterSetter);
        return true;
    }

    returnJSValue = value;
    return true;
}

bool Graph::canOptimizeStringObjectAccess(const CodeOrigin& codeOrigin)
{
    if (m_plan.isUnlinked())
        return false;

    if (hasExitSite(codeOrigin, BadCache) || hasExitSite(codeOrigin, BadConstantCache))
        return false;

    if (!isWatchingStringSymbolToPrimitiveWatchpoint(codeOrigin))
        return false;

    // We're being conservative here. We want DFG's ToString on StringObject to be
    // used in both numeric contexts (that would call valueOf()) and string contexts
    // (that would call toString()). We don't want the DFG to have to distinguish
    // between the two, just because that seems like it would get confusing. So we
    // just require both methods to be sane.
    if (!isWatchingStringValueOfWatchpoint(codeOrigin))
        return false;

    if (!isWatchingStringToStringWatchpoint(codeOrigin))
        return false;

    return true;
}

bool Graph::willCatchExceptionInMachineFrame(CodeOrigin codeOrigin, CodeOrigin& opCatchOriginOut, HandlerInfo*& catchHandlerOut)
{
    if (!m_hasExceptionHandlers)
        return false;

    BytecodeIndex bytecodeIndexToCheck = codeOrigin.bytecodeIndex();
    while (1) {
        InlineCallFrame* inlineCallFrame = codeOrigin.inlineCallFrame();
        CodeBlock* codeBlock = baselineCodeBlockFor(inlineCallFrame);
        if (HandlerInfo* handler = codeBlock->handlerForBytecodeIndex(bytecodeIndexToCheck)) {
            opCatchOriginOut = CodeOrigin(BytecodeIndex(handler->target), inlineCallFrame);
            catchHandlerOut = handler;
            return true;
        }

        if (!inlineCallFrame)
            return false;

        bytecodeIndexToCheck = inlineCallFrame->directCaller.bytecodeIndex();
        codeOrigin = inlineCallFrame->directCaller;
    }

    RELEASE_ASSERT_NOT_REACHED();
}

static bool isWatchingAllArrayIteratorProtocolWatchpointsForAllocation(Graph* graph, JSGlobalObject* realm)
{
    return realm
        && graph->isWatchingGlobalObjectWatchpoint(realm, realm->arrayPrototypeChainIsSaneWatchpointSet(), LinkerIR::Type::ArrayPrototypeChainIsSaneWatchpointSet)
        && graph->isWatchingGlobalObjectWatchpoint(realm, realm->arrayIteratorProtocolWatchpointSet(), LinkerIR::Type::ArrayIteratorProtocolWatchpointSet)
        && graph->isWatchingGlobalObjectWatchpoint(realm, realm->havingABadTimeWatchpointSet(), LinkerIR::Type::HavingABadTimeWatchpointSet);
}

bool Graph::isWatchingAllArrayIteratorProtocolWatchpointsForAllocation(Node* allocation)
{
    ASSERT(allocation->op() == CreateRest || allocation->op() == NewArrayBuffer);
    return DFG::isWatchingAllArrayIteratorProtocolWatchpointsForAllocation(this, globalObjectFor(allocation->origin.semantic));
}

std::pair<Graph::ProtocolWatchResult, RegisteredStructureSet> Graph::tryWatchArrayIteratorProtocol(Node* iterable, const AbstractValue& arrayIterable, bool canSpeculate)
{
    if (m_plan.isUnlinked())
        return { ProtocolWatchResult::Unwatchable, { } };

    // FIXME: We should add profiling of the incoming operand to Spread so we can speculate in such a
    // way that we guarantee reaching Proven rather than RequiresSemanticStructureCheck:
    // https://bugs.webkit.org/show_bug.cgi?id=171198

    // A clear value means this code is unreachable but has not been pruned yet, so there is nothing
    // to prove anything about.
    if (arrayIterable.isClear())
        return { ProtocolWatchResult::Unwatchable, { } };

    if (!arrayIterable.isType(SpecArray))
        return { ProtocolWatchResult::Unwatchable, { } };

    if (!arrayIterable.m_structure.isClear() && arrayIterable.m_structure.isFinite()) {
        bool allGood = true;
        // FIXME: Express these per-structure conditions as an ObjectPropertyConditionSet and watch it
        // through watchConditions() instead. Rewriting the conditions by hand for every protocol is
        // error prone, especially if the set of conditions ever changes.
        arrayIterable.m_structure.forEach([&](const RegisteredStructure& structure) {
            ASSERT(structure->typeInfo().type() == ArrayType);
            // A set spanning several realms is fine so long as every one of them is watched.
            JSGlobalObject* realm = structure->realm();
            allGood &= realm
                && structure->hasMonoProto()
                && structure->storedPrototype() == realm->arrayPrototype()
                && !structure->isDictionary()
                && !structure->mayInterceptIndexedAccesses()
                && structure->getConcurrently(Identifiers::iteratorSymbol().impl()) == invalidOffset
                && DFG::isWatchingAllArrayIteratorProtocolWatchpointsForAllocation(this, realm);
        });

        if (allGood)
            return { ProtocolWatchResult::Proven, { } };
    }

    if (canSpeculate) {
        JSGlobalObject* realm = globalObjectFor(iterable->origin.semantic);
        if (DFG::isWatchingAllArrayIteratorProtocolWatchpointsForAllocation(this, realm)) {
            RegisteredStructureSet structures;
            for (IndexingType indexingType : originalArrayShapesForSpread)
                structures.add(registerStructure(realm->originalArrayStructureForIndexingType(indexingType)));
            return { ProtocolWatchResult::RequiresSemanticStructureCheck, structures };
        }
    }

    return { ProtocolWatchResult::Unwatchable, { } };
}

std::pair<Graph::ProtocolWatchResult, RegisteredStructure> Graph::tryWatchSetIteratorProtocol(Node* iterable, const AbstractValue& setIterable, bool canSpeculate)
{
    if (m_plan.isUnlinked())
        return { ProtocolWatchResult::Unwatchable, { } };

    if (setIterable.isClear())
        return { ProtocolWatchResult::Unwatchable, { } };

    if (!setIterable.isType(SpecSetObject))
        return { ProtocolWatchResult::Unwatchable, { } };

    auto isWatchingAllSetIteratorProtocolWatchpoints = [&](JSGlobalObject* realm) {
        return realm
            && isWatchingGlobalObjectWatchpoint(realm, realm->setIteratorProtocolWatchpointSet(), LinkerIR::Type::SetIteratorProtocolWatchpointSet)
            // FIXME: Is this necessary? Why would set iterator care about indexed getters on a prototype?
            && isWatchingGlobalObjectWatchpoint(realm, realm->havingABadTimeWatchpointSet(), LinkerIR::Type::HavingABadTimeWatchpointSet);
    };

    if (!setIterable.m_structure.isClear() && setIterable.m_structure.isFinite()) {
        bool allGood = true;
        // FIXME: Express these per-structure conditions as an ObjectPropertyConditionSet and watch it
        // through watchConditions() instead. Rewriting the conditions by hand for every protocol is
        // error prone, especially if the set of conditions ever changes.
        setIterable.m_structure.forEach([&](const RegisteredStructure& structure) {
            ASSERT(structure->typeInfo().type() == JSSetType);
            // A set spanning several realms is fine so long as every one of them is watched.
            JSGlobalObject* realm = structure->realm();
            // Read Set.prototype off the realm's primordial Set structure: the JSGlobalObject
            // accessor for it resolves a LazyClassStructure, which is main-thread only.
            Structure* originalSetStructure = realm ? realm->setStructureConcurrently() : nullptr;
            allGood &= originalSetStructure
                && isWatchingAllSetIteratorProtocolWatchpoints(realm)
                && structure->hasMonoProto()
                && structure->storedPrototype() == originalSetStructure->storedPrototype()
                && !structure->isDictionary()
                && structure->getConcurrently(Identifiers::iteratorSymbol().impl()) == invalidOffset;
        });

        if (allGood)
            return { ProtocolWatchResult::Proven, { } };
    }

    if (canSpeculate) {
        JSGlobalObject* realm = globalObjectFor(iterable->origin.semantic);
        if (isWatchingAllSetIteratorProtocolWatchpoints(realm)) {
            if (Structure* originalSetStructure = realm->setStructureConcurrently())
                return { ProtocolWatchResult::RequiresSemanticStructureCheck, registerStructure(originalSetStructure) };
        }
    }

    return { ProtocolWatchResult::Unwatchable, { } };
}


bool Graph::isNeverResizableOrGrowableSharedTypedArrayIncludingDataView(const AbstractValue& value)
{
    auto& structureSet = value.m_structure;
    if (!structureSet.isFinite())
        return false;

    if (structureSet.isClear())
        return false;

    bool allAreNonResizable = true;
    structureSet.forEach(
        [&](RegisteredStructure structure) {
            if (isResizableOrGrowableSharedTypedArrayIncludingDataView(structure->classInfoForCells()))
                allAreNonResizable = false;
        });
    return allAreNonResizable;
}

void Graph::clearCPSCFGData()
{
    m_cpsNaturalLoops = nullptr;
    m_cpsDominators = nullptr;
    m_cpsCFG = nullptr;
}

void Graph::freeDFGIRAfterLowering()
{
    m_blocks.clear();
    m_roots.clear();
    m_varArgChildren.clear();
    m_nodes.clearAll();

    m_bytecodeLiveness.clear();
    m_safeToLoad.clear();
    m_cpsDominators = nullptr;
    m_ssaDominators = nullptr;
    m_cpsNaturalLoops = nullptr;
    m_ssaNaturalLoops = nullptr;
    m_ssaCFG = nullptr;
    m_cpsCFG = nullptr;
    m_backwardsCFG = nullptr;
    m_backwardsDominators = nullptr;
    m_controlEquivalenceAnalysis = nullptr;
}

const BoyerMooreHorspoolTable<uint8_t>* Graph::tryAddStringSearchTable8(const String& string)
{
    constexpr unsigned minPatternLength = 9;
    if (string.length() > BoyerMooreHorspoolTable<uint8_t>::maxPatternLength)
        return nullptr;
    if (string.length() < minPatternLength)
        return nullptr;
#if USE(BUN_JSC_ADDITIONS)
    // The table is this compilation's, and its thread can let go of it after the VM has ended. So the key is no string over
    // the characters of somebody else, such as an addon's: the pattern is short, and such a string gets a copy.
    if (!AtomStringImpl::ownsCharacters(*string.impl())) [[unlikely]] {
        return m_stringSearchTable8.ensure(StringView(string).toString(), [&]() {
            return makeUnique<BoyerMooreHorspoolTable<uint8_t>>(string);
        }).iterator->value.get();
    }
#endif
    return m_stringSearchTable8.ensure(string, [&]() {
        return makeUnique<BoyerMooreHorspoolTable<uint8_t>>(string);
    }).iterator->value.get();
}

const ConcatKeyAtomStringCache* Graph::tryAddConcatKeyAtomStringCache(const String& s0, const String& s1, ConcatKeyAtomStringCache::Mode mode)
{
    if ((s0.length() + s1.length()) > ConcatKeyAtomStringCache::maxStringLengthForCache)
        return nullptr;
    m_concatKeyAtomStringCaches.append(makeUnique<ConcatKeyAtomStringCache>(m_codeBlock, mode));
    return m_concatKeyAtomStringCaches.last().get();
}

void Prefix::dump(PrintStream& out) const
{
    if (!m_enabled)
        return;

    if (!noHeader) {
        if (nodeIndex >= 0)
            out.printf("%3d ", nodeIndex);
        else
            out.printf("    ");

        if (blockIndex >= 0)
            out.printf("%2d ", blockIndex);
        else
            out.printf("   ");

        if (phaseNumber >= 0)
            out.printf("%2d: ", phaseNumber);
        else
            out.printf("  : ");
    }
    if (prefixStr)
        out.printf("%s", prefixStr);
}

void Graph::dumpAndReleaseIonGraph()
{
    if (m_ionGraphFunction) [[unlikely]] {
        ASCIILiteral tier = m_plan.isFTL() ? "FTL"_s : "DFG"_s;
        bool osr = m_plan.mode() == JITCompilationMode::FTLForOSREntry;
        ProfilerSupport::dumpIonGraphFunction(m_codeBlock->inferredNameWithHash(), tier, osr, m_ionGraphFunction.releaseNonNull());
    }
}

void Graph::appendIonGraphPass(const String& passName)
{
    if (m_form == LoadStore) // This is even not setting up predecessors. It is not meaningful to have a graph at this point yet.
        return;

    auto pass = JSON::Object::create();
    pass->setString("name"_s, makeString("DFG: "_s, passName).releaseImpl());
    {
        auto ionGraph = JSON::Object::create();
        auto ionBlocks = JSON::Array::create();
        ionGraph->setArray("blocks"_s, ionBlocks);

        DumpContext context;
        context.graph = this;

        for (auto* block : blocksInNaturalOrder()) {
            if (!block)
                continue;

            auto ionBlock = JSON::Object::create();
            auto attributes = JSON::Array::create();
            auto predecessors = JSON::Array::create();
            auto successors = JSON::Array::create();
            auto instructions = JSON::Array::create();

            if (block->isOSRTarget)
                attributes->pushString("osr"_s);

            if (block->isCatchEntrypoint)
                attributes->pushString("catch"_s);

            for (size_t i = 0; i < block->size(); ++i) {
                auto instruction = JSON::Object::create();
                auto inputs = JSON::Array::create();
                auto* node = block->at(i);

                DFG_NODE_DO_TO_CHILDREN(*this, node, [&](Node*, Edge edge) {
                    inputs->pushInteger(edge->index());
                });

                StringPrintStream stream;
                dump(stream, nullptr, node, &context, /* inIonGraph */ true);
                if (node->numSuccessors()) {
                    CommaPrinter comma(", "_s, " -> "_s);
                    for (unsigned i = 0; i < node->numSuccessors(); ++i) {
                        auto* block = node->successor(i);
                        if (!block)
                            continue;
                        stream.print(comma, "block "_s, block->index());
                    }
                }

                instruction->setInteger("ptr"_s, node->index() + 1);
                instruction->setInteger("id"_s, node->index());
                instruction->setString("opcode"_s, stream.toString());
                instruction->setArray("attributes"_s, JSON::Array::create());
                instruction->setArray("inputs"_s, WTF::move(inputs));
                instruction->setArray("uses"_s, JSON::Array::create());
                instruction->setArray("memInputs"_s, JSON::Array::create());
                instruction->setString("type"_s, ""_s);

                instructions->pushObject(WTF::move(instruction));
            }

            for (auto* predecessor : block->predecessors)
                predecessors->pushInteger(predecessor->index());

            for (auto* successor : block->successors())
                successors->pushInteger(successor->index());

            ionBlock->setInteger("ptr"_s, block->index() + 1);
            ionBlock->setInteger("id"_s, block->index());
            ionBlock->setInteger("loopDepth"_s, 0);
            ionBlock->setArray("attributes"_s, WTF::move(attributes));
            ionBlock->setArray("predecessors"_s, WTF::move(predecessors));
            ionBlock->setArray("successors"_s, WTF::move(successors));
            ionBlock->setArray("instructions"_s, WTF::move(instructions));
            ionBlocks->pushObject(ionBlock);
        }

        pass->setObject("mir"_s, WTF::move(ionGraph)); // MIR stands for SpiderMonkey's middle-level IR.
    }
    {
        auto ionGraph = JSON::Object::create();
        ionGraph->setArray("blocks"_s, JSON::Array::create());
        pass->setObject("lir"_s, WTF::move(ionGraph)); // LIR stands for SpiderMonkey's low-level IR.
    }
    m_ionGraphPasses->pushObject(pass);
}

HashMap<Node*, uint32_t> Graph::collectIRDumpDebugInfo(IRDumpDebugInfo& debugInfo)
{
    HashMap<Node*, uint32_t> nodeToLineIndex;
    for (BlockIndex blockIndex = 0; blockIndex < numBlocks(); ++blockIndex) {
        auto* block = this->block(blockIndex);
        if (!block)
            continue;
        debugInfo.irLines.append({ { }, blockIndex });
        for (size_t i = 0; i < block->size(); ++i) {
            Node* node = block->at(i);
            uint32_t lineIndex = debugInfo.irLines.size();
            nodeToLineIndex.add(node, lineIndex);
            debugInfo.irLines.append({ Graph::opName(node->op()), 0 });
        }
    }
    return nodeToLineIndex;
}

} // namespace JSC::DFG

WTF_ALLOW_UNSAFE_BUFFER_USAGE_END

#endif // ENABLE(DFG_JIT)
