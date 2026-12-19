/*
 * Copyright (C) 2011-2022 Apple Inc. All rights reserved.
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
#include "DFGByteCodeParser.h"

#if ENABLE(DFG_JIT)

#include "ArithProfile.h"
#include "ArrayConstructor.h"
#include "ArrayPrototype.h"
#include "BooleanConstructor.h"
#include "BuiltinNames.h"
#include "BytecodeGenerator.h"
#include "BytecodeOperandsForCheckpoint.h"
#include "CacheableIdentifierInlines.h"
#include "CallLinkStatus.h"
#include "CallVariantInlines.h"
#include "CheckPrivateBrandStatus.h"
#include "CodeBlock.h"
#include "CodeBlockInlines.h"
#include "CodeBlockWithJITType.h"
#include "CommonSlowPaths.h"
#include "DFGAbstractHeap.h"
#include "DFGArrayMode.h"
#include "DFGBackwardsPropagationPhase.h"
#include "DFGBlockSet.h"
#include "DFGCapabilities.h"
#include "DFGClobberize.h"
#include "DFGClobbersExitState.h"
#include "DFGGraph.h"
#include "DFGGraphSafepoint.h"
#include "DFGLiveCatchVariablePreservationPhase.h"
#include "DFGOperations.h"
#include "DOMJITGetterSetter.h"
#include "DeleteByStatus.h"
#include "FunctionCodeBlock.h"
#include "GetByStatus.h"
#include "GetterSetter.h"
#include "Heap.h"
#include "InByStatus.h"
#include "InlineCacheCompiler.h"
#include "InstanceOfStatus.h"
#include "IteratorOperations.h"
#include "JSArrayBufferConstructor.h"
#include "JSArrayIterator.h"
#include "JSAsyncFromSyncIterator.h"
#include "JSBoundFunctionInlines.h"
#include "JSCInlines.h"
#include "JSCellButterfly.h"
#if USE(BUN_JSC_ADDITIONS)
#include "BufferAccessorRegistry.h"
#include "FFISignature.h"
#include "JSFFIFunction.h"
#endif
#include "JSIteratorHelper.h"
#include "JSMapIterator.h"
#include "JSModuleEnvironment.h"
#include "ModuleProgramExecutable.h"
#include "JSModuleNamespaceObject.h"
#include "JSPromise.h"
#include "JSPromiseConstructor.h"
#include "JSPromiseCombinatorsContext.h"
#include "JSPromisePrototype.h"
#include "JSPromiseReaction.h"
#include "JSRegExpStringIterator.h"
#include "JSSentinel.h"
#include "JSSetIterator.h"
#include "JSStringIterator.h"
#include "JSWrapForValidIterator.h"
#include "MapConstructor.h"
#include "NullSetterFunction.h"
#include "NumberConstructor.h"
#include "ObjectConstructor.h"
#include "OpcodeInlines.h"
#include "PreciseJumpTargets.h"
#include "PreciseJumpTargetsInlines.h"
#include "PrivateFieldPutKind.h"
#include "PropertyInlineCache.h"
#include "ProxyConstructor.h"
#include "PutByIdFlags.h"
#include "PutByStatus.h"
#include "RegExpConstructor.h"
#include "RegExpObjectInlines.h"
#include "RegExpPrototype.h"
#include "SetConstructor.h"
#include "SetPrivateBrandStatus.h"
#include "StackAlignment.h"
#include "StringConstructor.h"
#include "StructureID.h"
#include "SymbolConstructor.h"
#include "SymbolTableInlines.h"
#include "WeakMapConstructor.h"
#include "WeakSetConstructor.h"
#include <wtf/CommaPrinter.h>
#include <wtf/HashMap.h>
#include <wtf/PriorityQueue.h>
#include <wtf/SegmentedVector.h>
#include <wtf/SetForScope.h>
#include <wtf/StdLibExtras.h>

WTF_ALLOW_UNSAFE_BUFFER_USAGE_BEGIN

namespace JSC::DFG {

namespace DFGByteCodeParserInternal {
#ifdef NDEBUG
static constexpr bool verbose = false;
#else
static constexpr bool verbose = true;
#endif
} // namespace DFGByteCodeParserInternal

#define VERBOSE_LOG(...) do { \
    dataLogIf(DFGByteCodeParserInternal::verbose && Options::verboseDFGBytecodeParsing(), __VA_ARGS__); \
} while (false)

// === Inlining plan ===
//
// The inliner decides each call site at the moment it reaches it, so an early call site claims
// budget merely by being early. This surveys the candidates first: it walks the call sites
// recorded in a code block's profiling, prices each one, ranks them, and hands a single
// compilation-wide budget to the best of them.
//
// The survey reads profiling and bytecode costs only and builds no IR, so it costs a small
// fraction of a parse. What it gives up is fidelity: it cannot know what the parser will make
// of a site that becomes an intrinsic, a DOM call or a varargs frame, and it prices every site
// as an ordinary call. So a plan is advisory. A site the survey never predicted is left to the
// per-site heuristics exactly as if planning were off, which means a divergence between survey
// and parse costs decision quality and never correctness.
class InliningPlan {
    WTF_MAKE_NONCOPYABLE(InliningPlan);
public:
    struct Site {
        unsigned bytecodeOffset { 0 };
        unsigned surveyIndex { 0 };
        // Never dereferenced, just compared for identity
        const ScriptExecutable* calleeIdentity { nullptr };
        unsigned cost { 0 };
        unsigned depth { 0 };
        double score { 0 };
        bool admitted { false };
        Site* parent { nullptr };
        Vector<Site*, 2> children;
    };

    InliningPlan() = default;

    void build(CodeBlock* rootCodeBlock, JITType);

    // Returns the decision for a callsite at `bytecodeOffset` within the callee that `parent` stands for,
    // or nullptr when the survey did not predict this site at all.
    const Site* siteFor(const Site* parent, unsigned bytecodeOffset) const
    {
        if (!parent)
            return nullptr;
        for (const Site* child : parent->children) {
            if (child->bytecodeOffset == bytecodeOffset)
                return child;
        }
        return nullptr;
    }

    bool isBuilt() const { return m_built; }
    unsigned surveyedCount() const { return m_sites.size(); }
    unsigned admittedCount() const { return m_admittedCount; }
    unsigned admittedCost() const { return m_admittedCost; }
    unsigned budget() const { return m_budget; }
    const Site& root() const { return m_root; }

private:
    Site* addSite(Site& parent, unsigned bytecodeOffset, FunctionExecutable*, CodeSpecializationKind, unsigned cost, unsigned depth);
    void surveyCallSites(Site& parent, CodeBlock*, unsigned depth);
    unsigned priceCandidate(CallVariant, CodeSpecializationKind, unsigned depth, const Site& parent) const;

    Site m_root;
    SegmentedVector<Site, 16> m_sites;
    CodeBlock* m_rootCodeBlock { nullptr };
    JITType m_jitType { JITType::None };
    unsigned m_budget { 0 };
    unsigned m_budgetRemaining { 0 };
    unsigned m_admittedCount { 0 };
    unsigned m_admittedCost { 0 };
    bool m_built { false };
};

// Chooses whether a callee can be inlined at all and determines what it costs to inline it.
unsigned InliningPlan::priceCandidate(CallVariant callee, CodeSpecializationKind kind, unsigned depth, const Site& parent) const
{
    if (depth >= Options::maximumInliningDepth())
        return UINT_MAX;

    FunctionExecutable* executable = callee.functionExecutable();
    if (!executable)
        return UINT_MAX;

    // Always price against the baseline block so that a callee costs the same whichever tier
    // is asking, then let the capability level judge the tier-specific cap.
    CodeBlock* baselineCodeBlock = executable->baselineCodeBlockFor(kind);
    if (!baselineCodeBlock)
        return UINT_MAX;

    if (baselineCodeBlock->couldBeTainted() != m_rootCodeBlock->couldBeTainted())
        return UINT_MAX;

    CodeBlock* targetCodeBlock = baselineCodeBlock;
    if (m_jitType == JITType::FTLJIT) {
        if (CodeBlock* newest = executable->codeBlockFor(kind))
            targetCodeBlock = newest;
    }

    if (!canInline(inlineFunctionForCapabilityLevel(m_jitType, targetCodeBlock, kind, callee.isClosureCall())))
        return UINT_MAX;

    if (!isSmallEnoughToInlineCodeInto(m_rootCodeBlock))
        return UINT_MAX;

    unsigned recursion = 0;
    for (const Site* ancestor = &parent; ancestor; ancestor = ancestor->parent) {
        if (ancestor->calleeIdentity == executable && ++recursion >= Options::maximumInliningRecursion())
            return UINT_MAX;
    }

    return m_jitType == JITType::FTLJIT ? targetCodeBlock->bytecodeCostForFTLInlining() : targetCodeBlock->bytecodeCost();
}

// Because call frequency data is available only for polymorphic sites and not monomorphic ones,
// we can use callee tier as a proxy for how hot the callee is, and also for how resistant it is
// to being jettisoned.
static double calleeTierBonus(FunctionExecutable* executable, CodeSpecializationKind kind)
{
    unsigned rank = 0;
    if (CodeBlock* codeBlock = executable->codeBlockFor(kind)) {
        switch (codeBlock->jitType()) {
        case JITType::FTLJIT:
            rank = Options::inliningPlanTierBonusPowerForFTL();
            break;
        case JITType::DFGJIT:
            rank = Options::inliningPlanTierBonusPowerForDFG();
            break;
        case JITType::BaselineJIT:
            rank = Options::inliningPlanTierBonusPowerForBaseline();
            break;
        default:
            // Hasn't been deemed worth compiling yet (still in LLInt)
            break;
        }
    }
    return std::pow(Options::inliningPlanTierBonusBase(), static_cast<double>(rank));
}

InliningPlan::Site* InliningPlan::addSite(Site& parent, unsigned bytecodeOffset, FunctionExecutable* executable, CodeSpecializationKind kind, unsigned cost, unsigned depth)
{
    Site& site = m_sites.alloc();
    site.bytecodeOffset = bytecodeOffset;
    site.surveyIndex = m_sites.size() - 1;
    site.calleeIdentity = executable;
    site.cost = cost;
    site.depth = depth;
    site.parent = &parent;
    // Cost is just a weak logarithmic tiebreaker
    site.score = calleeTierBonus(executable, kind) / (std::pow(Options::inliningPlanDepthPenalty(), static_cast<double>(depth)) * std::log2(4.0 + cost));

    parent.children.append(&site);
    return &site;
}

void InliningPlan::surveyCallSites(Site& parent, CodeBlock* codeBlock, unsigned depth)
{
    if (depth >= Options::maximumInliningDepth())
        return;

    if (m_sites.size() >= Options::maximumGlobalInliningPlanSites())
        return;

    // Call sites are read out of the interpreter/baseline profiling because that's where the parser reads them from.
    if (!JITCode::couldBeInterpreted(codeBlock->jitType()))
        return;

    struct SurveyedCallSite {
        unsigned bytecodeOffset { 0 };
        CodeSpecializationKind kind { CodeSpecializationKind::CodeForCall };
        CallLinkStatus status;
    };
    Vector<SurveyedCallSite, 8> callSites;

    {
        ConcurrentJSLocker locker(codeBlock->m_lock);
        codeBlock->forEachLLIntOrBaselineCallLinkInfo([&](DataOnlyCallLinkInfo& callLinkInfo) {
            CallLinkStatus callLinkStatus = CallLinkStatus::computeFor(locker, codeBlock, callLinkInfo);
            if (!callLinkStatus.canOptimize())
                return;
            callSites.append(SurveyedCallSite {
                callLinkInfo.codeOrigin().bytecodeIndex().offset(),
                callLinkInfo.specializationKind(),
                WTF::move(callLinkStatus),
            });
        });
    }

    for (const SurveyedCallSite& callSite : callSites) {
        // A polymorphic site is charged for every variant it could inline and represented by the
        // first (which is the most frequently seen because CallLinkStatus sorts variants by count).
        unsigned cost = 0;
        FunctionExecutable* firstExecutable = nullptr;
        CodeBlock* firstCodeBlock = nullptr;
        for (unsigned i = 0; i < callSite.status.size(); ++i) {
            unsigned variantCost = priceCandidate(callSite.status[i], callSite.kind, depth, parent);
            if (variantCost == UINT_MAX)
                continue;
            cost += variantCost;
            if (!firstExecutable) {
                FunctionExecutable* executable = callSite.status[i].functionExecutable();
                if (CodeBlock* baselineCodeBlock = executable->baselineCodeBlockFor(callSite.kind)) {
                    firstExecutable = executable;
                    firstCodeBlock = baselineCodeBlock;
                }
            }
        }

        if (!firstExecutable)
            continue;

        Site* site = addSite(parent, callSite.bytecodeOffset, firstExecutable, callSite.kind, cost, depth);
        surveyCallSites(*site, firstCodeBlock, depth + 1);
    }
}

// Served first is the highest score, then the earliest surveyed site.
struct InliningCandidateIsLowerPriority {
    bool operator()(InliningPlan::Site* left, InliningPlan::Site* right) const
    {
        if (left->score != right->score)
            return left->score < right->score;
        return left->surveyIndex > right->surveyIndex;
    }
};

void InliningPlan::build(CodeBlock* rootCodeBlock, JITType jitType)
{
    m_rootCodeBlock = rootCodeBlock;
    m_jitType = jitType;
    m_built = true;
    m_budget = jitType == JITType::FTLJIT
        ? Options::globalInliningPlanBudgetForFTL()
        : Options::globalInliningPlanBudgetForDFG();
    m_budgetRemaining = m_budget;
    m_root.calleeIdentity = rootCodeBlock->ownerExecutable();
    m_root.admitted = true;

    surveyCallSites(m_root, rootCodeBlock, m_root.depth + 1);

    PriorityQueue<InliningPlan::Site*, InliningCandidateIsLowerPriority> queue;

    auto makeAdmissible = [&](const auto& sites) {
        for (Site* site : sites)
            queue.enqueue(site);
        return;
    };

    makeAdmissible(m_root.children);
    while (!queue.isEmpty()) {
        Site* candidate = queue.dequeue();

        if (candidate->cost > m_budgetRemaining)
            continue;

        candidate->admitted = true;
        m_budgetRemaining -= candidate->cost;
        m_admittedCost += candidate->cost;
        ++m_admittedCount;

        makeAdmissible(candidate->children);
    }
}

// === ByteCodeParser ===
//
// This class is used to compile the dataflow graph from a CodeBlock.
class ByteCodeParser {
public:
    ByteCodeParser(Graph& graph)
        : m_vm(&graph.m_vm)
        , m_codeBlock(graph.m_codeBlock)
        , m_profiledBlock(graph.m_profiledBlock)
        , m_graph(graph)
        , m_currentBlock(nullptr)
        , m_currentIndex(0)
        , m_constantUndefined(graph.freeze(jsUndefined()))
        , m_constantNull(graph.freeze(jsNull()))
        , m_constantNaN(graph.freeze(jsNumber(PNaN)))
        , m_constantOne(graph.freeze(jsNumber(1)))
        , m_numArguments(m_codeBlock->numParameters())
        , m_numLocals(m_codeBlock->numCalleeLocals())
        , m_numTmps(m_codeBlock->numTmps())
        , m_parameterSlots(0)
        , m_numPassedVarArgs(0)
        , m_inlineStackTop(nullptr)
        , m_currentInstruction(nullptr)
        , m_hasDebuggerEnabled(graph.hasDebuggerEnabled())
    {
        ASSERT(m_profiledBlock);
    }
    
    // Parse a full CodeBlock of bytecode.
    bool parse();
    
private:
    struct InlineStackEntry;

    // Just parse from m_currentIndex to the end of the current CodeBlock.
    void parseCodeBlock();

    // Survey and rank the compilation's inlining candidates before parsing, so that the budget
    // goes to the best of them rather than to whichever call sites come first in bytecode order.
    void planInlining();
    bool planPermitsInlining() const;
    
    void ensureLocals(unsigned newNumLocals)
    {
        VERBOSE_LOG("   ensureLocals: trying to raise m_numLocals from ", m_numLocals, " to ", newNumLocals, "\n");
        if (newNumLocals <= m_numLocals)
            return;
        m_numLocals = newNumLocals;
        for (size_t i = 0; i < m_graph.numBlocks(); ++i)
            m_graph.block(i)->ensureLocals(newNumLocals);
    }

    void ensureTmps(unsigned newNumTmps)
    {
        VERBOSE_LOG("   ensureTmps: trying to raise m_numTmps from ", m_numTmps, " to ", newNumTmps, "\n");
        if (newNumTmps <= m_numTmps)
            return;
        m_numTmps = newNumTmps;
        for (size_t i = 0; i < m_graph.numBlocks(); ++i)
            m_graph.block(i)->ensureTmps(newNumTmps);
    }

    struct PrivateTmpRange {
        unsigned base { 0 };
        unsigned count { 0 };
        Operand operandAt(unsigned i) const
        {
            ASSERT_UNUSED(count, i < count);
            return Operand::tmp(base + i);
        }
    };

    static unsigned tmpOffsetForInlineeOf(InlineStackEntry* caller);
    PrivateTmpRange allocatePrivateTmps(unsigned slotCount);

    // Helper for min and max.
    template<typename ChecksFunctor>
    void handleMinMax(Operand result, NodeType op, int registerOffset, int argumentCountIncludingThis, NOESCAPE const ChecksFunctor& insertChecks);
    
    void refineStatically(CallLinkStatus&, Node* callTarget);
    // Blocks can either be targetable (i.e. in the m_blockLinkingTargets of one InlineStackEntry) with a well-defined bytecodeBegin,
    // or they can be untargetable, with bytecodeBegin==UINT_MAX, to be managed manually and not by the linkBlock machinery.
    // This is used most notably when doing polyvariant inlining (it requires a fair bit of control-flow with no bytecode analog).
    // It is also used when doing an early return from an inlined callee: it is easier to fix the bytecode index later on if needed
    // than to move the right index all the way to the treatment of op_ret.
    BasicBlock* allocateTargetableBlock(BytecodeIndex);
    BasicBlock* allocateUntargetableBlock();
    // An untargetable block can be given a bytecodeIndex to be later managed by linkBlock, but only once, and it can never go in the other direction
    void makeBlockTargetable(BasicBlock*, BytecodeIndex);
    void addJumpTo(BasicBlock*);
    void addJumpTo(unsigned bytecodeIndex);
    struct FusedBranch {
        unsigned taken;
        unsigned notTaken;
        unsigned fallThrough;
    };
    std::optional<FusedBranch> findFusedBranch(VirtualRegister condition, BytecodeIndex branchIndex, unsigned limit);
    void addFusedBranch(const FusedBranch&, Node* condition);
    // Handle calls. This resolves issues surrounding inlining and intrinsics.
    enum Terminality { Terminal, NonTerminal };
    Terminality handleCall(
        Operand result, NodeType op, InlineCallFrame::Kind, BytecodeIndex osrExitIndex,
        Node* callTarget, int argumentCountIncludingThis, int registerOffset, CallLinkStatus,
        SpeculatedType prediction, Node* newTarget, ECMAMode = ECMAMode::strict());
    template<typename CallOp>
    Terminality handleCall(const JSInstruction* pc, NodeType op, CallMode, BytecodeIndex osrExitIndex, Node* newTarget);
    template<typename CallOp>
    Terminality handleVarargsCall(const JSInstruction* pc, NodeType op, CallMode);
    Terminality handleCallVarargsWithSpread(const JSInstruction* pc);
    void emitFunctionChecks(CallVariant, Node* callTarget, VirtualRegister thisArgumnt);
    void emitArgumentPhantoms(int registerOffset, int argumentCountIncludingThis);
    Node* getArgumentCount();
    template<typename ChecksFunctor>
    bool handleRecursiveTailCall(Node* callTargetNode, CallVariant, int registerOffset, int argumentCountIncludingThis, NOESCAPE const ChecksFunctor& emitFunctionCheckIfNeeded);
    std::tuple<unsigned, InlineAttribute> inliningCost(CallVariant, int argumentCountIncludingThis, InlineCallFrame::Kind); // Return UINT_MAX if it's not an inlining candidate. By convention, intrinsics have a cost of 1.
    // Handle inlining. Return true if it succeeded, false if we need to plant a call.
    // The functor loads the arguments into the inlined frame; it is only invoked if we actually inline.
    template<typename EmitLoadArgumentsFunctor>
    bool handleVarargsInlining(Node* callTargetNode, Operand result, const CallLinkStatus&, int registerOffset, VirtualRegister thisArgument, unsigned argumentsOffset, NodeType callOp, InlineCallFrame::Kind, const EmitLoadArgumentsFunctor&);
    unsigned getInliningBalance(const CallLinkStatus&, CodeSpecializationKind);
    enum class CallOptimizationResult { OptimizedToJump, Inlined, InlinedTerminal, DidNothing };
    CallOptimizationResult handleCallVariant(Node* callTargetNode, Operand result, CallVariant, int registerOffset, VirtualRegister thisArgument, int argumentCountIncludingThis, BytecodeIndex osrExitIndex, NodeType callOp, InlineCallFrame::Kind, SpeculatedType prediction, Node* newTarget, unsigned& inliningBalance, BasicBlock* continuationBlock, bool needsToCheckCallee);
    CallOptimizationResult handleInlining(Node* callTargetNode, Operand result, const CallLinkStatus&, int registerOffset, VirtualRegister thisArgument, int argumentCountIncludingThis, BytecodeIndex osrExitIndex, NodeType callOp, InlineCallFrame::Kind, SpeculatedType prediction, Node* newTarget, ECMAMode);
    bool emitDirectCallForPolymorphicCallVariant(CallVariant, Operand result, NodeType callOp, InlineCallFrame::Kind, int argumentCountIncludingThis, int registerOffset, SpeculatedType prediction);
    template<typename ChecksFunctor>
    void inlineCall(Node* callTargetNode, Operand result, CallVariant, int registerOffset, int argumentCountIncludingThis, InlineCallFrame::Kind, BasicBlock* continuationBlock, NOESCAPE const ChecksFunctor& insertChecks);
    // Handle intrinsic functions. Return true if it succeeded, false if we need to plant a call.
    template<typename ChecksFunctor>
    CallOptimizationResult handleIntrinsicCall(Node* callee, Operand result, CallVariant, Intrinsic, int registerOffset, int argumentCountIncludingThis, BytecodeIndex osrExitIndex, NodeType callOp, InlineCallFrame::Kind, CodeSpecializationKind, SpeculatedType prediction, NOESCAPE const ChecksFunctor& insertChecks);
    template<typename ChecksFunctor, typename SetResultFunctor>
    CallOptimizationResult handleArraySort(Node* callee, Operand result, CallVariant, int registerOffset, int argumentCountIncludingThis, BytecodeIndex osrExitIndex, SpeculatedType prediction, NOESCAPE const ChecksFunctor& insertChecks, NOESCAPE const SetResultFunctor&);
    template<typename ChecksFunctor>
    bool handleDOMJITCall(Node* callee, Operand result, const DOMJIT::Signature*, int registerOffset, int argumentCountIncludingThis, SpeculatedType prediction, NOESCAPE const ChecksFunctor& insertChecks);
    template<typename ChecksFunctor>
    bool handleIntrinsicGetter(Operand result, SpeculatedType prediction, const GetByVariant& intrinsicVariant, Node* thisNode, Node* unwrapped, NOESCAPE const ChecksFunctor& insertChecks);
    template<typename ChecksFunctor>
    bool handleTypedArrayConstructor(Operand result, JSObject*, int registerOffset, int argumentCountIncludingThis, TypedArrayType, NOESCAPE const ChecksFunctor& insertChecks, CodeSpecializationKind);
    template<typename ChecksFunctor>
    bool handleConstantFunction(Node* callTargetNode, Operand result, JSObject*, int registerOffset, int argumentCountIncludingThis, CodeSpecializationKind, SpeculatedType, Node* newTarget, NOESCAPE const ChecksFunctor& insertChecks);
    Node* handlePutByOffset(Node* base, unsigned identifier, PropertyOffset, Node* value);
    Node* handleGetByOffset(SpeculatedType, Node* base, unsigned identifierNumber, PropertyOffset, NodeType = GetByOffset);
    bool handleDOMJITGetter(Operand result, const GetByVariant&, Node* thisNode, Node* unwrapped, unsigned identifierNumber, SpeculatedType prediction);
    bool handleModuleNamespaceLoad(VirtualRegister result, SpeculatedType, Node* base, GetByStatus);
    bool handleProxyObjectLoad(VirtualRegister result, SpeculatedType, Node* base, GetByStatus, BytecodeIndex osrExitIndex);
    bool handleIndexedProxyObjectLoad(VirtualRegister result, SpeculatedType, Node* base, Node* subscript, GetByStatus, BytecodeIndex osrExitIndex);
    bool handleProxyObjectStore(Node* base, Node* value, ECMAMode, PutByStatus, BytecodeIndex osrExitIndex);
    bool handleIndexedProxyObjectStore(Node* base, Node* subscript, Node* value, ECMAMode, PutByStatus, BytecodeIndex osrExitIndex);
    bool handleProxyObjectIn(VirtualRegister result, Node* base, InByStatus, BytecodeIndex osrExitIndex);
    bool handleIndexedProxyObjectIn(VirtualRegister result, Node* base, Node* subscript, InByStatus, BytecodeIndex osrExitIndex);

    void emitProxyObjectLoadCall(VirtualRegister result, SpeculatedType, Node* base, Node* propertyNameNode, Node* functionNode, GetByStatus, BytecodeIndex osrExitIndex);
    void emitProxyObjectStoreCall(Node* base, Node* propertyNameNode, Node* value, Node* functionNode, ECMAMode, PutByStatus, BytecodeIndex osrExitIndex);
    void emitProxyObjectInCall(VirtualRegister result, SpeculatedType, Node* base, Node* propertyNameNode, Node* functionNode, InByStatus, BytecodeIndex osrExitIndex);

    template<typename Bytecode>
    void handlePutByVal(Bytecode, BytecodeIndex osrExitIndex);
    template <typename Bytecode>
    void handlePutAccessorById(NodeType, Bytecode);
    template <typename Bytecode>
    void handlePutAccessorByVal(NodeType, Bytecode);
    bool handleUnmaterializedFunctionExecutable(FunctionExecutable*, VirtualRegister dst);
    template <typename Bytecode>
    void handleNewFunc(NodeType, Bytecode);
    template <typename Bytecode>
    void handleNewFuncExp(NodeType, Bytecode);
    JSFunction* tryGetCachedGeneratorBody(NodeType, FunctionExecutable*, Node* scope);
    template <typename Bytecode>
    void handleCreateInternalFieldObject(const ClassInfo*, NodeType createOp, NodeType newOp, Bytecode);

    // Create a presence ObjectPropertyCondition based on some known offset and structure set. Does not
    // check the validity of the condition, but it may return a null one if it encounters a contradiction.
    ObjectPropertyCondition presenceConditionIfConsistent(JSObject* knownBase, UniquedStringImpl*, PropertyOffset, const StructureSet&);
    
    // Attempt to watch the presence/replacement of a property. It will watch that the property is present in the same
    // way as in all of the structures in the set (or the base if it's a constant). It may emit code instead of just setting a watchpoint.
    // Returns the condition if one is found/watched.
    void checkReplacement(Node* base, UniquedStringImpl*, PropertyOffset, const StructureSet&);
    
    // Works with both GetByVariant and the setter form of PutByVariant.
    template<typename VariantType>
    Node* load(SpeculatedType, Node* base, Node* unwrapped, unsigned identifierNumber, const VariantType&);

    Node* replace(Node* base, unsigned identifier, const PutByVariant&, Node* value);

    template<typename Op>
    void parseGetById(const JSInstruction*, unsigned identifierNumber, CacheableIdentifier);
    void simplifyGetByStatus(Node* base, GetByStatus&);
    void handleGetById(
        VirtualRegister destination, SpeculatedType, Node* base, CacheableIdentifier, unsigned identifierNumber, GetByStatus, AccessType, BytecodeIndex osrExitIndex);
    void handleGetPrivateNameById(
        VirtualRegister destination, SpeculatedType prediction, Node* base, CacheableIdentifier, unsigned identifierNumber, GetByStatus);
    void emitPutById(
        Node* base, CacheableIdentifier, Node* value,  const PutByStatus&, bool isDirect, ECMAMode);
    void handlePutById(
        Node* base, CacheableIdentifier, unsigned identifierNumber, Node* value, const PutByStatus&,
        bool isDirect, BytecodeIndex osrExitIndex, ECMAMode);

    void handlePutPrivateNameById(
        Node* base, CacheableIdentifier, unsigned identifierNumber, Node* value, const PutByStatus&, PrivateFieldPutKind);

    void handleDeleteById(
        VirtualRegister destination, Node* base, CacheableIdentifier, unsigned identifierNumber, DeleteByStatus, ECMAMode);

    bool handleInByAsMatchStructure(VirtualRegister destination, Node* base, InByStatus);
    void handleInById(VirtualRegister destination, Node* base, CacheableIdentifier, InByStatus, BytecodeIndex osrExitIndex);
    void handleGetScope(VirtualRegister destination);
    void handleCheckTraps();

    void handleIteratorOpen(const JSInstruction* pc, BytecodeIndex osrExitIndex);
    void handleIteratorNext(const JSInstruction* pc, BytecodeIndex osrExitIndex, std::optional<FusedBranch>);
    bool isIteratorSavedAcrossSuspensions();
    void handleAsyncIteratorOpen(const JSInstruction* pc, BytecodeIndex osrExitIndex);
    void handleAsyncIteratorNext(const JSInstruction* pc, BytecodeIndex osrExitIndex);

    // Either register a watchpoint or emit a check for this condition. Returns false if the
    // condition no longer holds, and therefore no reasonable check can be emitted.
    bool check(const ObjectPropertyCondition&);
    
    // Either register a watchpoint or emit a check for this condition. It must be a Presence
    // condition. It will attempt to promote a Presence condition to an Equivalence condition.
    // Emits code for the loaded value that the condition guards, and returns a node containing
    // the loaded value. Returns null if the condition no longer holds.
    GetByOffsetMethod planLoad(const ObjectPropertyCondition&);
    Node* load(SpeculatedType, unsigned identifierNumber, const GetByOffsetMethod&, NodeType = GetByOffset);
    Node* load(SpeculatedType, const ObjectPropertyCondition&, NodeType = GetByOffset);
    
    // Calls check() for each condition in the set: that is, it either emits checks or registers
    // watchpoints (or a combination of the two) to make the conditions hold. If any of those
    // conditions are no longer checkable, returns false.
    bool check(const ObjectPropertyConditionSet&);
    
    // Calls check() for those conditions that aren't the slot base, and calls load() for the slot
    // base. Does a combination of watchpoint registration and check emission to guard the
    // conditions, and emits code to load the value from the slot base. Returns a node containing
    // the loaded value. Returns null if any of the conditions were no longer checkable.
    GetByOffsetMethod planLoad(const ObjectPropertyConditionSet&);
    Node* load(SpeculatedType, const ObjectPropertyConditionSet&, NodeType = GetByOffset);

    void prepareToParseBlock();
    void clearCaches();

    // Parse a single basic block of bytecode instructions.
    void parseBlock(unsigned limit);
    // Link block successors.
    void linkBlock(BasicBlock*, Vector<BasicBlock*>& possibleTargets);
    void linkBlocks(Vector<BasicBlock*>& unlinkedBlocks, Vector<BasicBlock*>& possibleTargets);
    
    NODELETE BytecodeIndex nextOpcodeIndex() const { return BytecodeIndex(m_currentIndex.offset() + m_currentInstruction->size()); }
    NODELETE BytecodeIndex nextCheckpoint() const { return m_currentIndex.withCheckpoint(m_currentIndex.checkpoint() + 1); }

    BytecodeIndex progressToNextCheckpoint()
    {
        m_currentIndex = nextCheckpoint();
        // At this point, it's again OK to OSR exit.
        m_exitOK = true;
        processSetLocalQueue();
        return m_currentIndex;
    }

    void emitExitOK()
    {
        m_exitOK = true;
        addToGraph(ExitOK);
    }

    VariableAccessData* newVariableAccessData(Operand operand)
    {
        ASSERT(!operand.isConstant());
        
        return &m_graph.m_variableAccessData.alloc(operand);
    }
    
    // Get/Set the operands/result of a bytecode instruction.
    Node* getDirect(Operand operand)
    {
        ASSERT(!operand.isConstant());

        if (operand.isArgument())
            return getArgument(operand.virtualRegister());

        return getLocalOrTmp(operand);
    }

    Node* get(Operand operand)
    {
        if (operand.isConstant()) {
            unsigned constantIndex = operand.virtualRegister().toConstantIndex();
            unsigned oldSize = m_constants.size();
            if (constantIndex >= oldSize || !m_constants[constantIndex]) {
                const CodeBlock& codeBlock = *m_inlineStackTop->m_codeBlock;
                JSValue value = codeBlock.getConstant(operand.virtualRegister());
                SourceCodeRepresentation sourceCodeRepresentation = codeBlock.constantSourceCodeRepresentation(operand.virtualRegister());
                if (constantIndex >= oldSize) {
                    m_constants.grow(constantIndex + 1);
                    for (unsigned i = oldSize; i < m_constants.size(); ++i)
                        m_constants[i] = nullptr;
                }

                Node* constantNode = nullptr;
                if (sourceCodeRepresentation == SourceCodeRepresentation::Double)
                    constantNode = addToGraph(DoubleConstant, OpInfo(m_graph.freezeStrong(jsDoubleNumber(value.asNumber()))));
                else
                    constantNode = addToGraph(JSConstant, OpInfo(m_graph.freezeStrong(value)));
                m_constants[constantIndex] = constantNode;
            }
            ASSERT(m_constants[constantIndex]);
            return m_constants[constantIndex];
        }
        
        if (inlineCallFrame()) {
            if (!inlineCallFrame()->isClosureCall) {
                JSFunction* callee = inlineCallFrame()->calleeConstant();
                if (operand == VirtualRegister(CallFrameSlot::callee))
                    return weakJSConstant(callee);
            }
        } else if (operand == VirtualRegister(CallFrameSlot::callee)) {
            // We have to do some constant-folding here because this enables CreateThis folding. Note
            // that we don't have such watchpoint-based folding for inlined uses of Callee, since in that
            // case if the function is a singleton then we already know it.
            if (FunctionExecutable* executable = dynamicDowncast<FunctionExecutable>(m_codeBlock->ownerExecutable())) {
                if (JSFunction* function = executable->singleton().inferredValue()) {
                    m_graph.watchpoints().addLazily(m_graph, executable);
                    return weakJSConstant(function);
                }
            }
            return addToGraph(GetCallee);
        }
        
        return getDirect(m_inlineStackTop->remapOperand(operand));
    }
    
    enum SetMode {
        // A normal set which follows a two-phase commit that spans code origins. During
        // the current code origin it issues a MovHint, and at the start of the next
        // code origin there will be a SetLocal. If the local needs flushing, the second
        // SetLocal will be preceded with a Flush.
        NormalSet,
        
        // A set where the SetLocal happens immediately and there is still a Flush. This
        // is relevant when assigning to a local in tricky situations for the delayed
        // SetLocal logic but where we know that we have not performed any side effects
        // within this code origin. This is a safe replacement for NormalSet anytime we
        // know that we have not yet performed side effects in this code origin.
        ImmediateSetWithFlush,
        
        // A set where the SetLocal happens immediately and we do not Flush it even if
        // this is a local that is marked as needing it. This is relevant when
        // initializing locals at the top of a function.
        ImmediateNakedSet
    };

    Node* setDirect(Operand operand, Node* value, SetMode setMode = NormalSet)
    {
        addToGraph(MovHint, OpInfo(operand), value);

        // We can't exit anymore because our OSR exit state has changed.
        m_exitOK = false;

        DelayedSetLocal delayed(currentCodeOrigin(), operand, value, setMode);
        
        if (setMode == NormalSet) {
            m_setLocalQueue.append(delayed);
            return nullptr;
        }
        
        return delayed.execute(this);
    }

    void processSetLocalQueue()
    {
        for (unsigned i = 0; i < m_setLocalQueue.size(); ++i)
            m_setLocalQueue[i].execute(this);
        m_setLocalQueue.shrink(0);
    }

    Node* set(Operand operand, Node* value, SetMode setMode = NormalSet)
    {
        return setDirect(m_inlineStackTop->remapOperand(operand), value, setMode);
    }
    
    Node* injectLazyOperandSpeculation(Node* node)
    {
        ASSERT(node->op() == GetLocal);
        ASSERT(node->origin.semantic.bytecodeIndex() == m_currentIndex);
        LazyOperandValueProfileKey key(m_currentIndex, node->operand());
        SpeculatedType prediction = m_inlineStackTop->m_lazyOperands.prediction(key);
        node->variableAccessData()->predict(prediction);
        return node;
    }

    // Used in implementing get/set, above, where the operand is a local variable.
    Node* getLocalOrTmp(Operand operand)
    {
        ASSERT(operand.isTmp() || operand.isLocal());
        Node*& node = m_currentBlock->variablesAtTail.operand(operand);
        
        // This has two goals: 1) link together variable access datas, and 2)
        // try to avoid creating redundant GetLocals. (1) is required for
        // correctness - no other phase will ensure that block-local variable
        // access data unification is done correctly. (2) is purely opportunistic
        // and is meant as an compile-time optimization only.
        
        VariableAccessData* variable;
        
        if (node) {
            variable = node->variableAccessData();
            
            switch (node->op()) {
            case GetLocal:
                return node;
            case SetLocal:
                return node->child1().node();
            default:
                break;
            }
        } else
            variable = newVariableAccessData(operand);
        
        node = injectLazyOperandSpeculation(addToGraph(GetLocal, OpInfo(variable)));
        return node;
    }
    Node* setLocalOrTmp(const CodeOrigin& semanticOrigin, Operand operand, Node* value, SetMode setMode = NormalSet)
    {
        ASSERT(operand.isTmp() || operand.isLocal());
        SetForScope originChange(m_currentSemanticOrigin, semanticOrigin);

        if (operand.isTmp() && static_cast<unsigned>(operand.value()) >= m_numTmps) {
            if (inlineCallFrame())
                dataLogLn(*inlineCallFrame());
            dataLogLn("Bad operand: ", operand, " but current number of tmps is: ", m_numTmps, " code block has: ", m_profiledBlock->numTmps(), " tmps.");
            CRASH();
        }

        if (setMode != ImmediateNakedSet && !operand.isTmp()) {
            VirtualRegister reg = operand.virtualRegister();
            ArgumentPosition* argumentPosition = findArgumentPositionForLocal(reg);
            if (argumentPosition)
                flushDirect(operand, argumentPosition);
            else if (m_graph.needsScopeRegister() && reg == m_codeBlock->scopeRegister())
                flush(operand);
        }

        VariableAccessData* variableAccessData = newVariableAccessData(operand);
        variableAccessData->mergeStructureCheckHoistingFailed(
            m_inlineStackTop->m_exitProfile.hasExitSite(semanticOrigin.bytecodeIndex(), BadCache));
        variableAccessData->mergeCheckArrayHoistingFailed(
            m_inlineStackTop->m_exitProfile.hasExitSite(semanticOrigin.bytecodeIndex(), BadIndexingType));
        Node* node = addToGraph(SetLocal, OpInfo(variableAccessData), value);
        m_currentBlock->variablesAtTail.operand(operand) = node;
        return node;
    }

    // Used in implementing get/set, above, where the operand is an argument.
    Node* getArgument(VirtualRegister operand)
    {
        unsigned argument = operand.toArgument();
        ASSERT(argument < m_numArguments);
        
        Node* node = m_currentBlock->variablesAtTail.argument(argument);

        VariableAccessData* variable;
        
        if (node) {
            variable = node->variableAccessData();
            
            switch (node->op()) {
            case GetLocal:
                return node;
            case SetLocal:
                return node->child1().node();
            default:
                break;
            }
        } else
            variable = newVariableAccessData(operand);
        
        node = injectLazyOperandSpeculation(addToGraph(GetLocal, OpInfo(variable)));
        m_currentBlock->variablesAtTail.argument(argument) = node;
        return node;
    }
    Node* setArgument(const CodeOrigin& semanticOrigin, Operand operand, Node* value, SetMode setMode = NormalSet)
    {
        SetForScope originChange(m_currentSemanticOrigin, semanticOrigin);

        VirtualRegister reg = operand.virtualRegister();
        unsigned argument = reg.toArgument();
        ASSERT(argument < m_numArguments);
        
        VariableAccessData* variableAccessData = newVariableAccessData(reg);

        // Always flush arguments, except for 'this'. If 'this' is created by us,
        // then make sure that it's never unboxed.
        if (argument) {
            if (setMode != ImmediateNakedSet)
                flushDirect(reg);
        } else if (!argument) {
            if (setMode != ImmediateNakedSet)
                phantomLocalDirect(reg);
        }
        
        if (!argument && m_codeBlock->specializationKind() == CodeSpecializationKind::CodeForConstruct)
            variableAccessData->mergeShouldNeverUnbox(true);
        
        variableAccessData->mergeStructureCheckHoistingFailed(
            m_inlineStackTop->m_exitProfile.hasExitSite(semanticOrigin.bytecodeIndex(), BadCache));
        variableAccessData->mergeCheckArrayHoistingFailed(
            m_inlineStackTop->m_exitProfile.hasExitSite(semanticOrigin.bytecodeIndex(), BadIndexingType));
        Node* node = addToGraph(SetLocal, OpInfo(variableAccessData), value);
        m_currentBlock->variablesAtTail.argument(argument) = node;
        return node;
    }
    
    NODELETE ArgumentPosition* findArgumentPositionForArgument(int argument)
    {
        InlineStackEntry* stack = m_inlineStackTop;
        while (stack->m_inlineCallFrame)
            stack = stack->m_caller;
        return stack->m_argumentPositions[argument];
    }
    
    NODELETE ArgumentPosition* findArgumentPositionForLocal(VirtualRegister operand)
    {
        for (InlineStackEntry* stack = m_inlineStackTop; ; stack = stack->m_caller) {
            InlineCallFrame* inlineCallFrame = stack->m_inlineCallFrame;
            if (!inlineCallFrame)
                break;
            if (operand.offset() < static_cast<int>(inlineCallFrame->stackOffset + CallFrame::headerSizeInRegisters))
                continue;
            if (operand.offset() >= static_cast<int>(inlineCallFrame->stackOffset + CallFrame::thisArgumentOffset() + inlineCallFrame->m_argumentsWithFixup.size()))
                continue;
            int argument = VirtualRegister(operand.offset() - inlineCallFrame->stackOffset).toArgument();
            return stack->m_argumentPositions[argument];
        }
        return nullptr;
    }
    
    NODELETE ArgumentPosition* findArgumentPosition(Operand operand)
    {
        if (operand.isTmp())
            return nullptr;
        if (operand.isArgument())
            return findArgumentPositionForArgument(operand.toArgument());
        return findArgumentPositionForLocal(operand.virtualRegister());
    }

    template<typename AddFlushDirectFunc>
    void flushImpl(InlineCallFrame* inlineCallFrame, NOESCAPE const AddFlushDirectFunc& addFlushDirect)
    {
        int numArguments;
        if (inlineCallFrame) {
            ASSERT(!m_graph.hasDebuggerEnabled());
            numArguments = inlineCallFrame->m_argumentsWithFixup.size();
            if (inlineCallFrame->isClosureCall)
                addFlushDirect(inlineCallFrame, remapOperand(inlineCallFrame, CallFrameSlot::callee));
            if (inlineCallFrame->isVarargs())
                addFlushDirect(inlineCallFrame, remapOperand(inlineCallFrame, CallFrameSlot::argumentCountIncludingThis));
        } else
            numArguments = m_graph.baselineCodeBlockFor(inlineCallFrame)->numParameters();

        for (unsigned argument = numArguments; argument--;)
            addFlushDirect(inlineCallFrame, remapOperand(inlineCallFrame, virtualRegisterForArgumentIncludingThis(argument)));

        if (m_graph.needsScopeRegister())
            addFlushDirect(nullptr, m_graph.m_codeBlock->scopeRegister());
    }

    template<typename AddFlushDirectFunc, typename AddPhantomLocalDirectFunc>
    void flushForTerminalImpl(CodeOrigin origin, NOESCAPE const AddFlushDirectFunc& addFlushDirect, NOESCAPE const AddPhantomLocalDirectFunc& addPhantomLocalDirect)
    {
        bool isCallerOrigin = false;
        origin.walkUpInlineStack(
            [&] (CodeOrigin origin) {
                BytecodeIndex bytecodeIndex = origin.bytecodeIndex();
                InlineCallFrame* inlineCallFrame = origin.inlineCallFrame();
                flushImpl(inlineCallFrame, addFlushDirect);

                CodeBlock* codeBlock = m_graph.baselineCodeBlockFor(inlineCallFrame);
                FullBytecodeLiveness& fullLiveness = m_graph.livenessFor(codeBlock);
                // Note: We don't need to handle tmps here because tmps are not required to be flushed to the stack.
                const auto& livenessAtBytecode = fullLiveness.getLiveness(bytecodeIndex, m_graph.appropriateLivenessCalculationPoint(origin, isCallerOrigin));
                for (unsigned local = codeBlock->numCalleeLocals(); local--;) {
                    if (livenessAtBytecode[local])
                        addPhantomLocalDirect(inlineCallFrame, remapOperand(inlineCallFrame, virtualRegisterForLocal(local)));
                }
                if (bytecodeIndex.checkpoint()) {
                    ASSERT(codeBlock->numTmps());
                    auto liveTmps = tmpLivenessForCheckpoint(*codeBlock, bytecodeIndex);
                    liveTmps.forEachSetBit([&](size_t tmp) {
                        addPhantomLocalDirect(inlineCallFrame, remapOperand(inlineCallFrame, Operand::tmp(tmp)));
                    });
                }
                isCallerOrigin = true;
            });
    }

    void flush(Operand operand)
    {
        flushDirect(m_inlineStackTop->remapOperand(operand));
    }
    
    void flushDirect(Operand operand)
    {
        flushDirect(operand, findArgumentPosition(operand));
    }

    void flushDirect(Operand operand, ArgumentPosition* argumentPosition)
    {
        addFlushOrPhantomLocal<Flush>(operand, argumentPosition);
    }

    template<NodeType nodeType>
    void addFlushOrPhantomLocal(Operand operand, ArgumentPosition* argumentPosition)
    {
        ASSERT(!operand.isConstant());
        
        Node*& node = m_currentBlock->variablesAtTail.operand(operand);
        
        VariableAccessData* variable;
        
        if (node)
            variable = node->variableAccessData();
        else
            variable = newVariableAccessData(operand);
        
        node = addToGraph(nodeType, OpInfo(variable));
        if (argumentPosition)
            argumentPosition->addVariable(variable);
    }

    void phantomLocalDirect(Operand operand)
    {
        addFlushOrPhantomLocal<PhantomLocal>(operand, findArgumentPosition(operand));
    }

    void flush(InlineStackEntry* inlineStackEntry)
    {
        auto addFlushDirect = [&] (InlineCallFrame*, Operand operand) { flushDirect(operand); };
        flushImpl(inlineStackEntry->m_inlineCallFrame, addFlushDirect);
    }

    void flushForTerminal()
    {
        auto addFlushDirect = [&] (InlineCallFrame*, Operand operand) { flushDirect(operand); };
        auto addPhantomLocalDirect = [&] (InlineCallFrame*, Operand operand) { phantomLocalDirect(operand); };
        flushForTerminalImpl(currentCodeOrigin(), addFlushDirect, addPhantomLocalDirect);
    }

    void flushForReturn()
    {
        flush(m_inlineStackTop);
    }
    
    void flushIfTerminal(SwitchData& data)
    {
        if (data.fallThrough.bytecodeIndex() > m_currentIndex.offset())
            return;
        
        for (unsigned i = data.cases.size(); i--;) {
            if (data.cases[i].target.bytecodeIndex() > m_currentIndex.offset())
                return;
        }
        
        flushForTerminal();
    }

    void keepUsesOfCurrentInstructionAlive(const JSInstruction* currentInstruction, Checkpoint checkpoint)
    {
        // This function is useful only when the instruction creates a graph in DFG (instead of sequence of nodes).
        // We have phantom insertion phase to keep uses of instructions alive properly. But that analysis has strong assumption
        // that one instruction cannot create a graph. As a result, the phase does block local analysis, and if the local is not used on that basic block,
        // we do not insert phantoms. Let's see
        //
        // Block #0
        //     @0 GetLocal(local0)
        //     @1 Use(@0)
        //     @2 Jump(#1)
        // Block #1
        //     @3 ForceOSRExit
        //
        // In #1, we do not know that local0 needs to be kept alive even if local0 is alive in bytecode. And phantom insertion phase cannot insert phantoms
        // to keep them alive since local0 operand in #1 is not filled.
        // This helper function automatically inserts uses based on the current checkpoint. So we can use this in the prologue of #1.
        //
        // Block #0
        //     @0 GetLocal(local0)
        //     @1 Use(@0)
        //     @2 Jump(#1)
        // Block #1
        //     @3 GetLocal(local0)
        //     @4 ForceOSRExit
        //
        //  Then phatom insertion phase will see operand for local0 is filled in #1, and appropriately insert Phantom into #1 too.
        computeUsesForBytecodeIndex(m_inlineStackTop->m_profiledBlock, currentInstruction, checkpoint, [&](VirtualRegister operand) {
            get(operand);
        });
    }

    Node* jsConstant(FrozenValue* constantValue)
    {
        return addToGraph(JSConstant, OpInfo(constantValue));
    }

    // Assumes that the constant should be strongly marked.
    Node* jsConstant(JSValue constantValue)
    {
        return jsConstant(m_graph.freezeStrong(constantValue));
    }

    Node* weakJSConstant(JSValue constantValue)
    {
        return jsConstant(m_graph.freeze(constantValue));
    }

    NODELETE InlineCallFrame* inlineCallFrame()
    {
        return m_inlineStackTop->m_inlineCallFrame;
    }

    NODELETE bool allInlineFramesAreTailCalls()
    {
        return !inlineCallFrame() || !inlineCallFrame()->getCallerSkippingTailCalls();
    }

    CodeOrigin currentCodeOrigin()
    {
        return CodeOrigin(m_currentIndex, inlineCallFrame());
    }

    NodeOrigin currentNodeOrigin()
    {
        CodeOrigin semantic = m_currentSemanticOrigin.isSet() ? m_currentSemanticOrigin : currentCodeOrigin();
        CodeOrigin forExit = m_currentExitOrigin.isSet() ? m_currentExitOrigin : currentCodeOrigin();

        return NodeOrigin(WTF::move(semantic), WTF::move(forExit), m_exitOK);
    }
    
    BranchData* branchData(unsigned taken, unsigned notTaken)
    {
        // We assume that branches originating from bytecode always have a fall-through. We
        // use this assumption to avoid checking for the creation of terminal blocks.
        ASSERT((taken > m_currentIndex.offset()) || (notTaken > m_currentIndex.offset()));
        BranchData* data = m_graph.m_branchData.add();
        *data = BranchData::withBytecodeIndices(taken, notTaken);
        return data;
    }
    
    Node* addToGraph(Node* node)
    {
        VERBOSE_LOG("        appended ", node, " ", Graph::opName(node->op()), "\n");

        m_hasAnyForceOSRExits |= (node->op() == ForceOSRExit);

        m_currentBlock->append(node);
        if (clobbersExitState(m_graph, node))
            m_exitOK = false;
        return node;
    }
    
    Node* addToGraph(NodeType op, Node* child1 = nullptr, Node* child2 = nullptr, Node* child3 = nullptr)
    {
        Node* result = m_graph.addNode(
            op, currentNodeOrigin(), Edge(child1), Edge(child2),
            Edge(child3));
        return addToGraph(result);
    }
    Node* addToGraph(NodeType op, Edge child1, Edge child2 = Edge(), Edge child3 = Edge())
    {
        Node* result = m_graph.addNode(
            op, currentNodeOrigin(), child1, child2, child3);
        return addToGraph(result);
    }
    Node* addToGraph(NodeType op, OpInfo info, Node* child1 = nullptr, Node* child2 = nullptr, Node* child3 = nullptr)
    {
        Node* result = m_graph.addNode(
            op, currentNodeOrigin(), info, Edge(child1), Edge(child2),
            Edge(child3));
        return addToGraph(result);
    }
    Node* addToGraph(NodeType op, OpInfo info, Edge child1, Edge child2 = Edge(), Edge child3 = Edge())
    {
        Node* result = m_graph.addNode(op, currentNodeOrigin(), info, child1, child2, child3);
        return addToGraph(result);
    }
    Node* addToGraph(NodeType op, OpInfo info1, OpInfo info2, Node* child1 = nullptr, Node* child2 = nullptr, Node* child3 = nullptr)
    {
        Node* result = m_graph.addNode(
            op, currentNodeOrigin(), info1, info2,
            Edge(child1), Edge(child2), Edge(child3));
        return addToGraph(result);
    }
    Node* addToGraph(NodeType op, Operand operand, Node* child1)
    {
        ASSERT(op == MovHint);
        return addToGraph(op, OpInfo(operand.kind()), OpInfo(operand.value()), child1);
    }
    Node* addToGraph(NodeType op, OpInfo info1, OpInfo info2, Edge child1, Edge child2 = Edge(), Edge child3 = Edge())
    {
        Node* result = m_graph.addNode(
            op, currentNodeOrigin(), info1, info2, child1, child2, child3);
        return addToGraph(result);
    }
    
    Node* addToGraph(Node::VarArgTag, NodeType op, OpInfo info1, OpInfo info2 = OpInfo())
    {
        Node* result = m_graph.addNode(
            Node::VarArg, op, currentNodeOrigin(), info1, info2,
            m_graph.m_varArgChildren.size() - m_numPassedVarArgs, m_numPassedVarArgs);
        addToGraph(result);
        
        m_numPassedVarArgs = 0;
        
        return result;
    }
    
    void addVarArgChild(Node* child)
    {
        m_graph.m_varArgChildren.append(Edge(child));
        m_numPassedVarArgs++;
    }

    void addVarArgChild(Edge child)
    {
        m_graph.m_varArgChildren.append(child);
        m_numPassedVarArgs++;
    }
    
    Node* addCallWithoutSettingResult(
        NodeType op, OpInfo opInfo, Node* callee, int argCount, int registerOffset,
        OpInfo prediction, Node* thisValueForEval = nullptr, Node* scopeForEval = nullptr)
    {
        addVarArgChild(callee);
        size_t parameterSlots = Graph::parameterSlotsForArgCount(argCount);

        if (parameterSlots > m_parameterSlots)
            m_parameterSlots = parameterSlots;

        for (int i = 0; i < argCount; ++i)
            addVarArgChild(get(virtualRegisterForArgumentIncludingThis(i, registerOffset)));
        if (op == CallDirectEval) {
            addVarArgChild(Edge(thisValueForEval));
            addVarArgChild(Edge(scopeForEval, KnownCellUse));
        }

        return addToGraph(Node::VarArg, op, opInfo, prediction);
    }
    
    Node* addCall(
        Operand result, NodeType op, OpInfo opInfo, Node* callee, int argCount, int registerOffset,
        SpeculatedType prediction, Node* thisValueForEval = nullptr, Node* scopeForEval = nullptr)
    {
        if (op == TailCall) {
            if (allInlineFramesAreTailCalls())
                return addCallWithoutSettingResult(op, opInfo, callee, argCount, registerOffset, OpInfo());
            op = TailCallInlinedCaller;
        }


        Node* call = addCallWithoutSettingResult(op, opInfo, callee, argCount, registerOffset, OpInfo(prediction), thisValueForEval, scopeForEval);
        if (result.isValid())
            set(result, call);
        return call;
    }
    
    Node* cellConstantWithStructureCheck(JSCell* object, Structure* structure)
    {
        // FIXME: This should route to emitPropertyCheck, not the other way around. But currently,
        // this gets no profit from using emitPropertyCheck() since we'll non-adaptively watch the
        // object's structure as soon as we make it a weakJSCosntant.
        Node* objectNode = weakJSConstant(object);
        addToGraph(CheckStructure, OpInfo(m_graph.addStructureSet(structure)), objectNode);
        return objectNode;
    }
    
    SpeculatedType fuzzPrediction(CodeBlock* codeBlock, const CodeOrigin& codeOrigin, SpeculatedType prediction)
    {
        auto* fuzzerAgent = m_vm->fuzzerAgent();
        if (fuzzerAgent) [[unlikely]]
            return fuzzerAgent->getPrediction(codeBlock, codeOrigin, prediction) & SpecBytecodeTop;
        return prediction;
    }

    // ResolvedClosureVar is not used normally. It is very special internal ResolveType, mainly used for generators and private fields.
    // In these variables and in the slots op_restore_generator_locals reads, it can happen that we use JSEmpty (which becomes a TDZ error in normal ClosureVar).
    // And this JSEmpty is still legit. The problem is that ValueProfile never tells about JSEmpty since it sees no value is stored when JSEmpty
    // is stored. We workaround this very special internal use case by explicitly setting SpecEmpty when ValueProfile tells this is SpecNone.
    static SpeculatedType resolvedClosureVarPrediction(SpeculatedType prediction)
    {
        return prediction == SpecNone ? SpecEmpty : prediction;
    }

    SpeculatedType getPredictionWithoutOSRExit(BytecodeIndex bytecodeIndex)
    {
        auto getValueProfilePredictionFromForCodeBlockAndBytecodeOffset = [&] (InlineStackEntry* inlineStackEntry, const CodeOrigin& codeOrigin)
        {
            CodeBlock* codeBlock = inlineStackEntry->m_profiledBlock;
            // If this instruction is derived from op_call_ignore_result, then we do not need to care about the result's prediction.
            // Let's just return SpecFullTop to avoid SpecNone related ForceOSRExit.
            auto instruction = codeBlock->instructions().at(codeOrigin.bytecodeIndex().offset());
            OpcodeID opcodeID = instruction->opcodeID();
            if (opcodeID == op_call_ignore_result)
                return SpecFullTop;

            JSValue* specFailValue = inlineStackEntry->m_specFailValueProfileBuckets.get(codeOrigin.bytecodeIndex());
            SpeculatedType prediction = codeBlock->valueProfilePredictionForBytecodeIndex(codeOrigin.bytecodeIndex(), specFailValue);
            return fuzzPrediction(codeBlock, codeOrigin, prediction);
        };

        SpeculatedType prediction = getValueProfilePredictionFromForCodeBlockAndBytecodeOffset(m_inlineStackTop, CodeOrigin(bytecodeIndex, inlineCallFrame()));
        if (prediction != SpecNone)
            return prediction;

        // If we have no information about the values this
        // node generates, we check if by any chance it is
        // a tail call opcode. In that case, we walk up the
        // inline frames to find a call higher in the call
        // chain and use its prediction. If we only have
        // inlined tail call frames, we use SpecFullTop
        // to avoid a spurious OSR exit.
        auto instruction = m_inlineStackTop->m_profiledBlock->instructions().at(bytecodeIndex.offset());
        OpcodeID opcodeID = instruction->opcodeID();

        switch (opcodeID) {
        case op_tail_call:
        case op_tail_call_varargs: {
            // Things should be more permissive to us returning BOTTOM instead of TOP here.
            // Currently, this will cause us to Force OSR exit. This is bad because returning
            // TOP will cause anything that transitively touches this speculated type to
            // also become TOP during prediction propagation.
            // https://bugs.webkit.org/show_bug.cgi?id=164337
            if (!inlineCallFrame())
                return SpecFullTop;

            InlineCallFrame::Kind callerCallKind;
            CodeOrigin* codeOrigin = inlineCallFrame()->getCallerSkippingTailCalls(&callerCallKind);
            if (!codeOrigin)
                return SpecFullTop;

            switch (callerCallKind) {
            case InlineCallFrame::SetterCall:
            case InlineCallFrame::ProxyObjectStoreCall:
            case InlineCallFrame::ProxyObjectInCall:
            case InlineCallFrame::ArraySortComparatorCall:
                return SpecFullTop;
            default:
                break;
            }

            InlineStackEntry* stack = m_inlineStackTop;
            while (stack->m_inlineCallFrame != codeOrigin->inlineCallFrame())
                stack = stack->m_caller;

            return getValueProfilePredictionFromForCodeBlockAndBytecodeOffset(stack, *codeOrigin);
        }

        default:
            return SpecNone;
        }

        RELEASE_ASSERT_NOT_REACHED();
        return SpecNone;
    }

    SpeculatedType getPrediction(BytecodeIndex bytecodeIndex)
    {
        SpeculatedType prediction = getPredictionWithoutOSRExit(bytecodeIndex);

        if (prediction == SpecNone) {
            // We have no information about what values this node generates. Give up
            // on executing this code, since we're likely to do more damage than good.
            addToGraph(ForceOSRExit);
        }
        
        return prediction;
    }
    
    SpeculatedType getPredictionWithoutOSRExit()
    {
        return getPredictionWithoutOSRExit(m_currentIndex);
    }
    
    SpeculatedType getPrediction()
    {
        return getPrediction(m_currentIndex);
    }

    ArrayMode getArrayMode(Array::Action action)
    {
        CodeBlock* codeBlock = m_inlineStackTop->m_profiledBlock;
        ArrayProfile* profile = codeBlock->getArrayProfile(codeBlock->bytecodeIndex(m_currentInstruction));
        if (!profile)
            return { };
        return getArrayMode(*profile, action);
    }

    ArrayMode getArrayMode(ArrayProfile& liveProfile, Array::Action action)
    {
        liveProfile.computeUpdatedPrediction(m_inlineStackTop->m_profiledBlock);
        ArrayProfile profile = liveProfile;
        return ArrayMode::fromObserved(profile, action, profile.outOfBounds());
    }

    bool profiledArrayMayBeRegExpMatchesArray()
    {
        CodeBlock* codeBlock = m_inlineStackTop->m_profiledBlock;
        ArrayProfile* profile = codeBlock->getArrayProfile(codeBlock->bytecodeIndex(m_currentInstruction));
        if (!profile)
            return false;
        return profile->mayBeRegExpMatchesArray();
    }

    Node* makeSafe(Node* node)
    {
        if (m_inlineStackTop->m_exitProfile.hasExitSite(m_currentIndex, Overflow))
            node->mergeFlags(NodeMayOverflowInt32InDFG);
        if (m_inlineStackTop->m_exitProfile.hasExitSite(m_currentIndex, NegativeZero))
            node->mergeFlags(NodeMayNegZeroInDFG);
        
        if (!isX86() && (node->op() == ArithMod || node->op() == ValueMod))
            return node;

        switch (node->op()) {
        case ArithAdd:
        case ArithSub:
        case ValueSub:
        case ValueAdd:
        case ArithBitAnd:
        case ValueBitAnd:
        case ArithBitOr:
        case ValueBitOr:
        case ArithBitXor:
        case ValueBitXor:
        case ArithBitRShift:
        case ValueBitRShift:
        case ArithBitLShift:
        case ValueBitLShift: {
            ObservedResults observed;
            if (BinaryArithProfile* arithProfile = m_inlineStackTop->m_profiledBlock->binaryArithProfileForBytecodeIndex(m_currentIndex))
                observed = arithProfile->observedResults();
            else if (UnaryArithProfile* arithProfile = m_inlineStackTop->m_profiledBlock->unaryArithProfileForBytecodeIndex(m_currentIndex)) {
                // Happens for OpInc/OpDec
                observed = arithProfile->observedResults();
            } else
                break;

            if (observed.didObserveDouble())
                node->mergeFlags(NodeMayHaveDoubleResult);
            if (observed.didObserveNonNumeric())
                node->mergeFlags(NodeMayHaveNonNumericResult);
            if (observed.didObserveInt32Overflow())
                node->mergeFlags(NodeMayOverflowInt32InBaseline);
            if (observed.didObserveHeapBigInt())
                node->mergeFlags(NodeMayHaveHeapBigIntResult);
            break;
        }
        case ArithBitURShift:
        case ValueBitURShift: {
            // URShift >>> does not accept BigInt.
            ObservedResults observed;
            if (BinaryArithProfile* arithProfile = m_inlineStackTop->m_profiledBlock->binaryArithProfileForBytecodeIndex(m_currentIndex))
                observed = arithProfile->observedResults();
            else if (UnaryArithProfile* arithProfile = m_inlineStackTop->m_profiledBlock->unaryArithProfileForBytecodeIndex(m_currentIndex)) {
                // Happens for OpInc/OpDec
                observed = arithProfile->observedResults();
            } else
                break;

            if (observed.didObserveDouble())
                node->mergeFlags(NodeMayHaveDoubleResult);
            if (observed.didObserveNonNumeric())
                node->mergeFlags(NodeMayHaveNonNumericResult);
            break;
        }
        case ValueMul:
        case ArithMul: {
            BinaryArithProfile* arithProfile = m_inlineStackTop->m_profiledBlock->binaryArithProfileForBytecodeIndex(m_currentIndex);
            if (!arithProfile)
                break;
            if (arithProfile->didObserveInt52Overflow())
                node->mergeFlags(NodeMayOverflowInt52);
            if (arithProfile->didObserveInt32Overflow() || m_inlineStackTop->m_exitProfile.hasExitSite(m_currentIndex, Overflow))
                node->mergeFlags(NodeMayOverflowInt32InBaseline);
            if (arithProfile->didObserveNegZeroDouble() || m_inlineStackTop->m_exitProfile.hasExitSite(m_currentIndex, NegativeZero))
                node->mergeFlags(NodeMayNegZeroInBaseline);
            if (arithProfile->didObserveDouble())
                node->mergeFlags(NodeMayHaveDoubleResult);
            if (arithProfile->didObserveNonNumeric())
                node->mergeFlags(NodeMayHaveNonNumericResult);
            if (arithProfile->didObserveHeapBigInt())
                node->mergeFlags(NodeMayHaveHeapBigIntResult);
            break;
        }
        case ValueNegate:
        case ArithNegate:
        case ValueBitNot:
        case ArithBitNot:
        case Inc:
        case Dec:
        case ToNumber:
        case ToNumeric: {
            UnaryArithProfile* arithProfile = m_inlineStackTop->m_profiledBlock->unaryArithProfileForBytecodeIndex(m_currentIndex);
            if (!arithProfile)
                break;
            if (arithProfile->argObservedType().sawNumber() || arithProfile->didObserveDouble())
                node->mergeFlags(NodeMayHaveDoubleResult);
            if (arithProfile->didObserveNegZeroDouble() || m_inlineStackTop->m_exitProfile.hasExitSite(m_currentIndex, NegativeZero))
                node->mergeFlags(NodeMayNegZeroInBaseline);
            if (arithProfile->didObserveInt32Overflow() || m_inlineStackTop->m_exitProfile.hasExitSite(m_currentIndex, Overflow))
                node->mergeFlags(NodeMayOverflowInt32InBaseline);
            if (arithProfile->didObserveNonNumeric())
                node->mergeFlags(NodeMayHaveNonNumericResult);
            if (arithProfile->didObserveHeapBigInt())
                node->mergeFlags(NodeMayHaveHeapBigIntResult);
            break;
        }

        case UInt32ToNumber: {
            UnaryArithProfile* arithProfile = m_inlineStackTop->m_profiledBlock->unaryArithProfileForBytecodeIndex(m_currentIndex);
            if (!arithProfile)
                break;
            if (arithProfile->didObserveInt32Overflow() || m_inlineStackTop->m_exitProfile.hasExitSite(m_currentIndex, Overflow))
                node->mergeFlags(NodeMayOverflowInt32InBaseline);
            break;
        }

        default:
            break;
        }
        
        return node;
    }
    
    Node* makeDivSafe(Node* node)
    {
        ASSERT(node->op() == ArithDiv || node->op() == ValueDiv);
        
        if (m_inlineStackTop->m_exitProfile.hasExitSite(m_currentIndex, Overflow))
            node->mergeFlags(NodeMayOverflowInt32InDFG);
        if (m_inlineStackTop->m_exitProfile.hasExitSite(m_currentIndex, NegativeZero))
            node->mergeFlags(NodeMayNegZeroInDFG);
        
        // The main slow case counter for op_div in the old JIT counts only when
        // the operands are not numbers. We don't care about that since we already
        // have speculations in place that take care of that separately. We only
        // care about when the outcome of the division is not an integer, which
        // is what the special fast case counter tells us.
        
        if (!m_inlineStackTop->m_profiledBlock->couldTakeSpecialArithFastCase(m_currentIndex))
            return node;
        
        // FIXME: It might be possible to make this more granular.
        node->mergeFlags(NodeMayOverflowInt32InBaseline | NodeMayNegZeroInBaseline);

        BinaryArithProfile* arithProfile = m_inlineStackTop->m_profiledBlock->binaryArithProfileForBytecodeIndex(m_currentIndex);

        if (arithProfile->didObserveHeapBigInt())
            node->mergeFlags(NodeMayHaveHeapBigIntResult);

        return node;
    }
    
    NODELETE void noticeArgumentsUse()
    {
        // All of the arguments in this function need to be formatted as JSValues because we will
        // load from them in a random-access fashion and we don't want to have to switch on
        // format.
        
        for (ArgumentPosition* argument : m_inlineStackTop->m_argumentPositions)
            argument->mergeShouldNeverUnbox(true);
    }

    bool needsDynamicLookup(ResolveType, OpcodeID);

    void pruneUnreachableNodes();

    VM* const m_vm;
    CodeBlock* const m_codeBlock;
    CodeBlock* const m_profiledBlock;
    Graph& m_graph;

    // The current block being generated.
    BasicBlock* m_currentBlock;
    // The bytecode index of the current instruction being generated.
    BytecodeIndex m_currentIndex;
    // The semantic origin of the current node if different from the current Index.
    CodeOrigin m_currentSemanticOrigin;
    // The exit origin of the current node if different from the current Index.
    CodeOrigin m_currentExitOrigin;
    // True if it's OK to OSR exit right now.
    bool m_exitOK { false };

    FrozenValue* const m_constantUndefined;
    FrozenValue* const m_constantNull;
    FrozenValue* const m_constantNaN;
    FrozenValue* const m_constantOne;
    Vector<Node*, 16> m_constants;

    HashMap<InlineCallFrame*, Vector<ArgumentPosition*>> m_inlineCallFrameToArgumentPositions;

    InliningPlan m_inliningPlan;

    // The number of arguments passed to the function.
    const unsigned m_numArguments;
    // The number of locals (vars + temporaries) used by the bytecode for the function.
    unsigned m_numLocals;
    // The max number of temps used for forwarding data to an OSR exit checkpoint.
    unsigned m_numTmps;
    // The number of slots (in units of sizeof(Register)) that we need to
    // preallocate for arguments to outgoing calls from this frame. This
    // number includes the CallFrame slots that we initialize for the callee
    // (but not the callee-initialized CallerFrame and ReturnPC slots).
    // This number is 0 if and only if this function is a leaf.
    unsigned m_parameterSlots;
    // The number of var args passed to the next var arg node.
    unsigned m_numPassedVarArgs;

    struct InlineStackEntry {
        ByteCodeParser* const m_byteCodeParser;
        
        CodeBlock* const m_codeBlock;
        CodeBlock* const m_profiledBlock;
        InlineCallFrame* m_inlineCallFrame;
        
        NODELETE ScriptExecutable* executable() { return m_codeBlock->ownerExecutable(); }
        
        QueryableExitProfile m_exitProfile;
        
        // Remapping of identifier and constant numbers from the code block being
        // inlined (inline callee) to the code block that we're inlining into
        // (the machine code block, which is the transitive, though not necessarily
        // direct, caller).
        Vector<unsigned> m_identifierRemap;
        Vector<unsigned> m_switchRemap;
        Vector<unsigned> m_stringSwitchRemap;
        
        // These are blocks whose terminal is a Jump, Branch or Switch, and whose target has not yet been linked.
        // Their terminal instead refers to a bytecode index, and the right BB can be found in m_blockLinkingTargets.
        Vector<BasicBlock*> m_unlinkedBlocks;
        
        // Potential block linking targets. Must be sorted by bytecodeBegin, and
        // cannot have two blocks that have the same bytecodeBegin.
        Vector<BasicBlock*> m_blockLinkingTargets;

        // Optional: a continuation block for returns to jump to. It is set by early returns if it does not exist.
        BasicBlock* m_continuationBlock;
        BasicBlock* m_entryBlockForRecursiveTailCall { nullptr };

        unsigned m_numPrivateTmps { 0 };

        Operand m_returnValue;
        
        // Speculations about variable types collected from the profiled code block,
        // which are based on OSR exit profiles that past DFG compilations of this
        // code block had gathered.
        LazyOperandValueProfileParser m_lazyOperands;

        HashMap<BytecodeIndex, JSValue*> m_specFailValueProfileBuckets;
        
        // The plan node this frame was inlined for, so that call sites inside it can be found
        // by descending the plan in step with the parse. Null when planning is off, or when the
        // survey never predicted the site this frame came from.
        const InliningPlan::Site* m_planSite { nullptr };
        ICStatusMap m_baselineMap;
        ICStatusContext m_optimizedContext;
        
        // Pointers to the argument position trackers for this slice of code.
        Vector<ArgumentPosition*> m_argumentPositions;

        // Indexed by bytecode offset. Computed on first use.
        std::optional<BitVector> m_iteratorOpensSavedAcrossSuspensions;

        InlineStackEntry* const m_caller;
        
        InlineStackEntry(
            ByteCodeParser*,
            CodeBlock*,
            CodeBlock* profiledBlock,
            JSFunction* callee, // Null if this is a closure call.
            Operand returnValue,
            VirtualRegister inlineCallFrameStart,
            int argumentCountIncludingThis,
            InlineCallFrame::Kind,
            BasicBlock* continuationBlock);
        
        ~InlineStackEntry();
        
        NODELETE Operand remapOperand(Operand operand) const
        {
            if (!m_inlineCallFrame)
                return operand;

            if (operand.isTmp())
                return Operand::tmp(operand.value() + m_inlineCallFrame->tmpOffset);
            
            ASSERT(!operand.virtualRegister().isConstant());

            return operand.virtualRegister() + m_inlineCallFrame->stackOffset;
        }
    };
    
    InlineStackEntry* m_inlineStackTop;
    
    ICStatusContextStack m_icContextStack;
    
    struct DelayedSetLocal {
        DelayedSetLocal() { }
        DelayedSetLocal(const CodeOrigin& origin, Operand operand, Node* value, SetMode setMode)
            : m_origin(origin)
            , m_operand(operand)
            , m_value(value)
            , m_setMode(setMode)
        {
            RELEASE_ASSERT(operand.isValid());
        }
        
        Node* execute(ByteCodeParser* parser)
        {
            if (m_operand.isArgument())
                return parser->setArgument(m_origin, m_operand, m_value, m_setMode);
            return parser->setLocalOrTmp(m_origin, m_operand, m_value, m_setMode);
        }

        CodeOrigin m_origin;
        Operand m_operand;
        Node* m_value { nullptr };
        SetMode m_setMode;
    };

    Vector<DelayedSetLocal, 2> m_setLocalQueue;

    const JSInstruction* m_currentInstruction;
    const bool m_hasDebuggerEnabled;
    bool m_hasAnyForceOSRExits { false };
};

BasicBlock* ByteCodeParser::allocateTargetableBlock(BytecodeIndex bytecodeIndex)
{
    ASSERT(bytecodeIndex);
    auto block = makeUnique<BasicBlock>(bytecodeIndex, m_numArguments, m_numLocals, m_numTmps, 1);
    BasicBlock* blockPtr = block.get();
    // m_blockLinkingTargets must always be sorted in increasing order of bytecodeBegin
    if (m_inlineStackTop->m_blockLinkingTargets.size())
        ASSERT(m_inlineStackTop->m_blockLinkingTargets.last()->bytecodeBegin.offset() < bytecodeIndex.offset());
    m_inlineStackTop->m_blockLinkingTargets.append(blockPtr);
    m_graph.appendBlock(WTF::move(block));
    return blockPtr;
}

BasicBlock* ByteCodeParser::allocateUntargetableBlock()
{
    auto block = makeUnique<BasicBlock>(BytecodeIndex(), m_numArguments, m_numLocals, m_numTmps, 1);
    BasicBlock* blockPtr = block.get();
    m_graph.appendBlock(WTF::move(block));
    VERBOSE_LOG("Adding new untargetable block: ", blockPtr->index(), "\n");
    return blockPtr;
}

void ByteCodeParser::makeBlockTargetable(BasicBlock* block, BytecodeIndex bytecodeIndex)
{
    RELEASE_ASSERT(!block->bytecodeBegin);
    block->bytecodeBegin = bytecodeIndex;
    // m_blockLinkingTargets must always be sorted in increasing order of bytecodeBegin
    if (m_inlineStackTop->m_blockLinkingTargets.size())
        ASSERT(m_inlineStackTop->m_blockLinkingTargets.last()->bytecodeBegin.offset() < bytecodeIndex.offset());
    m_inlineStackTop->m_blockLinkingTargets.append(block);
}

void ByteCodeParser::addJumpTo(BasicBlock* block)
{
    ASSERT(!m_currentBlock->terminal());
    Node* jumpNode = addToGraph(Jump);
    jumpNode->targetBlock() = block;
    m_currentBlock->didLink();
}

void ByteCodeParser::addJumpTo(unsigned bytecodeIndex)
{
    ASSERT(!m_currentBlock->terminal());
    addToGraph(Jump, OpInfo(bytecodeIndex));
    m_inlineStackTop->m_unlinkedBlocks.append(m_currentBlock);
}

auto ByteCodeParser::findFusedBranch(VirtualRegister condition, BytecodeIndex branchIndex, unsigned limit) -> std::optional<FusedBranch>
{
    if (branchIndex.offset() >= limit)
        return std::nullopt;
    CodeBlock* codeBlock = m_inlineStackTop->m_codeBlock;
    auto next = codeBlock->instructions().at(branchIndex);
    unsigned fallThrough = branchIndex.offset() + next->size();
    if (next->is<OpJtrue>() && next->as<OpJtrue>().m_condition == condition)
        return FusedBranch { branchIndex.offset() + jumpTargetForInstruction<OpJtrue>(codeBlock, next), fallThrough, fallThrough };
    if (next->is<OpJfalse>() && next->as<OpJfalse>().m_condition == condition)
        return FusedBranch { fallThrough, branchIndex.offset() + jumpTargetForInstruction<OpJfalse>(codeBlock, next), fallThrough };
    return std::nullopt;
}

void ByteCodeParser::addFusedBranch(const FusedBranch& fusedBranch, Node* condition)
{
    // The fused jump is never visited by the parse loop, so count it here.
    if (m_graph.compilation()) [[unlikely]] {
        addToGraph(CountExecution, OpInfo(m_graph.compilation()->executionCounterFor(
            Profiler::OriginStack(*m_vm->m_perBytecodeProfiler, m_codeBlock, currentCodeOrigin()))));
    }
    addToGraph(Branch, OpInfo(branchData(fusedBranch.taken, fusedBranch.notTaken)), condition);
    m_inlineStackTop->m_unlinkedBlocks.append(m_currentBlock);
}

template<typename CallOp>
ByteCodeParser::Terminality ByteCodeParser::handleCall(const JSInstruction* pc, NodeType op, CallMode callMode, BytecodeIndex osrExitIndex, Node* newTarget)
{
    auto bytecode = pc->as<CallOp>();
    Node* callTarget = get(calleeFor(bytecode, m_currentIndex.checkpoint()));
    int registerOffset = -static_cast<int>(stackOffsetInRegistersForCall(bytecode, m_currentIndex.checkpoint()));

    CallLinkStatus callLinkStatus = CallLinkStatus::computeFor(
        m_inlineStackTop->m_profiledBlock, currentCodeOrigin(),
        m_inlineStackTop->m_baselineMap, m_icContextStack);

    InlineCallFrame::Kind kind = InlineCallFrame::kindFor(callMode);
    ASSERT(osrExitIndex);

    return handleCall(destinationFor(bytecode, m_currentIndex.checkpoint(), JITType::DFGJIT), op, kind, osrExitIndex, callTarget,
        argumentCountIncludingThisFor(bytecode, m_currentIndex.checkpoint()), registerOffset, callLinkStatus, getPrediction(), newTarget);
}

void ByteCodeParser::refineStatically(CallLinkStatus& callLinkStatus, Node* callTarget)
{
    if (m_graph.m_plan.isUnlinked())
        return;

    if (callLinkStatus.canOptimize()) {
        if (callTarget->isCellConstant()) {
            callLinkStatus.setProvenConstantCallee(CallVariant(callTarget->asCell()));
            return;
        }

        // We know statically that callTarget came from NewFunction / NewGeneratorFunction /
        // NewAsyncFunction / NewAsyncGeneratorFunction — so its executable is a constant. But
        // we must still wait for the CallIC to actually populate, with exactly one observed
        // variant, before promoting to a closure-call inline. Speculating ahead of the IC
        // costs more than it saves.
        if (callTarget->isFunctionAllocation() && callLinkStatus.size() == 1)
            callLinkStatus.makeClosureCall();
    }
}

ByteCodeParser::Terminality ByteCodeParser::handleCall(
    Operand result, NodeType op, InlineCallFrame::Kind kind, BytecodeIndex osrExitIndex,
    Node* callTarget, int argumentCountIncludingThis, int registerOffset,
    CallLinkStatus callLinkStatus, SpeculatedType prediction, Node* newTarget, ECMAMode ecmaMode)
{
    ASSERT(registerOffset <= 0);

    refineStatically(callLinkStatus, callTarget);

    VERBOSE_LOG("    Handling call at ", currentCodeOrigin(), ": ", callLinkStatus, "\n");
    
    // If we have profiling information about this call, and it did not behave too polymorphically,
    // we may be able to inline it, or in the case of recursive tail calls turn it into a jump.
    if (callLinkStatus.canOptimize()) {
        addToGraph(FilterCallLinkStatus, OpInfo(m_graph.m_plan.recordedStatuses().addCallLinkStatus(currentCodeOrigin(), callLinkStatus)), callTarget);

        VirtualRegister thisArgument = virtualRegisterForArgumentIncludingThis(0, registerOffset);
        auto optimizationResult = handleInlining(callTarget, result, callLinkStatus, registerOffset, thisArgument, argumentCountIncludingThis, osrExitIndex, op, kind, prediction, newTarget, ecmaMode);
        switch (optimizationResult) {
        case CallOptimizationResult::OptimizedToJump:
            return Terminal;
        case CallOptimizationResult::Inlined:
        case CallOptimizationResult::InlinedTerminal:
            if (m_graph.compilation()) [[unlikely]]
                m_graph.compilation()->noticeInlinedCall();
            return optimizationResult == CallOptimizationResult::InlinedTerminal ? Terminal : NonTerminal;
        case CallOptimizationResult::DidNothing:
            break;
        }
    }
    
    if (kind == InlineCallFrame::SetterCall && ecmaMode.isStrict())
        addToGraph(CheckNotJSCast, OpInfo(NullSetterFunction::info()), callTarget);
    Node* callNode = addCall(result, op, OpInfo(), callTarget, argumentCountIncludingThis, registerOffset, prediction);
    ASSERT(callNode->op() != TailCallVarargs && callNode->op() != TailCallForwardVarargs);
    return callNode->op() == TailCall ? Terminal : NonTerminal;
}

template<typename CallOp>
ByteCodeParser::Terminality ByteCodeParser::handleVarargsCall(const JSInstruction* pc, NodeType op, CallMode callMode)
{
    auto bytecode = pc->as<CallOp>();
    int firstFreeReg = bytecode.m_firstFree.offset();
    int firstVarArgOffset = bytecode.m_firstVarArg;
    
    SpeculatedType prediction = getPrediction();
    
    Node* callTarget = get(bytecode.m_callee);
    
    CallLinkStatus callLinkStatus = CallLinkStatus::computeFor(
        m_inlineStackTop->m_profiledBlock, currentCodeOrigin(),
        m_inlineStackTop->m_baselineMap, m_icContextStack);
    refineStatically(callLinkStatus, callTarget);
    
    VERBOSE_LOG("    Varargs call link status at ", currentCodeOrigin(), ": ", callLinkStatus, "\n");
    
    if (callLinkStatus.canOptimize()) {
        addToGraph(FilterCallLinkStatus, OpInfo(m_graph.m_plan.recordedStatuses().addCallLinkStatus(currentCodeOrigin(), callLinkStatus)), callTarget);

        if (handleVarargsInlining(callTarget, bytecode.m_dst,
            callLinkStatus, firstFreeReg, bytecode.m_thisValue,
            firstVarArgOffset, op,
            InlineCallFrame::varargsKindFor(callMode),
            [&](LoadVarargsData* data, Operand argCountTmp) {
                Node* arguments = get(bytecode.m_arguments);
                setDirect(argCountTmp, addToGraph(VarargsLength, OpInfo(data), arguments));
                progressToNextCheckpoint();
                addToGraph(LoadVarargs, OpInfo(data), getLocalOrTmp(argCountTmp), arguments);
            })) {
            if (m_graph.compilation()) [[unlikely]]
                m_graph.compilation()->noticeInlinedCall();
            return NonTerminal;
        }
    }
    
    CallVarargsData* data = m_graph.m_callVarargsData.add();
    data->firstVarArgOffset = firstVarArgOffset;
    
    Node* thisChild = get(bytecode.m_thisValue);
    Node* argumentsChild = nullptr;
    if (op != TailCallForwardVarargs)
        argumentsChild = get(bytecode.m_arguments);

    if (op == TailCallVarargs || op == TailCallForwardVarargs) {
        if (allInlineFramesAreTailCalls()) {
            addToGraph(op, OpInfo(data), OpInfo(), callTarget, thisChild, argumentsChild);
            return Terminal;
        }
        op = op == TailCallVarargs ? TailCallVarargsInlinedCaller : TailCallForwardVarargsInlinedCaller;
    }

    Node* call = addToGraph(op, OpInfo(data), OpInfo(prediction), callTarget, thisChild, argumentsChild);
    if (bytecode.m_dst.isValid())
        set(bytecode.m_dst, call);
    return NonTerminal;
}

ByteCodeParser::Terminality ByteCodeParser::handleCallVarargsWithSpread(const JSInstruction* pc)
{
    auto bytecode = pc->as<OpCallVarargsWithSpread>();

    SpeculatedType prediction = getPrediction();
    Node* callTarget = get(bytecode.m_callee);
    Node* thisArg = get(bytecode.m_thisValue);

    CallLinkStatus callLinkStatus = CallLinkStatus::computeFor(
        m_inlineStackTop->m_profiledBlock, currentCodeOrigin(),
        m_inlineStackTop->m_baselineMap, m_icContextStack);
    refineStatically(callLinkStatus, callTarget);

    const BitVector& bitVector = m_inlineStackTop->m_profiledBlock->unlinkedCodeBlock()->bitVector(bytecode.m_bitVector);
    int startOperand = bytecode.m_argv.offset();
    int numOperands = bytecode.m_argc;
    // The interleaved arguments occupy a descending range of registers starting at m_argv.
    auto addOperandsAsVarArgChildren = [&] {
        for (int operandIdx = startOperand; operandIdx > startOperand - numOperands; --operandIdx)
            addVarArgChild(get(VirtualRegister(operandIdx)));
    };

    if (callLinkStatus.canOptimize()) {
        addToGraph(FilterCallLinkStatus, OpInfo(m_graph.m_plan.recordedStatuses().addCallLinkStatus(currentCodeOrigin(), callLinkStatus)), callTarget);

        auto emitLoadArguments = [&](LoadVarargsData* data, Operand argCountTmp) {
            data->bitVector = m_graph.m_bitVectors.add(bitVector);
            addOperandsAsVarArgChildren();
            setDirect(argCountTmp, addToGraph(Node::VarArg, VarargsLengthWithSpread, OpInfo(data)));
            progressToNextCheckpoint();

            addVarArgChild(getLocalOrTmp(argCountTmp));
            addOperandsAsVarArgChildren();
            addToGraph(Node::VarArg, LoadVarargsWithSpread, OpInfo(data));
        };

        if (handleVarargsInlining(callTarget, bytecode.m_dst, callLinkStatus, bytecode.m_firstFree.offset(), bytecode.m_thisValue, 0 /* argumentsOffset */, CallVarargs, InlineCallFrame::varargsKindFor(CallMode::Regular), emitLoadArguments)) {
            if (m_graph.compilation()) [[unlikely]]
                m_graph.compilation()->noticeInlinedCall();
            return NonTerminal;
        }
    }

    addVarArgChild(Edge(callTarget));
    addVarArgChild(Edge(thisArg));
    addOperandsAsVarArgChildren();

    CallVarargsData* data = m_graph.m_callVarargsData.add();
    data->firstVarArgOffset = 0;
    data->bitVector = m_graph.m_bitVectors.add(bitVector);

    Node* call = addToGraph(Node::VarArg, CallVarargsWithSpread, OpInfo(data), OpInfo(prediction));
    if (bytecode.m_dst.isValid())
        set(bytecode.m_dst, call);
    return NonTerminal;
}

void ByteCodeParser::emitFunctionChecks(CallVariant callee, Node* callTarget, VirtualRegister thisArgumentReg)
{
    Node* thisArgument;
    if (thisArgumentReg.isValid())
        thisArgument = get(thisArgumentReg);
    else
        thisArgument = nullptr;

    JSCell* calleeCell;
    Node* callTargetForCheck;
    if (callee.isClosureCall()) {
        calleeCell = callee.executable();
        callTargetForCheck = addToGraph(GetExecutable, callTarget);
    } else {
        calleeCell = callee.nonExecutableCallee();
        callTargetForCheck = callTarget;
    }
    
    ASSERT(calleeCell);
    addToGraph(CheckIsConstant, OpInfo(m_graph.freeze(calleeCell)), callTargetForCheck);
    if (thisArgument)
        addToGraph(Phantom, thisArgument);
}

Node* ByteCodeParser::getArgumentCount()
{
    Node* argumentCount;
    if (m_inlineStackTop->m_inlineCallFrame && !m_inlineStackTop->m_inlineCallFrame->isVarargs())
        argumentCount = jsConstant(m_graph.freeze(jsNumber(m_inlineStackTop->m_inlineCallFrame->argumentCountIncludingThis))->value());
    else
        argumentCount = addToGraph(GetArgumentCountIncludingThis, OpInfo(m_inlineStackTop->m_inlineCallFrame), OpInfo(SpecInt32Only));
    return argumentCount;
}

void ByteCodeParser::emitArgumentPhantoms(int registerOffset, int argumentCountIncludingThis)
{
    for (int i = 0; i < argumentCountIncludingThis; ++i)
        addToGraph(Phantom, get(virtualRegisterForArgumentIncludingThis(i, registerOffset)));
}

template<typename ChecksFunctor>
bool ByteCodeParser::handleRecursiveTailCall(Node* callTargetNode, CallVariant callVariant, int registerOffset, int argumentCountIncludingThis, NOESCAPE const ChecksFunctor& emitFunctionCheckIfNeeded)
{
    if (!Options::optimizeRecursiveTailCalls()) [[unlikely]]
        return false;

    // This optimisation brings more performance if it only runs in FTL, probably because it interferes with tier-up.
    // See https://bugs.webkit.org/show_bug.cgi?id=178389 for details.
    if (!isFTL(m_graph.m_plan.mode()))
        return false;

    auto targetExecutable = callVariant.executable();
    InlineStackEntry* stackEntry = m_inlineStackTop;
    do {
        if (targetExecutable != stackEntry->executable())
            continue;
        VERBOSE_LOG("   We found a recursive tail call, trying to optimize it into a jump.\n");

        if (auto* callFrame = stackEntry->m_inlineCallFrame) {
            // FIXME: We only accept jump to CallFrame which has exact same argumentCountIncludingThis. But we can remove this by fixing up arguments.
            // And we can also allow jumping into CallFrame with Varargs if the passing number of arguments is greater than or equal to mandatoryMinimum of CallFrame.
            // https://bugs.webkit.org/show_bug.cgi?id=202317

            // Some code may statically use the argument count from the InlineCallFrame, so it would be invalid to loop back if it does not match.
            // We "continue" instead of returning false in case another stack entry further on the stack has the right number of arguments.
            if (argumentCountIncludingThis != callFrame->argumentCountIncludingThis)
                continue;
            // If the target InlineCallFrame is Varargs, we do not know how many arguments are actually filled by LoadVarargs. Varargs InlineCallFrame's
            // argumentCountIncludingThis is maximum number of potentially filled arguments by xkLoadVarargs. We "continue" to the upper frame which may be
            // a good target to jump into.
            if (callFrame->isVarargs())
                continue;
            // If an InlineCallFrame is not a closure, it was optimized using a constant callee.
            // Check if this is the same callee that we are dealing with.
            if (!callFrame->isClosureCall && callFrame->calleeConstant() != callVariant.function())
                continue;
        } else {
            // We are in the machine code entry (i.e. the original caller).
            // If we have more arguments than the number of parameters to the function, it is not clear where we could put them on the stack.
            if (static_cast<unsigned>(argumentCountIncludingThis) > m_codeBlock->numParameters())
                return false;
        }

        // We must add some check that the profiling information was correct and the target of this call is what we thought.
        emitFunctionCheckIfNeeded();
        // We flush everything, as if we were in the backedge of a loop (see treatment of op_jmp in parseBlock).
        flushForTerminal();

        // We must set the callee to the right value
        if (!stackEntry->m_inlineCallFrame)
            addToGraph(SetCallee, callTargetNode);
        else if (stackEntry->m_inlineCallFrame->isClosureCall)
            setDirect(remapOperand(stackEntry->m_inlineCallFrame, CallFrameSlot::callee), callTargetNode, NormalSet);


        // We must set the arguments to the right values
        if (!stackEntry->m_inlineCallFrame)
            addToGraph(SetArgumentCountIncludingThis, OpInfo(argumentCountIncludingThis));
        unsigned argIndex = 0;
        for (; argIndex < static_cast<unsigned>(argumentCountIncludingThis); ++argIndex) {
            Node* value = get(virtualRegisterForArgumentIncludingThis(argIndex, registerOffset));
            setDirect(stackEntry->remapOperand(virtualRegisterForArgumentIncludingThis(argIndex)), value, NormalSet);
        }
        Node* undefined = addToGraph(JSConstant, OpInfo(m_constantUndefined));
        for (; argIndex < stackEntry->m_codeBlock->numParameters(); ++argIndex)
            setDirect(stackEntry->remapOperand(virtualRegisterForArgumentIncludingThis(argIndex)), undefined, NormalSet);

        // We must repeat the work of op_enter here as we will jump right after it.
        // We jump right after it and not before it, because of some invariant saying that a CFG root cannot have predecessors in the IR.
        for (unsigned i = 0; i < stackEntry->m_codeBlock->numVars(); ++i)
            setDirect(stackEntry->remapOperand(virtualRegisterForLocal(i)), undefined, NormalSet);

        // We want to emit the SetLocals with an exit origin that points to the place we are jumping to.
        BytecodeIndex oldIndex = m_currentIndex;
        auto oldStackTop = m_inlineStackTop;
        m_inlineStackTop = stackEntry;
        static_assert(OpcodeIDWidthBySize<JSOpcodeTraits, OpcodeSize::Wide32>::opcodeIDSize == 1);
        m_currentIndex = BytecodeIndex(opcodeLengths[op_enter]);
        m_exitOK = true;
        processSetLocalQueue();
        m_currentIndex = oldIndex;
        m_inlineStackTop = oldStackTop;
        m_exitOK = false;

        RELEASE_ASSERT(stackEntry->m_entryBlockForRecursiveTailCall);
        addJumpTo(stackEntry->m_entryBlockForRecursiveTailCall);
        return true;
        // It would be unsound to jump over a non-tail call: the "tail" call is not really a tail call in that case.
    } while (stackEntry->m_inlineCallFrame && stackEntry->m_inlineCallFrame->kind == InlineCallFrame::TailCall && (stackEntry = stackEntry->m_caller));

    return false;
}

std::tuple<unsigned, InlineAttribute> ByteCodeParser::inliningCost(CallVariant callee, int argumentCountIncludingThis, InlineCallFrame::Kind kind)
{
    CallMode callMode = InlineCallFrame::callModeFor(kind);
    CodeSpecializationKind specializationKind = specializationKindFor(callMode);
    VERBOSE_LOG("Considering inlining ", callee, " into ", currentCodeOrigin(), "\n");

    if (m_hasDebuggerEnabled) {
        VERBOSE_LOG("    Failing because the debugger is in use.\n");
        return { UINT_MAX, InlineAttribute::None };
    }

    if (m_graph.m_plan.isUnlinked()) {
        VERBOSE_LOG("    Failing because the compilation mode is unlinked DFG.\n");
        return { UINT_MAX, InlineAttribute::None };
    }

    FunctionExecutable* executable = callee.functionExecutable();
    if (!executable) {
        VERBOSE_LOG("    Failing because there is no function executable.\n");
        return { UINT_MAX, InlineAttribute::None };
    }
    
    // Do we have a code block, and does the code block's size match the heuristics/requirements for
    // being an inline candidate? We might not have a code block (1) if code was thrown away,
    // (2) if we simply hadn't actually made this call yet or (3) code is a builtin function and
    // specialization kind is construct. In the former 2 cases, we could still theoretically attempt
    // to inline it if we had a static proof of what was being called; this might happen for example
    // if you call a global function, where watchpointing gives us static information. Overall,
    // it's a rare case because we expect that any hot callees would have already been compiled.
    CodeBlock* codeBlock = executable->baselineCodeBlockFor(specializationKind);
    if (!codeBlock) {
        VERBOSE_LOG("    Failing because no code block available.\n");
        return { UINT_MAX, InlineAttribute::None };
    }

    CodeBlock* targetCodeBlock = executable->codeBlockFor(specializationKind);
    if (!m_graph.m_plan.isFTL())
        targetCodeBlock = codeBlock;

    if (codeBlock->couldBeTainted() != m_codeBlock->couldBeTainted()) {
        VERBOSE_LOG("    Failing because taintedness of callee does not match the caller");
        return { UINT_MAX, InlineAttribute::None };
    }

    if (!Options::useArityFixupInlining()) {
        if (codeBlock->numParameters() > static_cast<unsigned>(argumentCountIncludingThis)) {
            VERBOSE_LOG("    Failing because of arity mismatch.\n");
            return { UINT_MAX, InlineAttribute::None };
        }
    }

    CapabilityLevel capabilityLevel = inlineFunctionForCapabilityLevel(m_graph.m_plan.jitType(), targetCodeBlock, specializationKind, callee.isClosureCall());
    VERBOSE_LOG("    Call mode: ", callMode, "\n");
    VERBOSE_LOG("    Is closure call: ", callee.isClosureCall(), "\n");
    VERBOSE_LOG("    Capability level: ", capabilityLevel, "\n");
    VERBOSE_LOG("    Might inline function: ", mightInlineFunctionFor(m_graph.m_plan.jitType(), targetCodeBlock, specializationKind), "\n");
    VERBOSE_LOG("    Might compile function: ", mightCompileFunctionFor(targetCodeBlock, specializationKind), "\n");
    VERBOSE_LOG("    Is supported for inlining: ", isSupportedForInlining(targetCodeBlock), "\n");
    VERBOSE_LOG("    Is inlining candidate: ", targetCodeBlock->ownerExecutable()->isInliningCandidate(), "\n");
    if (!canInline(capabilityLevel)) {
        VERBOSE_LOG("    Failing because the function is not inlineable.\n");
        return { UINT_MAX, InlineAttribute::None };
    }
    
    if (!isSmallEnoughToInlineCodeInto(m_codeBlock)) {
        VERBOSE_LOG("    Failing because the caller is too large.\n");
        return { UINT_MAX, InlineAttribute::None };
    }
    
    // FIXME: this should be better at predicting how much bloat we will introduce by inlining
    // this function.
    // https://bugs.webkit.org/show_bug.cgi?id=127627
    
    // FIXME: We currently inline functions that have run in LLInt but not in Baseline. These
    // functions have very low fidelity profiling, and presumably they weren't very hot if they
    // haven't gotten to Baseline yet. Consider not inlining these functions.
    // https://bugs.webkit.org/show_bug.cgi?id=145503
    
    // Have we exceeded inline stack depth, or are we trying to inline a recursive call to
    // too many levels? If either of these are detected, then don't inline. We adjust our
    // heuristics if we are dealing with a function that cannot otherwise be compiled.
    
    unsigned depth = 0;
    unsigned recursion = 0;
    
    for (InlineStackEntry* entry = m_inlineStackTop; entry; entry = entry->m_caller) {
        ++depth;
        if (depth >= Options::maximumInliningDepth()) {
            VERBOSE_LOG("    Failing because depth exceeded.\n");
            return { UINT_MAX, InlineAttribute::None };
        }
        
        if (entry->executable() == executable) {
            ++recursion;
            if (recursion >= Options::maximumInliningRecursion()) {
                VERBOSE_LOG("    Failing because recursion detected.\n");
                return { UINT_MAX, InlineAttribute::None };
            }
        }
    }
    
    VERBOSE_LOG("    Inlining should be possible.\n");
    
    // It might be possible to inline.
    unsigned cost = m_graph.m_plan.isFTL() ? targetCodeBlock->bytecodeCostForFTLInlining() : targetCodeBlock->bytecodeCost();
    return { cost, codeBlock->ownerExecutable()->inlineAttribute() };
}

template<typename ChecksFunctor>
void ByteCodeParser::inlineCall(Node* callTargetNode, Operand result, CallVariant callee, int registerOffset, int argumentCountIncludingThis, InlineCallFrame::Kind kind, BasicBlock* continuationBlock, NOESCAPE const ChecksFunctor& insertChecks)
{
    const JSInstruction* savedCurrentInstruction = m_currentInstruction;
    CodeSpecializationKind specializationKind = InlineCallFrame::specializationKindFor(kind);

    CodeBlock* codeBlock = callee.functionExecutable()->baselineCodeBlockFor(specializationKind);
    insertChecks(codeBlock);

    dataLogLnIf(Options::printEachDFGFTLInlineCall(), "[InlineCall][", m_graph.m_plan.jitType(), "] Callee: ", codeBlock->inferredNameWithHash(), " -> Caller: ", m_graph.m_codeBlock->inferredNameWithHash());

    // FIXME: Don't flush constants!

    // arityFixupCount and numberOfStackPaddingSlots are different. While arityFixupCount does not consider about stack alignment,
    // numberOfStackPaddingSlots consider alignment. Consider the following case,
    //
    // before: [ ... ][arg0][header]
    // after:  [ ... ][ext ][arg1][arg0][header]
    //
    // In the above case, arityFixupCount is 1. But numberOfStackPaddingSlots is 2 because the stack needs to be aligned.
    // We insert extra slots to align stack.
    int arityFixupCount = std::max<int>(codeBlock->numParameters() - argumentCountIncludingThis, 0);
    int numberOfStackPaddingSlots = CommonSlowPaths::numberOfStackPaddingSlots(codeBlock, argumentCountIncludingThis);
    ASSERT(!(numberOfStackPaddingSlots % stackAlignmentRegisters()));
    int registerOffsetAfterFixup = registerOffset - numberOfStackPaddingSlots;
    
    Operand inlineCallFrameStart = VirtualRegister(m_inlineStackTop->remapOperand(VirtualRegister(registerOffsetAfterFixup)).value() + CallFrame::headerSizeInRegisters);
    
    ensureLocals(
        inlineCallFrameStart.toLocal() + 1 +
        CallFrame::headerSizeInRegisters + codeBlock->numCalleeLocals());
    
    ensureTmps(tmpOffsetForInlineeOf(m_inlineStackTop) + codeBlock->numTmps());

    size_t argumentPositionStart = m_graph.m_argumentPositions.size();

    if (result.isValid())
        result = m_inlineStackTop->remapOperand(result);

    VariableAccessData* calleeVariable = nullptr;
    if (callee.isClosureCall()) {
        Node* calleeSet = set(
            VirtualRegister(registerOffsetAfterFixup + CallFrameSlot::callee), callTargetNode, ImmediateNakedSet);
        
        calleeVariable = calleeSet->variableAccessData();
        calleeVariable->mergeShouldNeverUnbox(true);
    }

    // We want to claim the exit origin for the arity fixup nodes to be in the caller rather than the callee because
    // otherwise phantom insertion phase will think the virtual registers in the callee's header have been alive from the last
    // time they were set. For example:

    // --> foo: loc10 is a local in foo.
    //    ...
    //    1: MovHint(loc10)
    //    2: SetLocal(loc10)
    // <-- foo: loc10 ten is now out of scope for the InlineCallFrame of the caller.
    // ...
    // --> bar: loc10 is an argument to bar and needs arity fixup.
    //    ... // All of these nodes are ExitInvalid
    //    3: MovHint(loc10, ExitInvalid)
    //    4: SetLocal(loc10, ExitInvalid)
    //    ...

    // In this example phantom insertion phase will think @3 is always alive because it's in the header of bar. So,
    // it will think we are about to kill the old value, as loc10 is in the header of bar and therefore always live, and
    // thus need a Phantom. That Phantom, however, may be inserted  into the caller's NodeOrigin (all the nodes in bar
    // before @3 are ExitInvalid), which doesn't know about loc10. If we move all of the arity fixup nodes into the
    // caller's exit origin, forAllKilledOperands, which is how phantom insertion phase decides where phantoms are needed,
    // will no longer say loc10 is always alive.
    CodeOrigin oldExitOrigin = m_currentExitOrigin;
    m_currentExitOrigin = currentCodeOrigin();

    InlineStackEntry* callerStackTop = m_inlineStackTop;
    // Locate this call site in the plan before the frame is pushed, while m_currentIndex still
    // refers to the caller's call instruction, so that call sites inside the callee can be found
    // by descending from here.
    const InliningPlan::Site* planSite = m_inliningPlan.siteFor(callerStackTop->m_planSite, m_currentIndex.offset());
    InlineStackEntry inlineStackEntry(this, codeBlock, codeBlock, callee.function(), result,
        inlineCallFrameStart.virtualRegister(), argumentCountIncludingThis, kind, continuationBlock);
    inlineStackEntry.m_planSite = planSite;

    // This is where the actual inlining really happens.
    BytecodeIndex oldIndex = m_currentIndex;
    m_currentIndex = BytecodeIndex(0);

    // We don't want to exit here since we could do things like arity fixup which complicates OSR exit availability.
    m_exitOK = false;

    switch (kind) {
    case InlineCallFrame::GetterCall:
    case InlineCallFrame::SetterCall:
    case InlineCallFrame::ProxyObjectLoadCall:
    case InlineCallFrame::ProxyObjectStoreCall:
    case InlineCallFrame::ProxyObjectInCall: {
        // When inlining getter and setter calls, we setup a stack frame which does not appear in the bytecode.
        // Because Inlining can switch on executable, we could have a graph like this.
        //
        // BB#0
        //     ...
        //     30: GetSetter
        //     31: MovHint(loc10)
        //     32: SetLocal(loc10)
        //     33: MovHint(loc9)
        //     34: SetLocal(loc9)
        //     ...
        //     37: GetExecutable(@30)
        //     ...
        //     41: Switch(@37)
        //
        // BB#2
        //     42: GetLocal(loc12, bc#7 of caller)
        //     ...
        //     --> callee: loc9 and loc10 are arguments of callee.
        //       ...
        //       <HERE, exit to callee, loc9 and loc10 are required in the bytecode>
        //
        // When we prune OSR availability at the beginning of BB#2 (bc#7 in the caller), we prune loc9 and loc10's liveness because the caller does not actually have loc9 and loc10.
        // However, when we begin executing the callee, we need OSR exit to be aware of where it can recover the arguments to the setter, loc9 and loc10. The MovHints in the inlined
        // callee make it so that if we exit at <HERE>, we can recover loc9 and loc10.
        for (int index = 0; index < argumentCountIncludingThis; ++index) {
            Operand argumentToGet = callerStackTop->remapOperand(virtualRegisterForArgumentIncludingThis(index, registerOffset));
            Node* value = getDirect(argumentToGet);
            addToGraph(MovHint, OpInfo(argumentToGet), value);
            m_setLocalQueue.append(DelayedSetLocal { currentCodeOrigin(), argumentToGet, value, ImmediateNakedSet });
        }
        break;
    }
    default:
        break;
    }

    if (arityFixupCount) {
        // Note: we do arity fixup in two phases:
        // 1. We get all the values we need and MovHint them to the expected locals.
        // 2. We SetLocal them after that. This way, if we exit, the callee's
        //    frame is already set up. If any SetLocal exits, we have a valid exit state.
        //    This is required because if we didn't do this in two phases, we may exit in
        //    the middle of arity fixup from the callee's CodeOrigin. This is unsound because exited
        //    code does not have arity fixup so that remaining necessary fixups are not executed.
        //    For example, consider if we need to pad two args:
        //    [arg3][arg2][arg1][arg0]
        //    [fix ][fix ][arg3][arg2][arg1][arg0]
        //    We memcpy starting from arg0 in the direction of arg3. If we were to exit at a type check
        //    for arg3's SetLocal in the callee's CodeOrigin, we'd exit with a frame like so:
        //    [arg3][arg2][arg1][arg2][arg1][arg0]
        //    Since we do not perform arity fixup in the callee, this is the frame used by the callee.
        //    And the callee would then just end up thinking its argument are:
        //    [fix ][fix ][arg3][arg2][arg1][arg0]
        //    which is incorrect.

        Node* undefined = addToGraph(JSConstant, OpInfo(m_constantUndefined));
        // The stack needs to be aligned due to the JS calling convention. Thus, we have a hole if the count of arguments is not aligned.
        // We call this hole "extra slot". Consider the following case, the number of arguments is 2. If this argument
        // count does not fulfill the stack alignment requirement, we already inserted extra slots.
        //
        // before: [ ... ][ext ][arg1][arg0][header]
        //
        // In the above case, one extra slot is inserted. If the code's parameter count is 3, we will fixup arguments.
        // At that time, we can simply use this extra slots. So the fixuped stack is the following.
        //
        // before: [ ... ][ext ][arg1][arg0][header]
        // after:  [ ... ][arg2][arg1][arg0][header]
        //
        // In such cases, we do not need to move frames.
        if (registerOffsetAfterFixup != registerOffset) {
            for (int index = 0; index < argumentCountIncludingThis; ++index) {
                Operand argumentToGet = callerStackTop->remapOperand(virtualRegisterForArgumentIncludingThis(index, registerOffset));
                Node* value = getDirect(argumentToGet);
                Operand argumentToSet = m_inlineStackTop->remapOperand(virtualRegisterForArgumentIncludingThis(index));
                addToGraph(MovHint, OpInfo(argumentToSet), value);
                m_setLocalQueue.append(DelayedSetLocal { currentCodeOrigin(), argumentToSet, value, ImmediateNakedSet });
            }
        }
        for (int index = 0; index < arityFixupCount; ++index) {
            Operand argumentToSet = m_inlineStackTop->remapOperand(virtualRegisterForArgumentIncludingThis(argumentCountIncludingThis + index));
            addToGraph(MovHint, OpInfo(argumentToSet), undefined);
            m_setLocalQueue.append(DelayedSetLocal { currentCodeOrigin(), argumentToSet, undefined, ImmediateNakedSet });
        }

        // At this point, it's OK to OSR exit because we finished setting up
        // our callee's frame. We emit an ExitOK below.
    }

    m_currentExitOrigin = oldExitOrigin;

    // At this point, it's again OK to OSR exit.
    emitExitOK();

    processSetLocalQueue();

    InlineVariableData inlineVariableData;
    inlineVariableData.inlineCallFrame = m_inlineStackTop->m_inlineCallFrame;
    inlineVariableData.argumentPositionStart = argumentPositionStart;
    inlineVariableData.calleeVariable = nullptr;
    
    RELEASE_ASSERT(
        m_inlineStackTop->m_inlineCallFrame->isClosureCall
        == callee.isClosureCall());
    if (callee.isClosureCall()) {
        RELEASE_ASSERT(calleeVariable);
        inlineVariableData.calleeVariable = calleeVariable;
    }
    
    m_graph.m_inlineVariableData.append(inlineVariableData);

    parseCodeBlock();
    clearCaches(); // Reset our state now that we're back to the outer code.
    
    m_currentIndex = oldIndex;
    m_exitOK = false;

    linkBlocks(inlineStackEntry.m_unlinkedBlocks, inlineStackEntry.m_blockLinkingTargets);
    
    // Most functions have at least one op_ret and thus set up the continuation block.
    // In some rare cases, a function ends in op_unreachable, forcing us to allocate a new continuationBlock here.
    if (inlineStackEntry.m_continuationBlock)
        m_currentBlock = inlineStackEntry.m_continuationBlock;
    else
        m_currentBlock = allocateUntargetableBlock();
    ASSERT(!m_currentBlock->terminal());

    prepareToParseBlock();
    m_currentInstruction = savedCurrentInstruction;
}

ByteCodeParser::CallOptimizationResult ByteCodeParser::handleCallVariant(Node* callTargetNode, Operand result, CallVariant callee, int registerOffset, VirtualRegister thisArgument, int argumentCountIncludingThis, BytecodeIndex osrExitIndex, NodeType callOp, InlineCallFrame::Kind kind, SpeculatedType prediction, Node* newTarget, unsigned& inliningBalance, BasicBlock* continuationBlock, bool needsToCheckCallee)
{
    VERBOSE_LOG("    Considering callee ", callee, "\n");

    bool didInsertChecks = false;
    bool didDoInliningInsideIntrinsic = false;
    auto insertChecksWithAccounting = [&](bool willDoInliningInsideIntrinsic = false) {
        if (needsToCheckCallee)
            emitFunctionChecks(callee, callTargetNode, thisArgument);
        didInsertChecks = true;
        didDoInliningInsideIntrinsic = willDoInliningInsideIntrinsic;
    };

    if (kind == InlineCallFrame::TailCall && ByteCodeParser::handleRecursiveTailCall(callTargetNode, callee, registerOffset, argumentCountIncludingThis, insertChecksWithAccounting)) {
        RELEASE_ASSERT(didInsertChecks);
        return CallOptimizationResult::OptimizedToJump;
    }
    RELEASE_ASSERT(!didInsertChecks);

    if (!inliningBalance)
        return CallOptimizationResult::DidNothing;

    CodeSpecializationKind specializationKind = InlineCallFrame::specializationKindFor(kind);

    auto endSpecialCase = [&] () {
        RELEASE_ASSERT(didInsertChecks);
        // When we did inlining inside intrinsic, we need to manually keep necessary things alive.
        if (!didDoInliningInsideIntrinsic) {
            addToGraph(Phantom, callTargetNode);
            emitArgumentPhantoms(registerOffset, argumentCountIncludingThis);
        }
        inliningBalance--;
        if (continuationBlock) {
            m_currentIndex = osrExitIndex;
            m_exitOK = true;
            processSetLocalQueue();
            if (m_currentBlock->terminal()) {
                ASSERT(continuationBlock->isEmpty());
                m_currentBlock->didLink();
            } else
                addJumpTo(continuationBlock);
        }
    };

    if (callee.internalFunction() || callee.function()) {
        JSObject* function = callee.internalFunction() ? static_cast<JSObject*>(callee.internalFunction()) : static_cast<JSObject*>(callee.function());
        if (handleConstantFunction(callTargetNode, result, function, registerOffset, argumentCountIncludingThis, specializationKind, prediction, newTarget, insertChecksWithAccounting)) {
            endSpecialCase();
            return CallOptimizationResult::Inlined;
        }
        RELEASE_ASSERT(!didInsertChecks);
        if (callee.internalFunction())
            return CallOptimizationResult::DidNothing;
        // For normal JSFunction case, the latter optimizations can be still effective.
    }

    Intrinsic intrinsic = callee.intrinsicFor(specializationKind);
    if (intrinsic != NoIntrinsic) {
        CallOptimizationResult optimizationResult = handleIntrinsicCall(callTargetNode, result, callee, intrinsic, registerOffset, argumentCountIncludingThis, osrExitIndex, callOp, kind, specializationKind, prediction, insertChecksWithAccounting);
        if (optimizationResult != CallOptimizationResult::DidNothing) {
            endSpecialCase();
            return optimizationResult;
        }
        RELEASE_ASSERT(!didInsertChecks);
        // We might still try to inline the Intrinsic because it might be a builtin JS function.
    }

    if (Options::useDOMJIT()) {
        if (const DOMJIT::Signature* signature = callee.signatureFor(specializationKind)) {
            if (handleDOMJITCall(callTargetNode, result, signature, registerOffset, argumentCountIncludingThis, prediction, insertChecksWithAccounting)) {
                endSpecialCase();
                return CallOptimizationResult::Inlined;
            }
            RELEASE_ASSERT(!didInsertChecks);
        }
    }

    auto [myInliningCost, inlineAttribute] = inliningCost(callee, argumentCountIncludingThis, kind);
    if (!inliningBalance)
        return CallOptimizationResult::DidNothing;

    // Everything above substitutes nodes for the call rather than inlining a body and is always
    // worth doing, so the plan gets a say only from here on. It doesn't get a say over a callee
    // that the language requires be inlined.
    if (inlineAttribute != InlineAttribute::Always && !planPermitsInlining())
        return CallOptimizationResult::DidNothing;

    if (inlineAttribute != InlineAttribute::Always && myInliningCost > inliningBalance)
        return CallOptimizationResult::DidNothing;

    auto insertCheck = [&] (CodeBlock*) {
        if (needsToCheckCallee)
            emitFunctionChecks(callee, callTargetNode, thisArgument);
    };
    inlineCall(callTargetNode, result, callee, registerOffset, argumentCountIncludingThis, kind, continuationBlock, insertCheck);
    if (inliningBalance > myInliningCost)
        inliningBalance -= myInliningCost;
    else
        inliningBalance = 0;
    return CallOptimizationResult::Inlined;
}

template<typename EmitLoadArgumentsFunctor>
bool ByteCodeParser::handleVarargsInlining(Node* callTargetNode, Operand result,
    const CallLinkStatus& callLinkStatus, int firstFreeReg, VirtualRegister thisArgument,
    unsigned argumentsOffset,
    NodeType callOp, InlineCallFrame::Kind kind, const EmitLoadArgumentsFunctor& emitLoadArguments)
{
    VERBOSE_LOG("Handling inlining (Varargs)...\nStack: ", currentCodeOrigin(), "\n");

    StackCheck::Scope stackChecker(m_graph.m_stackChecker);
    if (!stackChecker.isSafeToRecurse()) {
        VERBOSE_LOG("Bailing inlining (compiler thread stack overflow eminent).\nStack: ", currentCodeOrigin(), "\n");
        return false;
    }
    if (callLinkStatus.maxArgumentCountIncludingThisForVarargs() > Options::maximumVarargsForInlining()) {
        VERBOSE_LOG("Bailing inlining: too many arguments for varargs inlining.\n");
        return false;
    }

    auto hasVarargsOverflowExit = [&] {
        for (unsigned checkpoint = 0; checkpoint < BytecodeIndex::numberOfCheckpoints; ++checkpoint) {
            if (m_inlineStackTop->m_exitProfile.hasExitSite(m_currentIndex.withCheckpoint(checkpoint), VarargsOverflow))
                return true;
        }
        return false;
    };
    if (hasVarargsOverflowExit())
        return false;
    if (callLinkStatus.couldTakeSlowPath() || callLinkStatus.size() != 1) {
        VERBOSE_LOG("Bailing inlining: polymorphic inlining is not yet supported for varargs.\n");
        return false;
    }

    CallVariant callVariant = callLinkStatus[0];

    unsigned mandatoryMinimum;
    if (FunctionExecutable* functionExecutable = callVariant.functionExecutable())
        mandatoryMinimum = functionExecutable->parameterCount();
    else
        mandatoryMinimum = 0;
    
    // includes "this"
    unsigned maxArgumentCountIncludingThis = std::max(callLinkStatus.maxArgumentCountIncludingThisForVarargs(), mandatoryMinimum + 1);

    CodeSpecializationKind specializationKind = InlineCallFrame::specializationKindFor(kind);
    auto [bytecodeCost, inlineAttribute] = inliningCost(callVariant, maxArgumentCountIncludingThis, kind);
    if (inlineAttribute != InlineAttribute::Always && bytecodeCost > getInliningBalance(callLinkStatus, specializationKind)) {
        VERBOSE_LOG("Bailing inlining: inlining cost too high.\n");
        return false;
    }

    if (inlineAttribute != InlineAttribute::Always && !planPermitsInlining()) {
        VERBOSE_LOG("Bailing inlining: the plan declined this call site.\n");
        return false;
    }
    
    int registerOffset = firstFreeReg;
    registerOffset -= maxArgumentCountIncludingThis;
    registerOffset -= CallFrame::headerSizeInRegisters;
    registerOffset = -WTF::roundUpToMultipleOf(stackAlignmentRegisters(), -registerOffset);

    auto insertChecks = [&] (CodeBlock* codeBlock) {
        emitFunctionChecks(callVariant, callTargetNode, thisArgument);
        
        int remappedRegisterOffset =
        m_inlineStackTop->remapOperand(VirtualRegister(registerOffset)).virtualRegister().offset();
        
        ensureLocals(VirtualRegister(remappedRegisterOffset).toLocal());
        
        int argumentStart = registerOffset + CallFrame::headerSizeInRegisters;
        int remappedArgumentStart = m_inlineStackTop->remapOperand(VirtualRegister(argumentStart)).virtualRegister().offset();
        
        LoadVarargsData* data = m_graph.m_loadVarargsData.add();
        data->start = VirtualRegister(remappedArgumentStart + 1);
        data->count = VirtualRegister(remappedRegisterOffset + CallFrameSlot::argumentCountIncludingThis);
        data->offset = argumentsOffset;
        data->limit = maxArgumentCountIncludingThis;
        data->mandatoryMinimum = mandatoryMinimum;

        if (callOp == TailCallForwardVarargs) {
            Node* argumentCount;
            if (!inlineCallFrame())
                argumentCount = addToGraph(GetArgumentCountIncludingThis);
            else if (inlineCallFrame()->isVarargs())
                argumentCount = getDirect(remapOperand(inlineCallFrame(), CallFrameSlot::argumentCountIncludingThis));
            else 
                argumentCount = addToGraph(JSConstant, OpInfo(m_graph.freeze(jsNumber(inlineCallFrame()->argumentCountIncludingThis))));
            addToGraph(ForwardVarargs, OpInfo(data), argumentCount);
        } else {
            auto argCountTmp = m_inlineStackTop->remapOperand(Operand::tmp(OpCallVarargs::argCountIncludingThis));
            emitLoadArguments(data, argCountTmp);
        }
        
        // LoadVarargs may OSR exit. Hence, we need to keep alive callTargetNode, thisArgument
        // and argumentsArgument for the baseline JIT. However, we only need a Phantom for
        // callTargetNode because the other 2 are still in use and alive at this point.
        addToGraph(Phantom, callTargetNode);
        
        // In DFG IR before SSA, we cannot insert control flow between after the
        // LoadVarargs and the last SetArgumentDefinitely. This isn't a problem once we get to DFG
        // SSA. Fortunately, we also have other reasons for not inserting control flow
        // before SSA.
        
        VariableAccessData* countVariable = newVariableAccessData(data->count);
        // This is pretty lame, but it will force the count to be flushed as an int. This doesn't
        // matter very much, since our use of a SetArgumentDefinitely and Flushes for this local slot is
        // mostly just a formality.
        countVariable->predict(SpecInt32Only);
        countVariable->mergeIsProfitableToUnbox(true);
        Node* setArgumentCount = addToGraph(SetArgumentDefinitely, OpInfo(countVariable));
        m_currentBlock->variablesAtTail.setOperand(countVariable->operand(), setArgumentCount);
        
        set(VirtualRegister(argumentStart), get(thisArgument), ImmediateNakedSet);
        unsigned numSetArguments = 0;
        for (unsigned argument = 1; argument < maxArgumentCountIncludingThis; ++argument) {
            VariableAccessData* variable = newVariableAccessData(VirtualRegister(remappedArgumentStart + argument));
            variable->mergeShouldNeverUnbox(true); // We currently have nowhere to put the type check on the LoadVarargs. LoadVarargs is effectful, so after it finishes, we cannot exit.
            
            // For a while it had been my intention to do things like this inside the
            // prediction injection phase. But in this case it's really best to do it here,
            // because it's here that we have access to the variable access datas for the
            // inlining we're about to do.
            //
            // Something else that's interesting here is that we'd really love to get
            // predictions from the arguments loaded at the callsite, rather than the
            // arguments received inside the callee. But that probably won't matter for most
            // calls.
            if (codeBlock && argument < static_cast<unsigned>(codeBlock->numParameters())) {
                ArgumentValueProfile& profile = codeBlock->valueProfileForArgument(argument);
                variable->predict(profile.computeUpdatedPrediction());
            }
            
            Node* setArgument = addToGraph(numSetArguments >= mandatoryMinimum ? SetArgumentMaybe : SetArgumentDefinitely, OpInfo(variable));
            m_currentBlock->variablesAtTail.setOperand(variable->operand(), setArgument);
            ++numSetArguments;
        }
    };

    // Intrinsics and internal functions can only be inlined if we're not doing varargs. This is because
    // we currently don't have any way of getting profiling information for arguments to non-JS varargs
    // calls. The prediction propagator won't be of any help because LoadVarargs obscures the data flow,
    // and there are no callsite value profiles and native function won't have callee value profiles for
    // those arguments. Even worse, if the intrinsic decides to exit, it won't really have anywhere to
    // exit to: LoadVarargs is effectful and it's part of the op_call_varargs, so we can't exit without
    // calling LoadVarargs twice.
    inlineCall(callTargetNode, result, callVariant, registerOffset, maxArgumentCountIncludingThis, kind, nullptr, insertChecks);


    VERBOSE_LOG("Successful inlining (varargs, monomorphic).\nStack: ", currentCodeOrigin(), "\n");
    return true;
}

unsigned ByteCodeParser::getInliningBalance(const CallLinkStatus& callLinkStatus, CodeSpecializationKind specializationKind)
{
    unsigned inliningBalance = m_graph.m_plan.isFTL() ? Options::maximumFunctionForCallInlineCandidateBytecodeCostForFTL() : Options::maximumFunctionForCallInlineCandidateBytecodeCostForDFG();
    if (specializationKind == CodeSpecializationKind::CodeForConstruct)
        inliningBalance = std::min(inliningBalance, m_graph.m_plan.isFTL() ? Options::maximumFunctionForConstructInlineCandidateBytecodeCostForFTL() : Options::maximumFunctionForConstructInlineCandidateBytecodeCostForDFG());
    if (callLinkStatus.isClosureCall())
        inliningBalance = std::min(inliningBalance, m_graph.m_plan.isFTL() ? Options::maximumFunctionForClosureCallInlineCandidateBytecodeCostForFTL() : Options::maximumFunctionForClosureCallInlineCandidateBytecodeCostForDFG());
    return inliningBalance;
}

ByteCodeParser::CallOptimizationResult ByteCodeParser::handleInlining(
    Node* callTargetNode, Operand result, const CallLinkStatus& callLinkStatus,
    int registerOffset, VirtualRegister thisArgument,
    int argumentCountIncludingThis,
    BytecodeIndex osrExitIndex, NodeType callOp, InlineCallFrame::Kind kind, SpeculatedType prediction, Node* newTarget, ECMAMode ecmaMode)
{
    VERBOSE_LOG("Handling inlining...\nStack: ", currentCodeOrigin(), "\n");

    StackCheck::Scope stackChecker(m_graph.m_stackChecker);
    if (!stackChecker.isSafeToRecurse()) {
        VERBOSE_LOG("Bailing inlining (compiler thread stack overflow eminent).\nStack: ", currentCodeOrigin(), "\n");
        return CallOptimizationResult::DidNothing;
    }
    
    CodeSpecializationKind specializationKind = InlineCallFrame::specializationKindFor(kind);
    unsigned inliningBalance = getInliningBalance(callLinkStatus, specializationKind);

    // First check if we can avoid creating control flow. Our inliner does some CFG
    // simplification on the fly and this helps reduce compile times, but we can only leverage
    // this in cases where we don't need control flow diamonds to check the callee.
    if (!callLinkStatus.couldTakeSlowPath() && callLinkStatus.size() == 1) {
        auto callee = callLinkStatus[0];
        constexpr bool needsToCheckCallee = true;
        CallOptimizationResult inliningResult = handleCallVariant(
            callTargetNode, result, callee, registerOffset, thisArgument,
            argumentCountIncludingThis, osrExitIndex, callOp, kind, prediction, newTarget, inliningBalance, nullptr, needsToCheckCallee);
        if (inliningResult == CallOptimizationResult::DidNothing) {
            // When non inlined call is only having one call variant , let's emit DirectCall with appropriate checks instead.
            if (!m_inlineStackTop->m_exitProfile.hasExitSite(m_currentIndex, BadConstantValue)
                && !m_inlineStackTop->m_exitProfile.hasExitSite(m_currentIndex, BadType)
                && callee.executable()
                && (callOp == Call || callOp == TailCall || callOp == Construct)) {
                auto* executable = callee.executable();
                if (executable->intrinsic() == WasmFunctionIntrinsic && !Options::forceICFailure())
                    return inliningResult;

#if ENABLE(FFI)
                if (Options::useFFICallInDFG() && (callOp == Call || callOp == TailCall) && callee.function() && callee.function()->inherits<JSFFIFunction>()
                    && !uncheckedDowncast<JSFFIFunction>(callee.function())->isHostPathOnly() // hooked => host path only
                    && uncheckedDowncast<JSFFIFunction>(callee.function())->signature().invokeThunk()) {
                    auto* ffiFunction = uncheckedDowncast<JSFFIFunction>(callee.function());
                    m_graph.m_plan.recordedStatuses().addCallLinkStatus(currentNodeOrigin().semantic, CallLinkStatus(callee));
                    auto* frozenFunction = m_graph.freeze(ffiFunction);
                    addToGraph(CheckIsConstant, OpInfo(frozenFunction), Edge(callTargetNode, CellUse));
                    m_parameterSlots = std::max(m_parameterSlots, Graph::parameterSlotsForArgCount(
                        std::max<unsigned>(ffiFunction->signature().slotCount() + 1, argumentCountIncludingThis)));
                    addCall(result, Call, OpInfo(), jsConstant(frozenFunction), argumentCountIncludingThis, registerOffset, prediction);
                    return CallOptimizationResult::Inlined;
                }
#endif

                if (executable->intrinsic() == BoundFunctionCallIntrinsic)
                    return inliningResult;

                if (auto* functionExecutable = dynamicDowncast<FunctionExecutable>(executable)) {
                    if (callOp == Construct && functionExecutable->constructAbility() == ConstructAbility::CannotConstruct)
                        return inliningResult;

                    // We need to update m_parameterSlots before we get to the backend, but we don't
                    // want to do too much of this.
                    unsigned numAllocatedArgs = std::max(static_cast<unsigned>(functionExecutable->parameterCount()) + 1, static_cast<unsigned>(argumentCountIncludingThis));
                    if (numAllocatedArgs > Options::maximumDirectCallStackSize())
                        return inliningResult;

                    m_parameterSlots = std::max(m_parameterSlots, Graph::parameterSlotsForArgCount(numAllocatedArgs));
                }

                m_graph.m_plan.recordedStatuses().addCallLinkStatus(currentNodeOrigin().semantic, CallLinkStatus(callee));
                emitFunctionChecks(callee, callTargetNode, thisArgument);
                Node* callNode = addCall(result, callOp, OpInfo(), callTargetNode, argumentCountIncludingThis, registerOffset, prediction);
                ASSERT(callNode->op() != TailCallVarargs && callNode->op() != TailCallForwardVarargs);
                auto emittedCallOp = callNode->op();
                callNode->convertToDirectCall(m_graph.freeze(executable));
                return emittedCallOp == TailCall ? CallOptimizationResult::InlinedTerminal : CallOptimizationResult::Inlined;
            }
        }
        return inliningResult;
    }

    // We need to create some kind of switch over callee. For now we only do this if we believe that
    // we're in the top tier. We have two reasons for this: first, it provides us an opportunity to
    // do more detailed polyvariant/polymorphic profiling; and second, it reduces compile times in
    // the DFG. And by polyvariant profiling we mean polyvariant profiling of *this* call. Note that
    // we could improve that aspect of this by doing polymorphic inlining but having the profiling
    // also.
    if (!m_graph.m_plan.isFTL() || !Options::usePolymorphicCallInlining()) {
        VERBOSE_LOG("Bailing inlining (hard).\nStack: ", currentCodeOrigin(), "\n");
        return CallOptimizationResult::DidNothing;
    }
    
    // If the claim is that this did not originate from a stub, then we don't want to emit a switch
    // statement. Whenever the non-stub profiling says that it could take slow path, it really means that
    // it has no idea.
    if (!Options::usePolymorphicCallInliningForNonStubStatus() && !callLinkStatus.isBasedOnStub()) {
        VERBOSE_LOG("Bailing inlining (non-stub polymorphism).\nStack: ", currentCodeOrigin(), "\n");
        return CallOptimizationResult::DidNothing;
    }

    // Adjusting inlining balance to accept a bit more candidates for polymorphic call inlining.
    unsigned polyInliningAdjustment = 0;
    if (callLinkStatus.size())
        polyInliningAdjustment = static_cast<unsigned>(static_cast<double>(inliningBalance) * (std::sqrt(callLinkStatus.size()) - 1.0));

    bool allAreClosureCalls = true;
    bool allAreDirectCalls = true;
    for (unsigned i = callLinkStatus.size(); i--;) {
        if (callLinkStatus[i].isClosureCall())
            allAreDirectCalls = false;
        else
            allAreClosureCalls = false;
    }

    Node* thingToSwitchOn;
    if (allAreDirectCalls)
        thingToSwitchOn = callTargetNode;
    else if (allAreClosureCalls)
        thingToSwitchOn = addToGraph(GetExecutable, callTargetNode);
    else {
        // FIXME: We should be able to handle this case, but it's tricky and we don't know of cases
        // where it would be beneficial. It might be best to handle these cases as if all calls were
        // closure calls.
        // https://bugs.webkit.org/show_bug.cgi?id=136020
        VERBOSE_LOG("Bailing inlining (mix).\nStack: ", currentCodeOrigin(), "\n");
        return CallOptimizationResult::DidNothing;
    }

    VERBOSE_LOG("Doing hard inlining...\nStack: ", currentCodeOrigin(), "\n");

    // This makes me wish that we were in SSA all the time. We need to pick a variable into which to
    // store the callee so that it will be accessible to all of the blocks we're about to create. We
    // get away with doing an immediate-set here because we wouldn't have performed any side effects
    // yet.
    VERBOSE_LOG("Register offset: ", registerOffset);
    VirtualRegister calleeReg(registerOffset + CallFrameSlot::callee);
    calleeReg = m_inlineStackTop->remapOperand(calleeReg).virtualRegister();
    VERBOSE_LOG("Callee is going to be ", calleeReg, "\n");
    setDirect(calleeReg, callTargetNode, ImmediateSetWithFlush);

    // It's OK to exit right now, even though we set some locals. That's because those locals are not
    // user-visible.
    emitExitOK();

    SwitchData& data = *m_graph.m_switchData.add();
    data.kind = SwitchCell;
    addToGraph(Switch, OpInfo(&data), thingToSwitchOn);
    m_currentBlock->didLink();
    
    BasicBlock* continuationBlock = allocateUntargetableBlock();
    VERBOSE_LOG("Adding untargetable block ", RawPointer(continuationBlock), " (continuation)\n");
    
    // We may force this true if we can neither inline nor direct call one of the edges.
    bool couldTakeSlowPath = callLinkStatus.couldTakeSlowPath();
    
    VERBOSE_LOG("About to loop over functions at ", currentCodeOrigin(), ".\n");

    unsigned originalInliningBalance = inliningBalance;
    BytecodeIndex oldIndex = m_currentIndex;
    for (unsigned i = 0; i < callLinkStatus.size(); ++i) {
        m_currentIndex = oldIndex;
        BasicBlock* calleeEntryBlock = allocateUntargetableBlock();
        m_currentBlock = calleeEntryBlock;
        prepareToParseBlock();

        // At the top of each switch case, we can exit.
        m_exitOK = true;
        
        Node* myCallTargetNode = getDirect(calleeReg);

        constexpr bool needsToCheckCallee = false;
        auto inliningResult = handleCallVariant(
            myCallTargetNode, result, callLinkStatus[i], registerOffset,
            thisArgument, argumentCountIncludingThis, osrExitIndex, callOp, kind, prediction, newTarget,
            inliningBalance, continuationBlock, needsToCheckCallee);
        
        if (inliningResult == CallOptimizationResult::DidNothing) {
            ASSERT(m_graph.m_blocks.last().get() == m_currentBlock);
            if (allAreDirectCalls && emitDirectCallForPolymorphicCallVariant(callLinkStatus[i], result, callOp, kind, argumentCountIncludingThis, registerOffset, prediction)) {
                m_currentIndex = osrExitIndex;
                m_exitOK = true;
                processSetLocalQueue();
                addJumpTo(continuationBlock);
                data.cases.append(SwitchCase(m_graph.freeze(callLinkStatus[i].nonExecutableCallee()), calleeEntryBlock));
                VERBOSE_LOG("Emitted a direct call for ", callLinkStatus[i], " at ", currentCodeOrigin(), ".\n");
                continue;
            }

            // That failed so we let the block die. Nothing interesting should have been added to
            // the block. We also give up on inlining any of the (less frequent) callees.
            m_graph.killBlockAndItsContents(m_currentBlock);
            m_graph.m_blocks.removeLast();
            VERBOSE_LOG("Inlining of a poly call failed, we will have to go through a slow path\n");

            // The fact that inlining failed means we need a slow path.
            couldTakeSlowPath = true;
            break;
        }
        
        JSCell* thingToCaseOn;
        if (allAreDirectCalls)
            thingToCaseOn = callLinkStatus[i].nonExecutableCallee();
        else {
            ASSERT(allAreClosureCalls);
            thingToCaseOn = callLinkStatus[i].executable();
        }
        data.cases.append(SwitchCase(m_graph.freeze(thingToCaseOn), calleeEntryBlock));
        VERBOSE_LOG("Finished optimizing ", callLinkStatus[i], " at ", currentCodeOrigin(), ".\n");

        // Boosting inlining balance a bit for polymorphic calls. But we do not want to increase inliningBalance directly since it can be exhausted for one call.
        // We refill balance when it is used in the other inlining. And the amount we refill is capped with polyInliningAdjustment.
        if (inliningBalance < originalInliningBalance) {
            unsigned usedBudget = originalInliningBalance - inliningBalance;
            if (usedBudget > polyInliningAdjustment) {
                inliningBalance += polyInliningAdjustment;
                polyInliningAdjustment = 0;
            } else {
                inliningBalance += usedBudget;
                polyInliningAdjustment -= usedBudget;
            }
        }
    }

    // Slow path block
    m_currentBlock = allocateUntargetableBlock();
    m_currentIndex = oldIndex;
    m_exitOK = true;
    data.fallThrough = BranchTarget(m_currentBlock);
    prepareToParseBlock();
    Node* myCallTargetNode = getDirect(calleeReg);
    if (couldTakeSlowPath) {
        if (kind == InlineCallFrame::SetterCall && ecmaMode.isStrict())
            addToGraph(CheckNotJSCast, OpInfo(NullSetterFunction::info()), myCallTargetNode);
        addCall(
            result, callOp, OpInfo(), myCallTargetNode, argumentCountIncludingThis,
            registerOffset, prediction);
        VERBOSE_LOG("We added a call in the slow path\n");
    } else {
        addToGraph(CheckBadValue);
        addToGraph(Phantom, myCallTargetNode);
        emitArgumentPhantoms(registerOffset, argumentCountIncludingThis);
        
        if (result.isValid())
            set(result, addToGraph(BottomValue));
        VERBOSE_LOG("couldTakeSlowPath was false\n");
    }

    m_currentIndex = osrExitIndex;
    m_exitOK = true; // Origin changed, so it's fine to exit again.
    processSetLocalQueue();

    if (Node* terminal = m_currentBlock->terminal())
        ASSERT_UNUSED(terminal, terminal->op() == TailCall || terminal->op() == TailCallVarargs || terminal->op() == TailCallForwardVarargs);
    else {
        addJumpTo(continuationBlock);
    }

    prepareToParseBlock();
    
    m_currentIndex = oldIndex;
    m_currentBlock = continuationBlock;
    m_exitOK = true;
    
    VERBOSE_LOG("Done inlining (hard).\nStack: ", currentCodeOrigin(), "\n");
    return CallOptimizationResult::Inlined;
}

bool ByteCodeParser::emitDirectCallForPolymorphicCallVariant(CallVariant variant, Operand result, NodeType callOp, InlineCallFrame::Kind kind, int argumentCountIncludingThis, int registerOffset, SpeculatedType prediction)
{
    if (callOp != Call && callOp != Construct)
        return false;
    if (kind != InlineCallFrame::Call && kind != InlineCallFrame::Construct)
        return false;

    JSFunction* function = variant.function();
    if (!function)
        return false;

    auto* functionExecutable = dynamicDowncast<FunctionExecutable>(variant.executable());
    if (!functionExecutable)
        return false;
    if (callOp == Construct && functionExecutable->constructAbility() == ConstructAbility::CannotConstruct)
        return false;

    unsigned numAllocatedArgs = std::max(static_cast<unsigned>(functionExecutable->parameterCount()) + 1, static_cast<unsigned>(argumentCountIncludingThis));
    if (numAllocatedArgs > Options::maximumDirectCallStackSize())
        return false;
    m_parameterSlots = std::max(m_parameterSlots, Graph::parameterSlotsForArgCount(numAllocatedArgs));

    Node* callNode = addCall(result, callOp, OpInfo(), weakJSConstant(function), argumentCountIncludingThis, registerOffset, prediction);
    callNode->convertToDirectCall(m_graph.freeze(functionExecutable));
    return true;
}

template<typename ChecksFunctor>
void ByteCodeParser::handleMinMax(Operand resultOperand, NodeType op, int registerOffset, int argumentCountIncludingThis, NOESCAPE const ChecksFunctor& insertChecks)
{
    ASSERT(op == ArithMin || op == ArithMax);

    if (argumentCountIncludingThis == 1) {
        insertChecks();
        double limit = op == ArithMax ? -std::numeric_limits<double>::infinity() : +std::numeric_limits<double>::infinity();
        Node* resultNode = addToGraph(JSConstant, OpInfo(m_graph.freeze(jsDoubleNumber(limit))));
        if (resultOperand.isValid())
            set(resultOperand, resultNode);
        return;
    }
     
    if (argumentCountIncludingThis == 2) {
        insertChecks();
        Node* resultNode = get(VirtualRegister(virtualRegisterForArgumentIncludingThis(1, registerOffset)));
        addToGraph(Phantom, Edge(resultNode, NumberUse));
        if (resultOperand.isValid())
            set(resultOperand, resultNode);
        return;
    }
    
    insertChecks();
    for (int index = 1; index < argumentCountIncludingThis; ++index)
        addVarArgChild(get(virtualRegisterForArgumentIncludingThis(index, registerOffset)));
    Node* resultNode = addToGraph(Node::VarArg, op, OpInfo(), OpInfo());
    if (resultOperand.isValid())
        set(resultOperand, resultNode);
}

// Whether the nodes substituted for a call to this intrinsic are correct when the callee comes from a realm other than
// the calling code's. A builtin runs in its own realm, but substituted nodes otherwise use the calling code's realm, e.g.
// to create errors and objects or to consult watchpoints.
static bool intrinsicSupportsCalleeFromAnyRealm(Intrinsic intrinsic)
{
    switch (intrinsic) {
    // These can't throw (other than out of memory), create objects, or read realm state.
    case ArrayBufferIsViewIntrinsic:
    case AsyncIteratorIntrinsic:
    case DateNowIntrinsic:
    case ErrorIsErrorIntrinsic:
    case IteratorIntrinsic:
    case NumberIsFiniteIntrinsic:
    case NumberIsIntegerIntrinsic:
    case NumberIsNaNIntrinsic:
    case NumberIsSafeIntegerIntrinsic:
    case ObjectIsIntrinsic:
    // Calling a bound function only calls its target, which runs in its own realm.
    case BoundFunctionCallIntrinsic:
    // RegExpExec takes its realm from the callee.
    case RegExpExecIntrinsic:
    // CallWasm's argument conversions exit rather than throw, and the wasm function runs with its instance's realm.
    case WasmFunctionIntrinsic:
    // Testing intrinsics.
    case DFGTrueIntrinsic:
    case FTLTrueIntrinsic:
    case OSRExitIntrinsic:
    case IsFinalTierIntrinsic:
    case SetInt32HeapPredictionIntrinsic:
    case CheckInt32Intrinsic:
    case FiatInt52Intrinsic:
    case CPUMfenceIntrinsic:
    case CPURdtscIntrinsic:
    case CPUCpuidIntrinsic:
    case CPUPauseIntrinsic:
        return true;
    default:
        return false;
    }
}

template<typename ChecksFunctor>
auto ByteCodeParser::handleIntrinsicCall(Node* callee, Operand resultOperand, CallVariant variant, Intrinsic intrinsic, int registerOffset, int argumentCountIncludingThis, BytecodeIndex osrExitIndex, NodeType callOp, InlineCallFrame::Kind kind, CodeSpecializationKind specializationKind, SpeculatedType prediction, NOESCAPE const ChecksFunctor& insertCalleeChecks) -> CallOptimizationResult
{
    VERBOSE_LOG("       The intrinsic is ", intrinsic, "\n");
    UNUSED_PARAM(callOp);
    UNUSED_PARAM(specializationKind);

    if (!isOpcodeShape<OpCallShape>(m_currentInstruction)) {
        // BoundFunctionCallIntrinsic does not consult m_currentInstruction and forwards kind to the target.
        // Thus, it is fine not having OpCallShape.
        if (!(intrinsic == BoundFunctionCallIntrinsic && (kind == InlineCallFrame::GetterCall || kind == InlineCallFrame::SetterCall))) {
            VERBOSE_LOG("    Failing because instruction is not OpCallShape.\n");
            return CallOptimizationResult::DidNothing;
        }
    }

    // Natives from every realm share one executable, so the callee may come from a realm other than the calling code's.
    JSGlobalObject* realmToCheck = nullptr;
    if (!intrinsicSupportsCalleeFromAnyRealm(intrinsic)) {
        JSGlobalObject* globalObject = m_inlineStackTop->m_codeBlock->globalObject();
        if (JSFunction* function = variant.function()) {
            if (function->realmMayBeNull() != globalObject)
                return CallOptimizationResult::DidNothing;
        } else {
            // Only the executable is known. The substituted nodes are correct for any callee with this executable from
            // this realm, so speculate on the callee's realm unless that has failed before.
            ASSERT(variant.isClosureCall());
            if (m_inlineStackTop->m_exitProfile.hasExitSite(m_currentIndex, BadRealm))
                return CallOptimizationResult::DidNothing;
            realmToCheck = globalObject;
        }
    }

    auto insertChecks = [&](bool willDoInliningInsideIntrinsic = false) {
        insertCalleeChecks(willDoInliningInsideIntrinsic);
        if (realmToCheck)
            addToGraph(CheckIsConstant, OpInfo(m_graph.freeze(realmToCheck)), OpInfo(static_cast<unsigned>(BadRealm)), addToGraph(GetGlobalObject, callee));
    };

    bool didSetResult = false;
    auto setResult = [&] (Node* node) {
        RELEASE_ASSERT(!didSetResult);
        if (resultOperand.isValid())
            set(resultOperand, node);
        didSetResult = true;
    };

    auto inlineIntrinsic = [&] {
        switch (intrinsic) {

        // Intrinsic Functions:

        case AbsIntrinsic: {
            if (argumentCountIncludingThis == 1) { // Math.abs()
                insertChecks();
                setResult(addToGraph(JSConstant, OpInfo(m_constantNaN)));
                return CallOptimizationResult::Inlined;
            }

            insertChecks();
            Node* node = addToGraph(ArithAbs, get(virtualRegisterForArgumentIncludingThis(1, registerOffset)));
            if (m_inlineStackTop->m_exitProfile.hasExitSite(m_currentIndex, Overflow))
                node->mergeFlags(NodeMayOverflowInt32InDFG);
            setResult(node);
            return CallOptimizationResult::Inlined;
        }

        case SignIntrinsic: {
            insertChecks();
            if (argumentCountIncludingThis == 1) {
                setResult(addToGraph(JSConstant, OpInfo(m_constantNaN)));
                return CallOptimizationResult::Inlined;
            }
            setResult(addToGraph(ArithSign, get(virtualRegisterForArgumentIncludingThis(1, registerOffset))));
            return CallOptimizationResult::Inlined;
        }

        case MinIntrinsic:
        case MaxIntrinsic:
            handleMinMax(resultOperand, intrinsic == MinIntrinsic ? ArithMin : ArithMax, registerOffset, argumentCountIncludingThis, insertChecks);
            didSetResult = true;
            return CallOptimizationResult::Inlined;

#define DFG_ARITH_UNARY(capitalizedName, lowerName) \
        case capitalizedName##Intrinsic:
        FOR_EACH_ARITH_UNARY_OP(DFG_ARITH_UNARY)
#undef DFG_ARITH_UNARY
        {
            if (argumentCountIncludingThis == 1) {
                insertChecks();
                setResult(addToGraph(JSConstant, OpInfo(m_constantNaN)));
                return CallOptimizationResult::Inlined;
            }
            Arith::UnaryType type = Arith::UnaryType::Sin;
            switch (intrinsic) {
#define DFG_ARITH_UNARY(capitalizedName, lowerName) \
            case capitalizedName##Intrinsic: \
                type = Arith::UnaryType::capitalizedName; \
                break;
            FOR_EACH_ARITH_UNARY_OP(DFG_ARITH_UNARY)
#undef DFG_ARITH_UNARY
            default:
                RELEASE_ASSERT_NOT_REACHED();
            }
            insertChecks();
            setResult(addToGraph(ArithUnary, OpInfo(static_cast<std::underlying_type<Arith::UnaryType>::type>(type)), get(virtualRegisterForArgumentIncludingThis(1, registerOffset))));
            return CallOptimizationResult::Inlined;
        }

        case FRoundIntrinsic:
        case F16RoundIntrinsic:
        case SqrtIntrinsic: {
            if (argumentCountIncludingThis == 1) {
                insertChecks();
                setResult(addToGraph(JSConstant, OpInfo(m_constantNaN)));
                return CallOptimizationResult::Inlined;
            }

            NodeType nodeType = Unreachable;
            switch (intrinsic) {
            case FRoundIntrinsic:
                nodeType = ArithFRound;
                break;
            case F16RoundIntrinsic:
                nodeType = ArithF16Round;
                if (!CCallHelpers::supportsFloat16(CPUFeatureSet::host()))
                    return CallOptimizationResult::DidNothing;
                break;
            case SqrtIntrinsic:
                nodeType = ArithSqrt;
                break;
            default:
                RELEASE_ASSERT_NOT_REACHED();
            }
            insertChecks();
            setResult(addToGraph(nodeType, get(virtualRegisterForArgumentIncludingThis(1, registerOffset))));
            return CallOptimizationResult::Inlined;
        }

        case PowIntrinsic: {
            if (argumentCountIncludingThis == 1) {
                // Math.pow() returns NaN.
                insertChecks();
                setResult(addToGraph(JSConstant, OpInfo(m_constantNaN)));
                return CallOptimizationResult::Inlined;
            }
            if (argumentCountIncludingThis == 2) {
                // Math.pow(x) returns NaN, but ToNumber(x) may have side effects.
                insertChecks();
                addToGraph(Phantom, Edge(get(virtualRegisterForArgumentIncludingThis(1, registerOffset)), NumberUse));
                setResult(addToGraph(JSConstant, OpInfo(m_constantNaN)));
                return CallOptimizationResult::Inlined;
            }
            insertChecks();
            VirtualRegister xOperand = virtualRegisterForArgumentIncludingThis(1, registerOffset);
            VirtualRegister yOperand = virtualRegisterForArgumentIncludingThis(2, registerOffset);
            setResult(addToGraph(ArithPow, get(xOperand), get(yOperand)));
            return CallOptimizationResult::Inlined;
        }

        case TypedArrayEntriesIntrinsic:
        case TypedArrayKeysIntrinsic:
        case TypedArrayValuesIntrinsic: {
            if (m_inlineStackTop->m_exitProfile.hasExitSite(m_currentIndex, BadIndexingType)
                || m_inlineStackTop->m_exitProfile.hasExitSite(m_currentIndex, BadType))
                return CallOptimizationResult::DidNothing;

            ArrayMode mode = getArrayMode(Array::Read);
            if (!mode.isSomeTypedArrayView() || mode.mayBeResizableOrGrowableSharedTypedArray())
                return CallOptimizationResult::DidNothing;

            addToGraph(CheckArray, OpInfo(mode.asWord()), get(virtualRegisterForArgumentIncludingThis(0, registerOffset)));
            addToGraph(CheckDetached, get(virtualRegisterForArgumentIncludingThis(0, registerOffset)));
            [[fallthrough]];
        }

        case ArrayEntriesIntrinsic:
        case ArrayKeysIntrinsic:
        case ArrayValuesIntrinsic: {
            JSGlobalObject* globalObject = m_graph.globalObjectFor(currentNodeOrigin().semantic);

            insertChecks();

            std::optional<IterationKind> kind = iterationKindForIntrinsic(intrinsic);
            RELEASE_ASSERT(!!kind);

            // Add the constant before exit becomes invalid because we may want to insert (redundant) checks on it in Fixup.
            Node* kindNode = jsConstant(jsNumber(static_cast<uint32_t>(*kind)));

            Node* thisValue = addToGraph(ToThis, OpInfo(ECMAMode::strict()), OpInfo(getPrediction()), get(virtualRegisterForArgumentIncludingThis(0, registerOffset)));
            // We don't have an existing error string.
            unsigned errorStringIndex = UINT32_MAX;
            Node* object = addToGraph(ToObject, OpInfo(errorStringIndex), OpInfo(SpecNone), thisValue);

            Node* iterator = addToGraph(NewInternalFieldObject, OpInfo(m_graph.registerStructure(globalObject->arrayIteratorStructure())));

            addToGraph(PutInternalField, OpInfo(static_cast<uint32_t>(JSArrayIterator::Field::IteratedObject)), iterator, object);
            addToGraph(PutInternalField, OpInfo(static_cast<uint32_t>(JSArrayIterator::Field::Kind)), iterator, kindNode);

            setResult(iterator);
            return CallOptimizationResult::Inlined;
        }

        case TypedArraySetIntrinsic: {
            if (argumentCountIncludingThis < 2)
                return CallOptimizationResult::DidNothing;

            if (m_inlineStackTop->m_exitProfile.hasExitSite(m_currentIndex, BadIndexingType)
                || m_inlineStackTop->m_exitProfile.hasExitSite(m_currentIndex, BadType)
                || m_inlineStackTop->m_exitProfile.hasExitSite(m_currentIndex, OutOfBounds)
                || m_inlineStackTop->m_exitProfile.hasExitSite(m_currentIndex, UnexpectedResizableArrayBufferView))
                return CallOptimizationResult::DidNothing;

            ArrayMode mode = getArrayMode(Array::Write);
            if (!mode.isSomeTypedArrayView() || mode.type() == Array::AnyTypedArray || mode.mayBeResizableOrGrowableSharedTypedArray())
                return CallOptimizationResult::DidNothing;

            insertChecks();

            Node* base = get(virtualRegisterForArgumentIncludingThis(0, registerOffset));
            Node* source = get(virtualRegisterForArgumentIncludingThis(1, registerOffset));
            Node* offset = argumentCountIncludingThis > 2 ? get(virtualRegisterForArgumentIncludingThis(2, registerOffset)) : jsConstant(jsNumber(0));
            addToGraph(CheckArray, OpInfo(mode.asWord()), base);
            addToGraph(CheckArray, OpInfo(mode.asWord()), source);
            addToGraph(TypedArraySet, OpInfo(mode.typedArrayType()), base, source, offset);
            setResult(addToGraph(JSConstant, OpInfo(m_constantUndefined)));
            return CallOptimizationResult::Inlined;
        }

        case ArrayPushIntrinsic: {
            if (static_cast<unsigned>(argumentCountIncludingThis) >= MIN_SPARSE_ARRAY_INDEX)
                return CallOptimizationResult::DidNothing;

            ArrayMode arrayMode = getArrayMode(Array::Read);
            // push() with no arguments becomes GetArrayLength, which does not throw for an array that is frozen in copy-on-write storage. Keep Array::Write for it.
            if (argumentCountIncludingThis == 1 || (arrayMode.type() != Array::Int32 && arrayMode.type() != Array::Double && arrayMode.type() != Array::Contiguous))
                arrayMode = getArrayMode(Array::Write);
            if (!arrayMode.isJSArray())
                return CallOptimizationResult::DidNothing;

            // push() with no arguments still sets length, which throws when length is not writable.
            // Only ArrayStorage arrays can have such a length, so leave those to the generic call.
            if (argumentCountIncludingThis == 1 && !arrayModeImpliesWritableLength(arrayMode.type()))
                return CallOptimizationResult::DidNothing;

            insertChecks();

            addVarArgChild(nullptr); // For storage.
            for (int i = 0; i < argumentCountIncludingThis; ++i)
                addVarArgChild(get(virtualRegisterForArgumentIncludingThis(i, registerOffset)));
            Node* arrayPush = addToGraph(Node::VarArg, ArrayPush, OpInfo(arrayMode.asWord()), OpInfo(prediction));
            setResult(arrayPush);
            return CallOptimizationResult::Inlined;
        }

        case ArrayUnshiftIntrinsic: {
            if (static_cast<unsigned>(argumentCountIncludingThis) >= MIN_SPARSE_ARRAY_INDEX)
                return CallOptimizationResult::DidNothing;

            ArrayMode arrayMode = getArrayMode(Array::Write);
            if (!arrayMode.isJSArray())
                return CallOptimizationResult::DidNothing;
            switch (arrayMode.type()) {
            case Array::Int32:
            case Array::Double:
            case Array::Contiguous: {
                insertChecks();
                addVarArgChild(nullptr); // For storage.
                for (int i = 0; i < argumentCountIncludingThis; ++i)
                    addVarArgChild(get(virtualRegisterForArgumentIncludingThis(i, registerOffset)));
                Node* arrayUnshift = addToGraph(Node::VarArg, ArrayUnshift, OpInfo(arrayMode.asWord()), OpInfo(prediction));
                setResult(arrayUnshift);
                return CallOptimizationResult::Inlined;
            }

            default:
                return CallOptimizationResult::DidNothing;
            }
        }

        case ArraySliceIntrinsic: {
            if (argumentCountIncludingThis < 1)
                return CallOptimizationResult::DidNothing;

            if (m_inlineStackTop->m_exitProfile.hasExitSite(m_currentIndex, BadConstantCache)
                || m_inlineStackTop->m_exitProfile.hasExitSite(m_currentIndex, BadCache)
                || m_inlineStackTop->m_exitProfile.hasExitSite(m_currentIndex, BadType))
                return CallOptimizationResult::DidNothing;

            ArrayMode arrayMode = getArrayMode(Array::Read);
            if (!arrayMode.isJSArray())
                return CallOptimizationResult::DidNothing;

            if (!arrayMode.isJSArrayWithOriginalStructure())
                return CallOptimizationResult::DidNothing;

            switch (arrayMode.type()) {
            case Array::Double:
            case Array::Int32:
            case Array::Contiguous: {
                JSGlobalObject* globalObject = m_graph.globalObjectFor(currentNodeOrigin().semantic);
                // FIXME: We could easily relax the Array/Object.prototype transition as long as we OSR exitted if we saw a hole.
                // https://bugs.webkit.org/show_bug.cgi?id=173171
                if (globalObject->arraySpeciesWatchpointSet().state() == IsWatched
                    && globalObject->havingABadTimeWatchpointSet().isStillValid()
                    && globalObject->arrayPrototypeChainIsSaneWatchpointSet().state() == IsWatched) {
                    m_graph.watchpoints().addLazily(globalObject->arraySpeciesWatchpointSet());
                    m_graph.watchpoints().addLazily(globalObject->havingABadTimeWatchpointSet());
                    m_graph.watchpoints().addLazily(globalObject->arrayPrototypeChainIsSaneWatchpointSet());

                    insertChecks();

                    Node* array = get(virtualRegisterForArgumentIncludingThis(0, registerOffset));
                    // We do a few things here to prove that we aren't skipping doing side-effects in an observable way:
                    // 1. We ensure that the "constructor" property hasn't been changed (because the observable
                    // effects of slice require that we perform a Get(array, "constructor") and we can skip
                    // that if we're an original array structure.
                    //
                    // 2. We check that the array we're calling slice on has the same global object as the lexical
                    // global object that this code is running in. This requirement is necessary because we setup the
                    // watchpoints above on the lexical global object. This means that code that calls slice on
                    // arrays produced by other global objects won't get this optimization. We could relax this
                    // requirement in the future by checking that the watchpoint hasn't fired at runtime in the code
                    // we generate instead of registering it as a watchpoint that would invalidate the compilation.
                    //
                    // 3. By proving we're an original array structure, we guarantee that the incoming array
                    // isn't a subclass of Array.

                    StructureSet structureSet;
                    structureSet.add(globalObject->originalArrayStructureForIndexingType(ArrayWithInt32));
                    structureSet.add(globalObject->originalArrayStructureForIndexingType(ArrayWithContiguous));
                    structureSet.add(globalObject->originalArrayStructureForIndexingType(ArrayWithDouble));
                    structureSet.add(globalObject->originalArrayStructureForIndexingType(CopyOnWriteArrayWithInt32));
                    structureSet.add(globalObject->originalArrayStructureForIndexingType(CopyOnWriteArrayWithContiguous));
                    structureSet.add(globalObject->originalArrayStructureForIndexingType(CopyOnWriteArrayWithDouble));
                    addToGraph(CheckStructure, OpInfo(m_graph.addStructureSet(structureSet)), array);

                    addVarArgChild(array);
                    if (argumentCountIncludingThis >= 2)
                        addVarArgChild(get(virtualRegisterForArgumentIncludingThis(1, registerOffset))); // Start index.
                    if (argumentCountIncludingThis >= 3)
                        addVarArgChild(get(virtualRegisterForArgumentIncludingThis(2, registerOffset))); // End index.
                    addVarArgChild(Edge(addToGraph(GetButterfly, array), KnownStorageUse));

                    Node* arraySlice = addToGraph(Node::VarArg, ArraySlice, OpInfo(), OpInfo());
                    setResult(arraySlice);
                    return CallOptimizationResult::Inlined;
                }

                return CallOptimizationResult::DidNothing;
            }
            default:
                return CallOptimizationResult::DidNothing;
            }

            RELEASE_ASSERT_NOT_REACHED();
            return CallOptimizationResult::DidNothing;
        }

        case ArraySpliceIntrinsic: {
            if (argumentCountIncludingThis < 3)
                return CallOptimizationResult::DidNothing;

            // Currently we only handle extracting pattern `array.splice(x, y)` in a super fast manner.
            if (m_inlineStackTop->m_exitProfile.hasExitSite(m_currentIndex, BadConstantCache)
                || m_inlineStackTop->m_exitProfile.hasExitSite(m_currentIndex, BadCache)
                || m_inlineStackTop->m_exitProfile.hasExitSite(m_currentIndex, BadType))
                return CallOptimizationResult::DidNothing;

            ArrayMode arrayMode = getArrayMode(Array::Read);
            if (!arrayMode.isJSArray())
                return CallOptimizationResult::DidNothing;

            insertChecks();

            for (int i = 0; i < argumentCountIncludingThis; ++i)
                addVarArgChild(get(virtualRegisterForArgumentIncludingThis(i, registerOffset)));
            setResult(addToGraph(Node::VarArg, ArraySplice, OpInfo(), OpInfo(prediction)));
            return CallOptimizationResult::Inlined;
        }

        case ArrayConcatIntrinsic: {
            if (argumentCountIncludingThis != 2)
                return CallOptimizationResult::DidNothing;

            if (m_inlineStackTop->m_exitProfile.hasExitSite(m_currentIndex, BadConstantCache)
                || m_inlineStackTop->m_exitProfile.hasExitSite(m_currentIndex, BadCache)
                || m_inlineStackTop->m_exitProfile.hasExitSite(m_currentIndex, BadType)
                || m_inlineStackTop->m_exitProfile.hasExitSite(m_currentIndex, ExoticObjectMode))
                return CallOptimizationResult::DidNothing;

            ArrayMode arrayMode = getArrayMode(Array::Read);
            if (!arrayMode.isJSArray())
                return CallOptimizationResult::DidNothing;

            if (!arrayMode.isJSArrayWithOriginalStructure())
                return CallOptimizationResult::DidNothing;

            switch (arrayMode.type()) {
            case Array::Double:
            case Array::Int32:
            case Array::Contiguous: {
                JSGlobalObject* globalObject = m_graph.globalObjectFor(currentNodeOrigin().semantic);
                if (globalObject->arraySpeciesWatchpointSet().state() != IsWatched
                    || !globalObject->havingABadTimeWatchpointSet().isStillValid()
                    || globalObject->arrayPrototypeChainIsSaneWatchpointSet().state() != IsWatched
                    || globalObject->arrayIsConcatSpreadableWatchpointSet().state() != IsWatched)
                    return CallOptimizationResult::DidNothing;

                m_graph.watchpoints().addLazily(globalObject->arraySpeciesWatchpointSet());
                m_graph.watchpoints().addLazily(globalObject->havingABadTimeWatchpointSet());
                m_graph.watchpoints().addLazily(globalObject->arrayPrototypeChainIsSaneWatchpointSet());
                m_graph.watchpoints().addLazily(globalObject->arrayIsConcatSpreadableWatchpointSet());

                insertChecks();

                Node* receiver = get(virtualRegisterForArgumentIncludingThis(0, registerOffset));
                Node* argument = get(virtualRegisterForArgumentIncludingThis(1, registerOffset));

                StructureSet receiverStructureSet;
                receiverStructureSet.add(globalObject->originalArrayStructureForIndexingType(ArrayWithUndecided));
                receiverStructureSet.add(globalObject->originalArrayStructureForIndexingType(ArrayWithInt32));
                receiverStructureSet.add(globalObject->originalArrayStructureForIndexingType(ArrayWithContiguous));
                receiverStructureSet.add(globalObject->originalArrayStructureForIndexingType(ArrayWithDouble));
                receiverStructureSet.add(globalObject->originalArrayStructureForIndexingType(CopyOnWriteArrayWithInt32));
                receiverStructureSet.add(globalObject->originalArrayStructureForIndexingType(CopyOnWriteArrayWithContiguous));
                receiverStructureSet.add(globalObject->originalArrayStructureForIndexingType(CopyOnWriteArrayWithDouble));
                addToGraph(CheckStructure, OpInfo(m_graph.addStructureSet(receiverStructureSet)), receiver);

                Node* node = addToGraph(ArrayConcatAppendOne, OpInfo(), OpInfo(prediction), receiver, argument);
                setResult(node);
                return CallOptimizationResult::Inlined;
            }
            default:
                return CallOptimizationResult::DidNothing;
            }

            RELEASE_ASSERT_NOT_REACHED();
            return CallOptimizationResult::DidNothing;
        }

        case ArrayIncludesIntrinsic:
        case ArrayIndexOfIntrinsic: {
            if (argumentCountIncludingThis < 2)
                return CallOptimizationResult::DidNothing;

            if (m_inlineStackTop->m_exitProfile.hasExitSite(m_currentIndex, BadIndexingType)
                || m_inlineStackTop->m_exitProfile.hasExitSite(m_currentIndex, BadConstantCache)
                || m_inlineStackTop->m_exitProfile.hasExitSite(m_currentIndex, BadCache))
                return CallOptimizationResult::DidNothing;

            // index parameter's BadType is critical. But the other ones can be relaxed, so not giving up optimization.
            if (m_inlineStackTop->m_exitProfile.hasExitSite(m_currentIndex, BadType) && argumentCountIncludingThis > 2)
                return CallOptimizationResult::DidNothing;

            ArrayMode arrayMode = getArrayMode(Array::Read);
            if (!arrayMode.isJSArray())
                return CallOptimizationResult::DidNothing;

            if (!arrayMode.isJSArrayWithOriginalStructure()) {
                if (arrayMode.type() != Array::Contiguous)
                    return CallOptimizationResult::DidNothing;
                if (!profiledArrayMayBeRegExpMatchesArray())
                    return CallOptimizationResult::DidNothing;
                JSGlobalObject* globalObject = m_graph.globalObjectFor(currentNodeOrigin().semantic);
                if (!globalObject->havingABadTimeWatchpointSet().isStillValid())
                    return CallOptimizationResult::DidNothing;
                if (globalObject->regExpMatchesArrayStructure()->indexingType() != ArrayWithContiguous || globalObject->regExpMatchesArrayWithIndicesStructure()->indexingType() != ArrayWithContiguous)
                    return CallOptimizationResult::DidNothing;
            }

            // We do not want to convert arrays into one type just to perform indexOf.
            if (arrayMode.doesConversion())
                return CallOptimizationResult::DidNothing;

            switch (arrayMode.type()) {
            case Array::Double:
            case Array::Int32:
            case Array::Contiguous: {
                JSGlobalObject* globalObject = m_graph.globalObjectFor(currentNodeOrigin().semantic);
                // FIXME: We could easily relax the Array/Object.prototype transition as long as we OSR exitted if we saw a hole.
                // https://bugs.webkit.org/show_bug.cgi?id=173171
                if (globalObject->arrayPrototypeChainIsSaneWatchpointSet().state() == IsWatched) {
                    m_graph.watchpoints().addLazily(globalObject->arrayPrototypeChainIsSaneWatchpointSet());

                    insertChecks();

                    Node* array = get(virtualRegisterForArgumentIncludingThis(0, registerOffset));
                    if (!arrayMode.isJSArrayWithOriginalStructure()) {
                        // The guards above ensure that we get here with a non-original structure only when speculating that the array is a RegExp matches array.
                        m_graph.watchpoints().addLazily(globalObject->havingABadTimeWatchpointSet());
                        StructureSet structureSet;
                        structureSet.add(globalObject->regExpMatchesArrayStructure());
                        structureSet.add(globalObject->regExpMatchesArrayWithIndicesStructure());
                        addToGraph(CheckStructure, OpInfo(m_graph.addStructureSet(structureSet)), array);
                    }
                    addVarArgChild(array);
                    addVarArgChild(get(virtualRegisterForArgumentIncludingThis(1, registerOffset))); // Search element.
                    if (argumentCountIncludingThis >= 3)
                        addVarArgChild(get(virtualRegisterForArgumentIncludingThis(2, registerOffset))); // Start index.
                    addVarArgChild(nullptr);

                    Node* node = intrinsic == ArrayIncludesIntrinsic
                        ? addToGraph(Node::VarArg, ArrayIncludes, OpInfo(arrayMode.asWord()), OpInfo())
                        : addToGraph(Node::VarArg, ArrayIndexOf, OpInfo(arrayMode.asWord()), OpInfo());
                    setResult(node);
                    return CallOptimizationResult::Inlined;
                }

                return CallOptimizationResult::DidNothing;
            }
            default:
                return CallOptimizationResult::DidNothing;
            }

            RELEASE_ASSERT_NOT_REACHED();
            return CallOptimizationResult::DidNothing;

        }

        case ArraySortIntrinsic:
            return handleArraySort(callee, resultOperand, variant, registerOffset, argumentCountIncludingThis, osrExitIndex, prediction, insertChecks, setResult);

        case ArrayJoinIntrinsic: {
            if (m_inlineStackTop->m_exitProfile.hasExitSite(m_currentIndex, BadIndexingType)
                || m_inlineStackTop->m_exitProfile.hasExitSite(m_currentIndex, BadConstantCache)
                || m_inlineStackTop->m_exitProfile.hasExitSite(m_currentIndex, BadCache)
                || m_inlineStackTop->m_exitProfile.hasExitSite(m_currentIndex, BadType)
                || m_inlineStackTop->m_exitProfile.hasExitSite(m_currentIndex, ExoticObjectMode))
                return CallOptimizationResult::DidNothing;

            ArrayMode arrayMode = getArrayMode(Array::Read);
            if (!arrayMode.isJSArray())
                return CallOptimizationResult::DidNothing;

            if (!arrayMode.isJSArrayWithOriginalStructure())
                return CallOptimizationResult::DidNothing;

            if (arrayMode.doesConversion())
                return CallOptimizationResult::DidNothing;

            switch (arrayMode.type()) {
            case Array::Double:
            case Array::Int32:
            case Array::Contiguous: {
                JSGlobalObject* globalObject = m_graph.globalObjectFor(currentNodeOrigin().semantic);
                if (globalObject->arrayPrototypeChainIsSaneWatchpointSet().state() != IsWatched)
                    return CallOptimizationResult::DidNothing;

                Node* separator = nullptr;
                if (argumentCountIncludingThis >= 2) {
                    Node* separatorArg = get(virtualRegisterForArgumentIncludingThis(1, registerOffset));
                    if (separatorArg->op() == JSConstant && separatorArg->asJSValue().isUndefined())
                        separator = nullptr;
                    else
                        separator = separatorArg;
                }

                m_graph.watchpoints().addLazily(globalObject->arrayPrototypeChainIsSaneWatchpointSet());

                insertChecks();

                if (!separator)
                    separator = jsConstant(m_vm->smallStrings.singleCharacterString(','));

                Node* array = get(virtualRegisterForArgumentIncludingThis(0, registerOffset));
                addVarArgChild(array);
                addVarArgChild(separator);
                addVarArgChild(nullptr); // Filled in by fixup phase as the storage edge.

                Node* join = addToGraph(Node::VarArg, ArrayJoin, OpInfo(arrayMode.asWord()), OpInfo(prediction));
                setResult(join);
                return CallOptimizationResult::Inlined;
            }
            default:
                return CallOptimizationResult::DidNothing;
            }

            RELEASE_ASSERT_NOT_REACHED();
            return CallOptimizationResult::DidNothing;
        }

        case ArrayPopIntrinsic: {
            ArrayMode arrayMode = getArrayMode(Array::Write);
            if (!arrayMode.isJSArray())
                return CallOptimizationResult::DidNothing;
            switch (arrayMode.type()) {
            case Array::Int32:
            case Array::Double:
            case Array::Contiguous:
            case Array::ArrayStorage: {
                insertChecks();
                Node* arrayPop = addToGraph(ArrayPop, OpInfo(arrayMode.asWord()), OpInfo(prediction), get(virtualRegisterForArgumentIncludingThis(0, registerOffset)));
                setResult(arrayPop);
                return CallOptimizationResult::Inlined;
            }

            default:
                return CallOptimizationResult::DidNothing;
            }
        }

        case ArrayShiftIntrinsic: {
            ArrayMode arrayMode = getArrayMode(Array::Write);
            if (!arrayMode.isJSArray())
                return CallOptimizationResult::DidNothing;
            switch (arrayMode.type()) {
            case Array::Int32:
            case Array::Double:
            case Array::Contiguous: {
                insertChecks();
                Node* arrayShift = addToGraph(ArrayShift, OpInfo(arrayMode.asWord()), OpInfo(prediction), get(virtualRegisterForArgumentIncludingThis(0, registerOffset)));
                setResult(arrayShift);
                return CallOptimizationResult::Inlined;
            }

            default:
                return CallOptimizationResult::DidNothing;
            }
        }

        case ArrayConstructorOfIntrinsic: {
            if (m_inlineStackTop->m_exitProfile.hasExitSite(m_currentIndex, BadConstantValue))
                return CallOptimizationResult::DidNothing;

            JSGlobalObject* globalObject = m_inlineStackTop->m_codeBlock->globalObject();

            insertChecks();

            FrozenValue* arrayConstructor = m_graph.freeze(globalObject->arrayConstructor());
            Node* thisValue = get(virtualRegisterForArgumentIncludingThis(0, registerOffset));
            addToGraph(CheckIsConstant, OpInfo(arrayConstructor), Edge(thisValue, CellUse));

            for (int i = 1; i < argumentCountIncludingThis; ++i)
                addVarArgChild(get(virtualRegisterForArgumentIncludingThis(i, registerOffset)));
            Node* arrayConstructorOf = addToGraph(Node::VarArg, NewArray, OpInfo(ArrayWithUndecided), OpInfo(argumentCountIncludingThis - 1));
            setResult(arrayConstructorOf);

            return CallOptimizationResult::Inlined;
        }

        case ArrayIsArrayIntrinsic: {
            if (argumentCountIncludingThis < 2)
                return CallOptimizationResult::DidNothing;

            insertChecks();
            setResult(addToGraph(ArrayIsArray, get(virtualRegisterForArgumentIncludingThis(1, registerOffset))));
            return CallOptimizationResult::Inlined;
        }

        case ErrorIsErrorIntrinsic: {
            if (argumentCountIncludingThis < 2)
                return CallOptimizationResult::DidNothing;

            insertChecks();
            setResult(addToGraph(IsCellWithType, OpInfo(JSTypeRange { ErrorInstanceType, ErrorInstanceType }), get(virtualRegisterForArgumentIncludingThis(1, registerOffset))));
            return CallOptimizationResult::Inlined;
        }

        case AtomicsAddIntrinsic:
        case AtomicsAndIntrinsic:
        case AtomicsCompareExchangeIntrinsic:
        case AtomicsExchangeIntrinsic:
        case AtomicsIsLockFreeIntrinsic:
        case AtomicsLoadIntrinsic:
        case AtomicsOrIntrinsic:
        case AtomicsStoreIntrinsic:
        case AtomicsSubIntrinsic:
        case AtomicsXorIntrinsic: {
            
            NodeType op = LastNodeType;
            Array::Action action = Array::Write;
            unsigned numArgs = 0; // Number of actual args; we add one for the backing store pointer.
            switch (intrinsic) {
            case AtomicsAddIntrinsic:
                op = AtomicsAdd;
                numArgs = 3;
                break;
            case AtomicsAndIntrinsic:
                op = AtomicsAnd;
                numArgs = 3;
                break;
            case AtomicsCompareExchangeIntrinsic:
                op = AtomicsCompareExchange;
                numArgs = 4;
                break;
            case AtomicsExchangeIntrinsic:
                op = AtomicsExchange;
                numArgs = 3;
                break;
            case AtomicsIsLockFreeIntrinsic:
                // This gets no backing store, but we need no special logic for this since this also does
                // not need varargs.
                op = AtomicsIsLockFree;
                numArgs = 1;
                break;
            case AtomicsLoadIntrinsic:
                op = AtomicsLoad;
                numArgs = 2;
                action = Array::Read;
                break;
            case AtomicsOrIntrinsic:
                op = AtomicsOr;
                numArgs = 3;
                break;
            case AtomicsStoreIntrinsic:
                op = AtomicsStore;
                numArgs = 3;
                break;
            case AtomicsSubIntrinsic:
                op = AtomicsSub;
                numArgs = 3;
                break;
            case AtomicsXorIntrinsic:
                op = AtomicsXor;
                numArgs = 3;
                break;
            default:
                RELEASE_ASSERT_NOT_REACHED();
                break;
            }
            
            if (static_cast<unsigned>(argumentCountIncludingThis) < 1 + numArgs)
                return CallOptimizationResult::DidNothing;

            if (m_inlineStackTop->m_exitProfile.hasExitSite(m_currentIndex, BadIndexingType)
                || m_inlineStackTop->m_exitProfile.hasExitSite(m_currentIndex, BadConstantCache)
                || m_inlineStackTop->m_exitProfile.hasExitSite(m_currentIndex, BadCache)
                || m_inlineStackTop->m_exitProfile.hasExitSite(m_currentIndex, BadType)
                || m_inlineStackTop->m_exitProfile.hasExitSite(m_currentIndex, OutOfBounds))
                return CallOptimizationResult::DidNothing;
            
            insertChecks();
            
            for (unsigned i = 0; i < numArgs; ++i)
                addVarArgChild(get(virtualRegisterForArgumentIncludingThis(1 + i, registerOffset)));
            addVarArgChild(nullptr); // For storage edge.
            Node* resultNode = addToGraph(Node::VarArg, op, OpInfo(ArrayMode(Array::SelectUsingPredictions, action).asWord()), OpInfo(prediction));
            
            setResult(resultNode);
            return CallOptimizationResult::Inlined;
        }

        case ParseIntIntrinsic: {
            if (argumentCountIncludingThis < 2)
                return CallOptimizationResult::DidNothing;

            if (m_inlineStackTop->m_exitProfile.hasExitSite(m_currentIndex, BadConstantValue) || m_inlineStackTop->m_exitProfile.hasExitSite(m_currentIndex, BadType))
                return CallOptimizationResult::DidNothing;

            insertChecks();
            VirtualRegister valueOperand = virtualRegisterForArgumentIncludingThis(1, registerOffset);
            Node* parseInt;
            if (argumentCountIncludingThis == 2)
                parseInt = addToGraph(ParseInt, OpInfo(), OpInfo(prediction), get(valueOperand));
            else {
                ASSERT(argumentCountIncludingThis > 2);
                VirtualRegister radixOperand = virtualRegisterForArgumentIncludingThis(2, registerOffset);
                parseInt = addToGraph(ParseInt, OpInfo(), OpInfo(prediction), get(valueOperand), get(radixOperand));
            }
            setResult(parseInt);
            return CallOptimizationResult::Inlined;
        }

        case CharCodeAtIntrinsic: {
            if (argumentCountIncludingThis < 1)
                return CallOptimizationResult::DidNothing;

            if (m_inlineStackTop->m_exitProfile.hasExitSite(m_currentIndex, Uncountable) || m_inlineStackTop->m_exitProfile.hasExitSite(m_currentIndex, BadType))
                return CallOptimizationResult::DidNothing;

            insertChecks();
            VirtualRegister thisOperand = virtualRegisterForArgumentIncludingThis(0, registerOffset);
            Node* index = argumentCountIncludingThis == 1
                ? jsConstant(jsNumber(0))
                : get(virtualRegisterForArgumentIncludingThis(1, registerOffset));
            Node* charCode = addToGraph(StringCharCodeAt, OpInfo(ArrayMode(Array::String, Array::Read).asWord()), get(thisOperand), index);

            setResult(charCode);
            return CallOptimizationResult::Inlined;
        }

        case StringPrototypeCodePointAtIntrinsic: {
            if (argumentCountIncludingThis < 1)
                return CallOptimizationResult::DidNothing;

            if (m_inlineStackTop->m_exitProfile.hasExitSite(m_currentIndex, Uncountable) || m_inlineStackTop->m_exitProfile.hasExitSite(m_currentIndex, BadType))
                return CallOptimizationResult::DidNothing;

            insertChecks();
            VirtualRegister thisOperand = virtualRegisterForArgumentIncludingThis(0, registerOffset);
            Node* index = argumentCountIncludingThis == 1
                ? jsConstant(jsNumber(0))
                : get(virtualRegisterForArgumentIncludingThis(1, registerOffset));
            Node* result = addToGraph(StringCodePointAt, OpInfo(ArrayMode(Array::String, Array::Read).asWord()), get(thisOperand), index);

            setResult(result);
            return CallOptimizationResult::Inlined;
        }

        case StringPrototypeIndexOfIntrinsic:
        case StringPrototypeIncludesIntrinsic: {
            if (argumentCountIncludingThis < 2)
                return CallOptimizationResult::DidNothing;

            if (m_inlineStackTop->m_exitProfile.hasExitSite(m_currentIndex, Uncountable) || m_inlineStackTop->m_exitProfile.hasExitSite(m_currentIndex, BadType))
                return CallOptimizationResult::DidNothing;

            insertChecks();
            Node* thisValue = get(virtualRegisterForArgumentIncludingThis(0, registerOffset));
            Node* search = get(virtualRegisterForArgumentIncludingThis(1, registerOffset));
            Node* result = nullptr;
            if (argumentCountIncludingThis == 2)
                result = addToGraph(StringIndexOf, OpInfo(ArrayMode(Array::String, Array::Read).asWord()), thisValue, search);
            else {
                Node* index = get(virtualRegisterForArgumentIncludingThis(2, registerOffset));
                result = addToGraph(StringIndexOf, OpInfo(ArrayMode(Array::String, Array::Read).asWord()), thisValue, search, index);
            }

            if (intrinsic == StringPrototypeIncludesIntrinsic)
                result = addToGraph(LogicalNot, addToGraph(CompareStrictEq, result, jsConstant(jsNumber(-1))));

            setResult(result);
            return CallOptimizationResult::Inlined;
        }

        case StringPrototypeLastIndexOfIntrinsic: {
            if (argumentCountIncludingThis < 2)
                return CallOptimizationResult::DidNothing;

            if (m_inlineStackTop->m_exitProfile.hasExitSite(m_currentIndex, Uncountable) || m_inlineStackTop->m_exitProfile.hasExitSite(m_currentIndex, BadType))
                return CallOptimizationResult::DidNothing;

            insertChecks();
            Node* thisValue = get(virtualRegisterForArgumentIncludingThis(0, registerOffset));
            Node* search = get(virtualRegisterForArgumentIncludingThis(1, registerOffset));
            Node* result = nullptr;
            if (argumentCountIncludingThis == 2)
                result = addToGraph(StringLastIndexOf, OpInfo(ArrayMode(Array::String, Array::Read).asWord()), thisValue, search);
            else {
                Node* index = get(virtualRegisterForArgumentIncludingThis(2, registerOffset));
                result = addToGraph(StringLastIndexOf, OpInfo(ArrayMode(Array::String, Array::Read).asWord()), thisValue, search, index);
            }

            setResult(result);
            return CallOptimizationResult::Inlined;
        }

        case StringPrototypeSplitIntrinsic: {
            if (argumentCountIncludingThis < 2)
                return CallOptimizationResult::DidNothing;

            if (m_inlineStackTop->m_exitProfile.hasExitSite(m_currentIndex, BadType))
                return CallOptimizationResult::DidNothing;

            if (m_inlineStackTop->m_exitProfile.hasExitSite(m_currentIndex, BadConstantValue))
                return CallOptimizationResult::DidNothing;

            if (!m_graph.isWatchingStringSymbolSplitWatchpoint(currentCodeOrigin()))
                return CallOptimizationResult::DidNothing;

            Node* separator = get(virtualRegisterForArgumentIncludingThis(1, registerOffset));

            insertChecks();
            Node* thisValue = get(virtualRegisterForArgumentIncludingThis(0, registerOffset));
            Node* limit = argumentCountIncludingThis >= 3 ? get(virtualRegisterForArgumentIncludingThis(2, registerOffset)) : jsConstant(jsUndefined());
            Node* result = addToGraph(StringSplit, thisValue, separator, limit);
            setResult(result);
            return CallOptimizationResult::Inlined;
        }

        case StringPrototypeMatchIntrinsic: {
            if (argumentCountIncludingThis < 2)
                return CallOptimizationResult::DidNothing;

            if (m_inlineStackTop->m_exitProfile.hasExitSite(m_currentIndex, BadType))
                return CallOptimizationResult::DidNothing;

            if (m_inlineStackTop->m_exitProfile.hasExitSite(m_currentIndex, BadConstantValue))
                return CallOptimizationResult::DidNothing;

            if (m_inlineStackTop->m_exitProfile.hasExitSite(m_currentIndex, BadCache))
                return CallOptimizationResult::DidNothing;

            if (!m_graph.isWatchingStringSymbolMatchWatchpoint(currentCodeOrigin()))
                return CallOptimizationResult::DidNothing;

            insertChecks();
            Node* thisValue = get(virtualRegisterForArgumentIncludingThis(0, registerOffset));
            Node* regexp = get(virtualRegisterForArgumentIncludingThis(1, registerOffset));
            Node* result = addToGraph(StringMatch, thisValue, regexp);
            setResult(result);
            return CallOptimizationResult::Inlined;
        }

        case StringPrototypeSearchIntrinsic: {
            if (argumentCountIncludingThis < 2)
                return CallOptimizationResult::DidNothing;

            if (m_inlineStackTop->m_exitProfile.hasExitSite(m_currentIndex, BadType))
                return CallOptimizationResult::DidNothing;

            if (m_inlineStackTop->m_exitProfile.hasExitSite(m_currentIndex, BadConstantValue))
                return CallOptimizationResult::DidNothing;

            if (m_inlineStackTop->m_exitProfile.hasExitSite(m_currentIndex, BadCache))
                return CallOptimizationResult::DidNothing;

            if (!m_graph.isWatchingStringSymbolSearchWatchpoint(currentCodeOrigin()))
                return CallOptimizationResult::DidNothing;

            insertChecks();
            Node* thisValue = get(virtualRegisterForArgumentIncludingThis(0, registerOffset));
            Node* regexp = get(virtualRegisterForArgumentIncludingThis(1, registerOffset));
            Node* result = addToGraph(StringSearch, thisValue, regexp);
            setResult(result);
            return CallOptimizationResult::Inlined;
        }

        case StringPrototypeStartsWithIntrinsic:
        case StringPrototypeEndsWithIntrinsic: {
            if (argumentCountIncludingThis < 2)
                return CallOptimizationResult::DidNothing;

            if (m_inlineStackTop->m_exitProfile.hasExitSite(m_currentIndex, Uncountable) || m_inlineStackTop->m_exitProfile.hasExitSite(m_currentIndex, BadType))
                return CallOptimizationResult::DidNothing;

            NodeType nodeType = intrinsic == StringPrototypeStartsWithIntrinsic ? StringStartsWith : StringEndsWith;

            insertChecks();
            Node* thisValue = get(virtualRegisterForArgumentIncludingThis(0, registerOffset));
            Node* search = get(virtualRegisterForArgumentIncludingThis(1, registerOffset));
            Node* result = nullptr;
            if (argumentCountIncludingThis == 2)
                result = addToGraph(nodeType, thisValue, search);
            else {
                Node* position = get(virtualRegisterForArgumentIncludingThis(2, registerOffset));
                result = addToGraph(nodeType, thisValue, search, position);
            }

            setResult(result);
            return CallOptimizationResult::Inlined;
        }

        case CharAtIntrinsic: {
            if (argumentCountIncludingThis < 1)
                return CallOptimizationResult::DidNothing;

            if (m_inlineStackTop->m_exitProfile.hasExitSite(m_currentIndex, BadType))
                return CallOptimizationResult::DidNothing;

            insertChecks();
            VirtualRegister thisOperand = virtualRegisterForArgumentIncludingThis(0, registerOffset);
            Node* index = argumentCountIncludingThis == 1
                ? jsConstant(jsNumber(0))
                : get(virtualRegisterForArgumentIncludingThis(1, registerOffset));
            Node* charCode = addToGraph(StringCharAt, OpInfo(ArrayMode(Array::String, Array::Read).asWord()), get(thisOperand), index);

            setResult(charCode);
            return CallOptimizationResult::Inlined;
        }

        case StringPrototypeAtIntrinsic: {
            if (argumentCountIncludingThis < 1)
                return CallOptimizationResult::DidNothing;

            if (m_inlineStackTop->m_exitProfile.hasExitSite(m_currentIndex, BadType))
                return CallOptimizationResult::DidNothing;

            insertChecks();
            VirtualRegister thisOperand = virtualRegisterForArgumentIncludingThis(0, registerOffset);
            Node* index = argumentCountIncludingThis == 1
                ? jsConstant(jsNumber(0))
                : get(virtualRegisterForArgumentIncludingThis(1, registerOffset));
            bool hasOutOfBoundsExitSite = m_inlineStackTop->m_exitProfile.hasExitSite(m_currentIndex, OutOfBounds);
            Node* node = addToGraph(StringAt, OpInfo(ArrayMode(Array::String, Array::Read, hasOutOfBoundsExitSite ? Array::OutOfBounds : Array::InBounds).asWord()), get(thisOperand), index);

            setResult(node);
            return CallOptimizationResult::Inlined;
        }

        case StringPrototypeLocaleCompareIntrinsic: {
            // Currently, only handling default locale case.
            if (argumentCountIncludingThis != 2)
                return CallOptimizationResult::DidNothing;

            if (m_inlineStackTop->m_exitProfile.hasExitSite(m_currentIndex, BadType))
                return CallOptimizationResult::DidNothing;

            insertChecks();
            VirtualRegister thisOperand = virtualRegisterForArgumentIncludingThis(0, registerOffset);
            VirtualRegister indexOperand = virtualRegisterForArgumentIncludingThis(1, registerOffset);
            setResult(addToGraph(StringLocaleCompare, get(thisOperand), get(indexOperand)));
            return CallOptimizationResult::Inlined;
        }

        case StringPrototypeConcatIntrinsic: {
            if (m_inlineStackTop->m_exitProfile.hasExitSite(m_currentIndex, BadType))
                return CallOptimizationResult::DidNothing;

            insertChecks();
            Node* thisNode = get(virtualRegisterForArgumentIncludingThis(0, registerOffset));

            unsigned numArguments = argumentCountIncludingThis - 1;

            if (!numArguments) {
                addToGraph(Check, Edge(thisNode, StringUse));
                setResult(addToGraph(ToString, thisNode));
                return CallOptimizationResult::Inlined;
            }

            constexpr unsigned maxStrCatArguments = 3;
            Node* operands[AdjacencyList::Size] = { };
            unsigned indexInOperands = 0;

            operands[indexInOperands++] = thisNode;

            for (unsigned i = 0; i < numArguments; ++i) {
                if (indexInOperands == maxStrCatArguments) {
                    operands[0] = addToGraph(StrCat, OpInfo(StringPrototypeConcatIntrinsic), operands[0], operands[1], operands[2]);
                    for (unsigned j = 1; j < AdjacencyList::Size; ++j)
                        operands[j] = nullptr;
                    indexInOperands = 1;
                }
                ASSERT(indexInOperands < AdjacencyList::Size);
                ASSERT(indexInOperands < maxStrCatArguments);
                operands[indexInOperands++] = get(virtualRegisterForArgumentIncludingThis(i + 1, registerOffset));
            }

            setResult(addToGraph(StrCat, OpInfo(StringPrototypeConcatIntrinsic), operands[0], operands[1], operands[2]));
            return CallOptimizationResult::Inlined;
        }

        case Clz32Intrinsic: {
            insertChecks();
            if (argumentCountIncludingThis == 1)
                setResult(addToGraph(JSConstant, OpInfo(m_graph.freeze(jsNumber(32)))));
            else {
                Node* operand = get(virtualRegisterForArgumentIncludingThis(1, registerOffset));
                setResult(addToGraph(ArithClz32, operand));
            }
            return CallOptimizationResult::Inlined;
        }
        case FromCharCodeIntrinsic: {
            if (argumentCountIncludingThis < 2 || argumentCountIncludingThis > 5)
                return CallOptimizationResult::DidNothing;

            if (argumentCountIncludingThis == 2) {
                insertChecks();
                VirtualRegister indexOperand = virtualRegisterForArgumentIncludingThis(1, registerOffset);
                setResult(addToGraph(StringFromCharCode, get(indexOperand)));
                return CallOptimizationResult::Inlined;
            }

            if (m_inlineStackTop->m_exitProfile.hasExitSite(m_currentIndex, BadType))
                return CallOptimizationResult::DidNothing;

            insertChecks();
            Node* operands[AdjacencyList::Size] = { };
            unsigned indexInOperands = 0;
            for (int i = 1; i < argumentCountIncludingThis; ++i) {
                if (indexInOperands == AdjacencyList::Size) {
                    operands[0] = addToGraph(MakeRope, operands[0], operands[1], operands[2]);
                    operands[1] = nullptr;
                    operands[2] = nullptr;
                    indexInOperands = 1;
                }
                Node* code = get(virtualRegisterForArgumentIncludingThis(i, registerOffset));
                operands[indexInOperands++] = addToGraph(StringFromCharCode, Edge(code, Int32Use));
            }

            setResult(addToGraph(MakeRope, operands[0], operands[1], operands[2]));

            return CallOptimizationResult::Inlined;
        }

        case FromCodePointIntrinsic: {
            if (argumentCountIncludingThis != 2)
                return CallOptimizationResult::DidNothing;

            insertChecks();
            VirtualRegister indexOperand = virtualRegisterForArgumentIncludingThis(1, registerOffset);
            Node* result = addToGraph(StringFromCodePoint, get(indexOperand));

            setResult(result);

            return CallOptimizationResult::Inlined;
        }

        case GlobalIsNaNIntrinsic: {
            if (argumentCountIncludingThis < 2)
                return CallOptimizationResult::DidNothing;

            insertChecks();
            setResult(addToGraph(GlobalIsNaN, get(virtualRegisterForArgumentIncludingThis(1, registerOffset))));

            return CallOptimizationResult::Inlined;
        }

        case NumberIsNaNIntrinsic: {
            if (argumentCountIncludingThis < 2)
                return CallOptimizationResult::DidNothing;

            insertChecks();
            setResult(addToGraph(NumberIsNaN, get(virtualRegisterForArgumentIncludingThis(1, registerOffset))));

            return CallOptimizationResult::Inlined;
        }

        case GlobalIsFiniteIntrinsic: {
            if (argumentCountIncludingThis < 2)
                return CallOptimizationResult::DidNothing;

            insertChecks();
            setResult(addToGraph(GlobalIsFinite, get(virtualRegisterForArgumentIncludingThis(1, registerOffset))));

            return CallOptimizationResult::Inlined;
        }

        case NumberIsFiniteIntrinsic: {
            if (argumentCountIncludingThis < 2)
                return CallOptimizationResult::DidNothing;

            insertChecks();
            setResult(addToGraph(NumberIsFinite, get(virtualRegisterForArgumentIncludingThis(1, registerOffset))));

            return CallOptimizationResult::Inlined;
        }

        case NumberIsSafeIntegerIntrinsic: {
            if (argumentCountIncludingThis < 2)
                return CallOptimizationResult::DidNothing;

            insertChecks();
            setResult(addToGraph(NumberIsSafeInteger, get(virtualRegisterForArgumentIncludingThis(1, registerOffset))));

            return CallOptimizationResult::Inlined;
        }

        case RegExpExecIntrinsic: {
            if (argumentCountIncludingThis < 2)
                return CallOptimizationResult::DidNothing;
            
            insertChecks();
            Node* regExpExec = addToGraph(RegExpExec, OpInfo(0), OpInfo(prediction), addToGraph(GetGlobalObject, callee), get(virtualRegisterForArgumentIncludingThis(0, registerOffset)), get(virtualRegisterForArgumentIncludingThis(1, registerOffset)));
            setResult(regExpExec);
            
            return CallOptimizationResult::Inlined;
        }

        case RegExpTestIntrinsic: {
            if (argumentCountIncludingThis < 2)
                return CallOptimizationResult::DidNothing;

            // Don't inline intrinsic if we exited due to one of the primordial RegExp checks failing.
            if (m_inlineStackTop->m_exitProfile.hasExitSite(m_currentIndex, BadType))
                return CallOptimizationResult::DidNothing;

            if (m_inlineStackTop->m_exitProfile.hasExitSite(m_currentIndex, BadCache))
                return CallOptimizationResult::DidNothing;

            JSGlobalObject* globalObject = m_inlineStackTop->m_codeBlock->globalObject();

            if (!globalObject->regExpPrimordialPropertiesWatchpointSet().isStillValid())
                return CallOptimizationResult::DidNothing;

            Structure* regExpStructure = globalObject->regExpStructure();
            m_graph.registerStructure(regExpStructure);
            ASSERT(regExpStructure->storedPrototype().isObject());
            ASSERT(regExpStructure->storedPrototype().asCell()->classInfo() == RegExpPrototype::info());

            FrozenValue* regExpPrototypeObjectValue = m_graph.freeze(regExpStructure->storedPrototype());
            Structure* regExpPrototypeStructure = regExpPrototypeObjectValue->structure();

            auto isRegExpPropertySame = [&] (JSValue primordialProperty, UniquedStringImpl* propertyUID) {
                JSValue currentProperty;
                if (!m_graph.getPrototypeProperty(regExpStructure->storedPrototypeObject(), regExpPrototypeStructure, propertyUID, currentProperty))
                    return false;

                return currentProperty == primordialProperty;
            };

            // Check that RegExp.exec is still the primordial RegExp.prototype.exec
            if (!isRegExpPropertySame(globalObject->regExpProtoExecFunction(), m_vm->propertyNames->exec.impl()))
                return CallOptimizationResult::DidNothing;

            insertChecks();

            // Check that regExpObject is actually a RegExp object.
            Node* regExpObject = get(virtualRegisterForArgumentIncludingThis(0, registerOffset));
            addToGraph(Check, Edge(regExpObject, RegExpObjectUse));

            Node* regExpExec = addToGraph(RegExpTest, OpInfo(0), OpInfo(prediction), addToGraph(GetGlobalObject, callee), regExpObject, get(virtualRegisterForArgumentIncludingThis(1, registerOffset)));
            setResult(regExpExec);

            return CallOptimizationResult::Inlined;
        }

        case RegExpSearchIntrinsic: {
            if (argumentCountIncludingThis < 2)
                return CallOptimizationResult::DidNothing;

            // Don't inline intrinsic if we exited due to one of the primordial RegExp checks failing.
            if (m_inlineStackTop->m_exitProfile.hasExitSite(m_currentIndex, BadType))
                return CallOptimizationResult::DidNothing;

            if (m_inlineStackTop->m_exitProfile.hasExitSite(m_currentIndex, BadConstantValue))
                return CallOptimizationResult::DidNothing;

            if (m_inlineStackTop->m_exitProfile.hasExitSite(m_currentIndex, BadCache))
                return CallOptimizationResult::DidNothing;

            if (m_inlineStackTop->m_exitProfile.hasExitSite(m_currentIndex, ExoticObjectMode))
                return CallOptimizationResult::DidNothing;

            JSGlobalObject* globalObject = m_inlineStackTop->m_codeBlock->globalObject();

            if (!globalObject->regExpPrimordialPropertiesWatchpointSet().isStillValid())
                return CallOptimizationResult::DidNothing;

            Structure* regExpStructure = globalObject->regExpStructure();
            m_graph.registerStructure(regExpStructure);
            ASSERT(regExpStructure->storedPrototype().isObject());
            ASSERT(regExpStructure->storedPrototype().asCell()->classInfo() == RegExpPrototype::info());

            FrozenValue* regExpPrototypeObjectValue = m_graph.freeze(regExpStructure->storedPrototype());
            Structure* regExpPrototypeStructure = regExpPrototypeObjectValue->structure();

            auto isRegExpPropertySame = [&] (JSValue primordialProperty, UniquedStringImpl* propertyUID) {
                JSValue currentProperty;
                if (!m_graph.getPrototypeProperty(regExpStructure->storedPrototypeObject(), regExpPrototypeStructure, propertyUID, currentProperty))
                    return false;

                return currentProperty == primordialProperty;
            };

            // Check that RegExp.exec is still the primordial RegExp.prototype.exec
            if (!isRegExpPropertySame(globalObject->regExpProtoExecFunction(), m_vm->propertyNames->exec.impl()))
                return CallOptimizationResult::DidNothing;

            insertChecks();

            // Check that regExpObject is actually a RegExp object.
            Node* regExpObject = get(virtualRegisterForArgumentIncludingThis(0, registerOffset));
            addToGraph(Check, Edge(regExpObject, RegExpObjectUse));

            Node* regExpExec = addToGraph(RegExpSearch, OpInfo(0), OpInfo(prediction), addToGraph(GetGlobalObject, callee), regExpObject, get(virtualRegisterForArgumentIncludingThis(1, registerOffset)));
            setResult(regExpExec);
            
            return CallOptimizationResult::Inlined;
        }

        case RegExpMatchIntrinsic: {
            if (argumentCountIncludingThis < 2)
                return CallOptimizationResult::DidNothing;

            // Don't inline intrinsic if we exited due to one of the primordial RegExp checks failing.
            if (m_inlineStackTop->m_exitProfile.hasExitSite(m_currentIndex, BadType))
                return CallOptimizationResult::DidNothing;

            if (m_inlineStackTop->m_exitProfile.hasExitSite(m_currentIndex, BadConstantValue))
                return CallOptimizationResult::DidNothing;

            if (m_inlineStackTop->m_exitProfile.hasExitSite(m_currentIndex, BadCache))
                return CallOptimizationResult::DidNothing;

            if (m_inlineStackTop->m_exitProfile.hasExitSite(m_currentIndex, ExoticObjectMode))
                return CallOptimizationResult::DidNothing;

            JSGlobalObject* globalObject = m_inlineStackTop->m_codeBlock->globalObject();

            if (!globalObject->regExpPrimordialPropertiesWatchpointSet().isStillValid())
                return CallOptimizationResult::DidNothing;

            Structure* regExpStructure = globalObject->regExpStructure();
            m_graph.registerStructure(regExpStructure);
            ASSERT(regExpStructure->storedPrototype().isObject());
            ASSERT(regExpStructure->storedPrototype().asCell()->classInfo() == RegExpPrototype::info());

            FrozenValue* regExpPrototypeObjectValue = m_graph.freeze(regExpStructure->storedPrototype());
            Structure* regExpPrototypeStructure = regExpPrototypeObjectValue->structure();

            auto isRegExpPropertySame = [&] (JSValue primordialProperty, UniquedStringImpl* propertyUID) {
                JSValue currentProperty;
                if (!m_graph.getPrototypeProperty(regExpStructure->storedPrototypeObject(), regExpPrototypeStructure, propertyUID, currentProperty))
                    return false;

                return currentProperty == primordialProperty;
            };

            // Check that RegExp.exec is still the primordial RegExp.prototype.exec
            if (!isRegExpPropertySame(globalObject->regExpProtoExecFunction(), m_vm->propertyNames->exec.impl()))
                return CallOptimizationResult::DidNothing;

            insertChecks();

            // Check that the regex is actually a RegExp object.
            Node* regExpObject = get(virtualRegisterForArgumentIncludingThis(0, registerOffset));
            addToGraph(Check, Edge(regExpObject, RegExpObjectUse));

            Node* regExpMatch = addToGraph(RegExpMatchFast, OpInfo(0), OpInfo(prediction), addToGraph(GetGlobalObject, callee), regExpObject, get(virtualRegisterForArgumentIncludingThis(1, registerOffset)));
            setResult(regExpMatch);
            return CallOptimizationResult::Inlined;
        }

        case RegExpSplitIntrinsic: {
            if (argumentCountIncludingThis < 2)
                return CallOptimizationResult::DidNothing;

            // Don't inline intrinsic if we exited due to one of the primordial RegExp checks failing.
            if (m_inlineStackTop->m_exitProfile.hasExitSite(m_currentIndex, BadType))
                return CallOptimizationResult::DidNothing;

            if (m_inlineStackTop->m_exitProfile.hasExitSite(m_currentIndex, BadConstantValue))
                return CallOptimizationResult::DidNothing;

            if (m_inlineStackTop->m_exitProfile.hasExitSite(m_currentIndex, BadCache))
                return CallOptimizationResult::DidNothing;

            if (m_inlineStackTop->m_exitProfile.hasExitSite(m_currentIndex, ExoticObjectMode))
                return CallOptimizationResult::DidNothing;

            JSGlobalObject* globalObject = m_inlineStackTop->m_codeBlock->globalObject();

            if (!globalObject->regExpPrimordialPropertiesWatchpointSet().isStillValid())
                return CallOptimizationResult::DidNothing;

            // The C++ split fast path bypasses the species constructor — so the species watchpoint
            // must be valid for our DFG node to be sound.
            if (!globalObject->regExpSpeciesWatchpointSet().isStillValid())
                return CallOptimizationResult::DidNothing;

            Structure* regExpStructure = globalObject->regExpStructure();
            m_graph.registerStructure(regExpStructure);
            ASSERT(regExpStructure->storedPrototype().isObject());
            ASSERT(regExpStructure->storedPrototype().asCell()->classInfo() == RegExpPrototype::info());

            FrozenValue* regExpPrototypeObjectValue = m_graph.freeze(regExpStructure->storedPrototype());
            Structure* regExpPrototypeStructure = regExpPrototypeObjectValue->structure();

            auto isRegExpPropertySame = [&] (JSValue primordialProperty, UniquedStringImpl* propertyUID) {
                JSValue currentProperty;
                if (!m_graph.getPrototypeProperty(regExpStructure->storedPrototypeObject(), regExpPrototypeStructure, propertyUID, currentProperty))
                    return false;

                return currentProperty == primordialProperty;
            };

            // Check that RegExp.exec is still the primordial RegExp.prototype.exec
            if (!isRegExpPropertySame(globalObject->regExpProtoExecFunction(), m_vm->propertyNames->exec.impl()))
                return CallOptimizationResult::DidNothing;

            insertChecks();

            // Check that the regex is actually a RegExp object.
            Node* regExpObject = get(virtualRegisterForArgumentIncludingThis(0, registerOffset));
            addToGraph(Check, Edge(regExpObject, RegExpObjectUse));

            Node* string = get(virtualRegisterForArgumentIncludingThis(1, registerOffset));
            Node* limit = argumentCountIncludingThis >= 3
                ? get(virtualRegisterForArgumentIncludingThis(2, registerOffset))
                : jsConstant(jsUndefined());

            Node* regExpSplit = addToGraph(RegExpSplitFast, OpInfo(0), OpInfo(prediction), regExpObject, string, limit);
            setResult(regExpSplit);
            return CallOptimizationResult::Inlined;
        }

        case RegExpStringIteratorNextIntrinsic: {
            if (m_inlineStackTop->m_exitProfile.hasExitSite(m_currentIndex, BadType))
                return CallOptimizationResult::DidNothing;

            if (m_inlineStackTop->m_exitProfile.hasExitSite(m_currentIndex, BadConstantValue))
                return CallOptimizationResult::DidNothing;

            if (m_inlineStackTop->m_exitProfile.hasExitSite(m_currentIndex, BadCache))
                return CallOptimizationResult::DidNothing;

            JSGlobalObject* globalObject = m_inlineStackTop->m_codeBlock->globalObject();

            Structure* iteratorResultStructure = globalObject->iteratorResultObjectStructureConcurrently();
            if (!iteratorResultStructure)
                return CallOptimizationResult::DidNothing;

            insertChecks();
            Node* iterator = get(virtualRegisterForArgumentIncludingThis(0, registerOffset));
            setResult(addToGraph(RegExpStringIteratorNext, OpInfo(m_graph.registerStructure(iteratorResultStructure)), OpInfo(prediction), iterator));
            return CallOptimizationResult::Inlined;
        }

        case ObjectCreateIntrinsic: {
            if (argumentCountIncludingThis != 2)
                return CallOptimizationResult::DidNothing;

            insertChecks();
            setResult(addToGraph(ObjectCreate, get(virtualRegisterForArgumentIncludingThis(1, registerOffset))));
            return CallOptimizationResult::Inlined;
        }

        case ObjectDefinePropertyIntrinsic: {
            if (argumentCountIncludingThis != 4)
                return CallOptimizationResult::DidNothing;

            insertChecks();
            Node* target = get(virtualRegisterForArgumentIncludingThis(1, registerOffset));
            Node* key = get(virtualRegisterForArgumentIncludingThis(2, registerOffset));
            Node* descriptor = get(virtualRegisterForArgumentIncludingThis(3, registerOffset));
            addToGraph(ObjectDefineProperty, target, key, descriptor);
            setResult(target);
            return CallOptimizationResult::Inlined;
        }

        case ObjectAssignIntrinsic: {
            if (argumentCountIncludingThis != 3)
                return CallOptimizationResult::DidNothing;

            insertChecks();

            // ToObject is idempotent if it succeeds. Plus, it is non-observable except for the case that an exception is thrown. And when the exception is thrown,
            // we exit from DFG / FTL. Plus, we keep ordering of these two ToObject because clobberizing rule says clobberTop. So,
            // we can say exitOK for each ToObject.
            unsigned errorStringIndex = UINT32_MAX;
            Node* target = addToGraph(ToObject, OpInfo(errorStringIndex), OpInfo(prediction), get(virtualRegisterForArgumentIncludingThis(1, registerOffset)));
            emitExitOK();
            addToGraph(ObjectAssign, Edge(target, KnownCellUse), Edge(get(virtualRegisterForArgumentIncludingThis(2, registerOffset))));
            setResult(target);
            return CallOptimizationResult::Inlined;
        }

        case ObjectGetPrototypeOfIntrinsic: {
            if (argumentCountIncludingThis < 2)
                return CallOptimizationResult::DidNothing;

            insertChecks();
            setResult(addToGraph(GetPrototypeOf, OpInfo(0), OpInfo(prediction), get(virtualRegisterForArgumentIncludingThis(1, registerOffset))));
            return CallOptimizationResult::Inlined;
        }

        case ObjectIsIntrinsic: {
            if (argumentCountIncludingThis < 3)
                return CallOptimizationResult::DidNothing;

            insertChecks();
            setResult(addToGraph(SameValue, get(virtualRegisterForArgumentIncludingThis(1, registerOffset)), get(virtualRegisterForArgumentIncludingThis(2, registerOffset))));
            return CallOptimizationResult::Inlined;
        }

        case ObjectKeysIntrinsic: {
            if (argumentCountIncludingThis < 2)
                return CallOptimizationResult::DidNothing;

            insertChecks();
            setResult(addToGraph(ObjectKeys, get(virtualRegisterForArgumentIncludingThis(1, registerOffset))));
            return CallOptimizationResult::Inlined;
        }

        case ObjectGetOwnPropertyNamesIntrinsic: {
            if (argumentCountIncludingThis < 2)
                return CallOptimizationResult::DidNothing;

            insertChecks();
            setResult(addToGraph(ObjectGetOwnPropertyNames, get(virtualRegisterForArgumentIncludingThis(1, registerOffset))));
            return CallOptimizationResult::Inlined;
        }

        case ObjectGetOwnPropertySymbolsIntrinsic: {
            if (argumentCountIncludingThis < 2)
                return CallOptimizationResult::DidNothing;

            insertChecks();
            setResult(addToGraph(ObjectGetOwnPropertySymbols, get(virtualRegisterForArgumentIncludingThis(1, registerOffset))));
            return CallOptimizationResult::Inlined;
        }

        case ObjectToStringIntrinsic: {
            insertChecks();
            setResult(addToGraph(ObjectToString, get(virtualRegisterForArgumentIncludingThis(0, registerOffset))));
            return CallOptimizationResult::Inlined;
        }

        case ReflectGetPrototypeOfIntrinsic: {
            if (argumentCountIncludingThis < 2)
                return CallOptimizationResult::DidNothing;

            insertChecks();
            setResult(addToGraph(GetPrototypeOf, OpInfo(0), OpInfo(prediction), Edge(get(virtualRegisterForArgumentIncludingThis(1, registerOffset)), ObjectUse)));
            return CallOptimizationResult::Inlined;
        }

        case ReflectOwnKeysIntrinsic: {
            if (argumentCountIncludingThis < 2)
                return CallOptimizationResult::DidNothing;

            insertChecks();
            setResult(addToGraph(ReflectOwnKeys, get(virtualRegisterForArgumentIncludingThis(1, registerOffset))));
            return CallOptimizationResult::Inlined;
        }

        case IsTypedArrayViewIntrinsic: {
            ASSERT(argumentCountIncludingThis == 2);

            insertChecks();
            setResult(addToGraph(IsCellWithType, OpInfo(JSTypeRange { static_cast<JSType>(FirstTypedArrayType), static_cast<JSType>(LastTypedArrayTypeExcludingDataView) }), get(virtualRegisterForArgumentIncludingThis(1, registerOffset))));
            return CallOptimizationResult::Inlined;
        }

        case ArrayBufferIsViewIntrinsic: {
            if (argumentCountIncludingThis < 2)
                return CallOptimizationResult::DidNothing;

            insertChecks();
            setResult(addToGraph(IsCellWithType, OpInfo(JSTypeRange { static_cast<JSType>(FirstTypedArrayType), static_cast<JSType>(LastTypedArrayType) }), get(virtualRegisterForArgumentIncludingThis(1, registerOffset))));
            return CallOptimizationResult::Inlined;
        }

        case StringPrototypeValueOfIntrinsic: {
            insertChecks();
            Node* value = get(virtualRegisterForArgumentIncludingThis(0, registerOffset));
            setResult(addToGraph(StringValueOf, value));
            return CallOptimizationResult::Inlined;
        }

        case StringPrototypeReplaceIntrinsic:
        case StringPrototypeReplaceAllIntrinsic: {
            if (argumentCountIncludingThis < 3)
                return CallOptimizationResult::DidNothing;

            // Don't inline intrinsic if we exited due to "search" not being a RegExp or String object.
            if (m_inlineStackTop->m_exitProfile.hasExitSite(m_currentIndex, BadType))
                return CallOptimizationResult::DidNothing;

            // Don't inline intrinsic if we exited due to one of the primordial RegExp checks failing.
            if (m_inlineStackTop->m_exitProfile.hasExitSite(m_currentIndex, BadConstantValue))
                return CallOptimizationResult::DidNothing;

            if (m_inlineStackTop->m_exitProfile.hasExitSite(m_currentIndex, BadCache))
                return CallOptimizationResult::DidNothing;

            JSGlobalObject* globalObject = m_inlineStackTop->m_codeBlock->globalObject();

            if (!globalObject->stringSymbolReplaceWatchpointSet().isStillValid() || !globalObject->regExpPrimordialPropertiesWatchpointSet().isStillValid())
                return CallOptimizationResult::DidNothing;

            insertChecks();

            Node* resultNode = addToGraph(intrinsic == StringPrototypeReplaceIntrinsic ? StringReplace : StringReplaceAll, OpInfo(0), OpInfo(prediction), get(virtualRegisterForArgumentIncludingThis(0, registerOffset)), get(virtualRegisterForArgumentIncludingThis(1, registerOffset)), get(virtualRegisterForArgumentIncludingThis(2, registerOffset)));
            setResult(resultNode);
            return CallOptimizationResult::Inlined;
        }

        case SymbolPrototypeToStringIntrinsic: {
            if (m_inlineStackTop->m_exitProfile.hasExitSite(m_currentIndex, BadType))
                return CallOptimizationResult::DidNothing;
            if (m_inlineStackTop->m_exitProfile.hasExitSite(m_currentIndex, BadConstantValue))
                return CallOptimizationResult::DidNothing;
            if (m_inlineStackTop->m_exitProfile.hasExitSite(m_currentIndex, BadCache))
                return CallOptimizationResult::DidNothing;

            insertChecks();
            setResult(addToGraph(SymbolToString, Edge(get(virtualRegisterForArgumentIncludingThis(0, registerOffset)), SymbolUse)));
            return CallOptimizationResult::Inlined;
        }

        case RoundIntrinsic:
        case FloorIntrinsic:
        case CeilIntrinsic:
        case TruncIntrinsic: {
            if (argumentCountIncludingThis == 1) {
                insertChecks();
                setResult(addToGraph(JSConstant, OpInfo(m_constantNaN)));
                return CallOptimizationResult::Inlined;
            }
            insertChecks();
            Node* operand = get(virtualRegisterForArgumentIncludingThis(1, registerOffset));
            NodeType op;
            if (intrinsic == RoundIntrinsic)
                op = ArithRound;
            else if (intrinsic == FloorIntrinsic)
                op = ArithFloor;
            else if (intrinsic == CeilIntrinsic)
                op = ArithCeil;
            else {
                ASSERT(intrinsic == TruncIntrinsic);
                op = ArithTrunc;
            }
            Node* roundNode = addToGraph(op, OpInfo(0), OpInfo(prediction), operand);
            setResult(roundNode);
            return CallOptimizationResult::Inlined;
        }
        case IMulIntrinsic: {
            if (argumentCountIncludingThis < 3)
                return CallOptimizationResult::DidNothing;
            insertChecks();
            VirtualRegister leftOperand = virtualRegisterForArgumentIncludingThis(1, registerOffset);
            VirtualRegister rightOperand = virtualRegisterForArgumentIncludingThis(2, registerOffset);
            Node* left = get(leftOperand);
            Node* right = get(rightOperand);
            setResult(addToGraph(ArithIMul, left, right));
            return CallOptimizationResult::Inlined;
        }

        case ToIntegerOrInfinityIntrinsic: {
            if (argumentCountIncludingThis == 1) {
                insertChecks();
                setResult(jsConstant(jsNumber(0)));
                return CallOptimizationResult::Inlined;
            }
            insertChecks();
            VirtualRegister operand = virtualRegisterForArgumentIncludingThis(1, registerOffset);
            setResult(addToGraph(ToIntegerOrInfinity, OpInfo(0), OpInfo(prediction), get(operand)));
            return CallOptimizationResult::Inlined;
        }

        case ToLengthIntrinsic: {
            if (argumentCountIncludingThis == 1) {
                insertChecks();
                setResult(jsConstant(jsNumber(0)));
                return CallOptimizationResult::Inlined;
            }
            insertChecks();
            VirtualRegister operand = virtualRegisterForArgumentIncludingThis(1, registerOffset);
            setResult(addToGraph(ToLength, OpInfo(0), OpInfo(prediction), get(operand)));
            return CallOptimizationResult::Inlined;
        }

        case RandomIntrinsic: {
            insertChecks();
            setResult(addToGraph(ArithRandom));
            return CallOptimizationResult::Inlined;
        }

        case DateNowIntrinsic: {
            insertChecks();
            setResult(addToGraph(DateNow));
            return CallOptimizationResult::Inlined;
        }
            
        case DFGTrueIntrinsic: {
            insertChecks();
            setResult(jsConstant(jsBoolean(true)));
            return CallOptimizationResult::Inlined;
        }

        case FTLTrueIntrinsic: {
            insertChecks();
            setResult(jsConstant(jsBoolean(m_graph.m_plan.isFTL())));
            return CallOptimizationResult::Inlined;
        }
            
        case OSRExitIntrinsic: {
            insertChecks();
            addToGraph(ForceOSRExit);
            setResult(addToGraph(JSConstant, OpInfo(m_constantUndefined)));
            return CallOptimizationResult::Inlined;
        }
            
        case IsFinalTierIntrinsic: {
            insertChecks();
            setResult(jsConstant(jsBoolean(!Options::useFTLJIT() || m_graph.m_plan.isFTL())));
            return CallOptimizationResult::Inlined;
        }
            
        case SetInt32HeapPredictionIntrinsic: {
            insertChecks();
            for (int i = 1; i < argumentCountIncludingThis; ++i) {
                Node* node = get(virtualRegisterForArgumentIncludingThis(i, registerOffset));
                if (node->hasHeapPrediction())
                    node->setHeapPrediction(SpecInt32Only);
            }
            setResult(addToGraph(JSConstant, OpInfo(m_constantUndefined)));
            return CallOptimizationResult::Inlined;
        }
            
        case CheckInt32Intrinsic: {
            insertChecks();
            for (int i = 1; i < argumentCountIncludingThis; ++i) {
                Node* node = get(virtualRegisterForArgumentIncludingThis(i, registerOffset));
                addToGraph(Phantom, Edge(node, Int32Use));
            }
            setResult(jsConstant(jsBoolean(true)));
            return CallOptimizationResult::Inlined;
        }
            
        case FiatInt52Intrinsic: {
            if (argumentCountIncludingThis < 2)
                return CallOptimizationResult::DidNothing;
            insertChecks();
            VirtualRegister operand = virtualRegisterForArgumentIncludingThis(1, registerOffset);
            setResult(addToGraph(FiatInt52, get(operand)));
            return CallOptimizationResult::Inlined;
        }

        case JSMapGetIntrinsic: {
            if (argumentCountIncludingThis < 2)
                return CallOptimizationResult::DidNothing;

            insertChecks();
            Node* map = get(virtualRegisterForArgumentIncludingThis(0, registerOffset));
            Node* key = get(virtualRegisterForArgumentIncludingThis(1, registerOffset));
            Node* normalizedKey = addToGraph(NormalizeMapKey, key);
            Node* hash = addToGraph(MapHash, normalizedKey);

            Node* keySlot = addToGraph(MapGet, Edge(map, MapObjectUse), Edge(normalizedKey), Edge(hash));
            Node* result = addToGraph(LoadMapValue, OpInfo(0), OpInfo(prediction), Edge(keySlot, KnownStorageUse));
            setResult(result);
            return CallOptimizationResult::Inlined;
        }

        case JSSetHasIntrinsic:
        case JSMapHasIntrinsic: {
            if (argumentCountIncludingThis < 2)
                return CallOptimizationResult::DidNothing;

            insertChecks();
            Node* mapOrSet = get(virtualRegisterForArgumentIncludingThis(0, registerOffset));
            Node* key = get(virtualRegisterForArgumentIncludingThis(1, registerOffset));
            Node* normalizedKey = addToGraph(NormalizeMapKey, key);
            Node* hash = addToGraph(MapHash, normalizedKey);

            UseKind useKind = intrinsic == JSSetHasIntrinsic ? SetObjectUse : MapObjectUse;
            Node* keySlot = addToGraph(MapGet, Edge(mapOrSet, useKind), Edge(normalizedKey), Edge(hash));
            Node* invertedResult = addToGraph(IsEmptyStorage, Edge(keySlot, KnownStorageUse));
            ASSERT(invertedResult->child1().useKind() == KnownStorageUse);
            Node* result = addToGraph(LogicalNot, invertedResult);
            setResult(result);
            return CallOptimizationResult::Inlined;
        }

        case JSSetDeleteIntrinsic:
        case JSMapDeleteIntrinsic: {
            if (argumentCountIncludingThis < 2)
                return CallOptimizationResult::DidNothing;

            insertChecks();
            Node* mapOrSet = get(virtualRegisterForArgumentIncludingThis(0, registerOffset));
            Node* key = get(virtualRegisterForArgumentIncludingThis(1, registerOffset));
            Node* normalizedKey = addToGraph(NormalizeMapKey, key);
            Node* hash = addToGraph(MapHash, normalizedKey);
            UseKind useKind = intrinsic == JSSetDeleteIntrinsic ? SetObjectUse : MapObjectUse;
            Node* resultNode = addToGraph(MapOrSetDelete, Edge(mapOrSet, useKind), Edge(normalizedKey), Edge(hash));
            setResult(resultNode);
            return CallOptimizationResult::Inlined;
        }

        case JSSetAddIntrinsic: {
            if (argumentCountIncludingThis < 2)
                return CallOptimizationResult::DidNothing;

            insertChecks();
            Node* base = get(virtualRegisterForArgumentIncludingThis(0, registerOffset));
            Node* key = get(virtualRegisterForArgumentIncludingThis(1, registerOffset));
            Node* normalizedKey = addToGraph(NormalizeMapKey, key);
            Node* hash = addToGraph(MapHash, normalizedKey);
            addToGraph(SetAdd, base, normalizedKey, hash);
            setResult(base);
            return CallOptimizationResult::Inlined;
        }

        case JSMapSetIntrinsic: {
            if (argumentCountIncludingThis < 3)
                return CallOptimizationResult::DidNothing;

            insertChecks();
            Node* base = get(virtualRegisterForArgumentIncludingThis(0, registerOffset));
            Node* key = get(virtualRegisterForArgumentIncludingThis(1, registerOffset));
            Node* value = get(virtualRegisterForArgumentIncludingThis(2, registerOffset));

            Node* normalizedKey = addToGraph(NormalizeMapKey, key);
            Node* hash = addToGraph(MapHash, normalizedKey);

            addVarArgChild(base);
            addVarArgChild(normalizedKey);
            addVarArgChild(value);
            addVarArgChild(hash);
            addToGraph(Node::VarArg, MapSet, OpInfo(0), OpInfo(0));
            setResult(base);
            return CallOptimizationResult::Inlined;
        }

        case JSMapEntriesIntrinsic:
        case JSMapKeysIntrinsic:
        case JSMapValuesIntrinsic:
        case JSSetEntriesIntrinsic:
        case JSSetValuesIntrinsic: {
            if (m_inlineStackTop->m_exitProfile.hasExitSite(m_currentIndex, BadConstantValue) || m_inlineStackTop->m_exitProfile.hasExitSite(m_currentIndex, BadType))
                return CallOptimizationResult::DidNothing;

            insertChecks();

            IterationKind kind = IterationKind::Values;
            UseKind useKind = MapObjectUse;
            switch (intrinsic) {
            case JSMapValuesIntrinsic:
                kind = IterationKind::Values;
                useKind = MapObjectUse;
                break;
            case JSMapKeysIntrinsic:
                kind = IterationKind::Keys;
                useKind = MapObjectUse;
                break;
            case JSMapEntriesIntrinsic:
                kind = IterationKind::Entries;
                useKind = MapObjectUse;
                break;
            case JSSetValuesIntrinsic:
                kind = IterationKind::Values;
                useKind = SetObjectUse;
                break;
            case JSSetEntriesIntrinsic:
                kind = IterationKind::Entries;
                useKind = SetObjectUse;
                break;
            default:
                RELEASE_ASSERT_NOT_REACHED();
                break;
            }

            Node* base = get(virtualRegisterForArgumentIncludingThis(0, registerOffset));
            addToGraph(Check, Edge(base, useKind));

            Node* storage = addToGraph(MapStorage, Edge(base, useKind));
            Node* kindNode = jsConstant(jsNumber(static_cast<uint32_t>(kind)));
            JSGlobalObject* globalObject = m_graph.globalObjectFor(currentNodeOrigin().semantic);
            Node* iterator = nullptr;
            if (useKind == MapObjectUse) {
                iterator = addToGraph(NewInternalFieldObject, OpInfo(m_graph.registerStructure(globalObject->mapIteratorStructure())));
                addToGraph(PutInternalField, OpInfo(static_cast<uint32_t>(JSMapIterator::Field::Entry)), iterator, jsConstant(jsNumber(0)));
                addToGraph(PutInternalField, OpInfo(static_cast<uint32_t>(JSMapIterator::Field::IteratedObject)), iterator, base);
                addToGraph(PutInternalField, OpInfo(static_cast<uint32_t>(JSMapIterator::Field::Storage)), iterator, storage);
                addToGraph(PutInternalField, OpInfo(static_cast<uint32_t>(JSMapIterator::Field::Kind)), iterator, kindNode);
            } else {
                iterator = addToGraph(NewInternalFieldObject, OpInfo(m_graph.registerStructure(globalObject->setIteratorStructure())));
                addToGraph(PutInternalField, OpInfo(static_cast<uint32_t>(JSSetIterator::Field::Entry)), iterator, jsConstant(jsNumber(0)));
                addToGraph(PutInternalField, OpInfo(static_cast<uint32_t>(JSSetIterator::Field::IteratedObject)), iterator, base);
                addToGraph(PutInternalField, OpInfo(static_cast<uint32_t>(JSMapIterator::Field::Storage)), iterator, storage);
                addToGraph(PutInternalField, OpInfo(static_cast<uint32_t>(JSSetIterator::Field::Kind)), iterator, kindNode);
            }

            setResult(iterator);
            return CallOptimizationResult::Inlined;
        }

        case JSStringIteratorIntrinsic: {
            if (m_inlineStackTop->m_exitProfile.hasExitSite(m_currentIndex, BadType))
                return CallOptimizationResult::DidNothing;

            JSGlobalObject* globalObject = m_graph.globalObjectFor(currentNodeOrigin().semantic);

            insertChecks();

            Node* base = get(virtualRegisterForArgumentIncludingThis(0, registerOffset));
            addToGraph(Check, Edge(base, StringUse));
            Node* iterator = addToGraph(NewInternalFieldObject, OpInfo(m_graph.registerStructure(globalObject->stringIteratorStructure())));
            addToGraph(PutInternalField, OpInfo(static_cast<uint32_t>(JSStringIterator::Field::Index)), iterator, jsConstant(jsNumber(0)));
            addToGraph(PutInternalField, OpInfo(static_cast<uint32_t>(JSStringIterator::Field::IteratedString)), iterator, base);

            setResult(iterator);
            return CallOptimizationResult::Inlined;
        }

        case JSStringIteratorNextIntrinsic: {
            if (m_inlineStackTop->m_exitProfile.hasExitSite(m_currentIndex, BadType) || m_inlineStackTop->m_exitProfile.hasExitSite(m_currentIndex, BadCache))
                return CallOptimizationResult::DidNothing;

            JSGlobalObject* globalObject = m_graph.globalObjectFor(currentNodeOrigin().semantic);

            // The structure is created lazily, but profiling already ran next(), so it exists by
            // the time this call site is hot. Bail if it does not exist for some reason.
            Structure* iteratorResultStructure = globalObject->iteratorResultObjectStructureConcurrently();
            if (!iteratorResultStructure)
                return CallOptimizationResult::DidNothing;

            insertChecks();

            Node* iterator = get(virtualRegisterForArgumentIncludingThis(0, registerOffset));
            addToGraph(CheckStructure, OpInfo(m_graph.addStructureSet(globalObject->stringIteratorStructure())), iterator);

            Node* position = addToGraph(GetInternalField, OpInfo(static_cast<uint32_t>(JSStringIterator::Field::Index)), OpInfo(SpecInt32Only), iterator);
            Node* string = addToGraph(GetInternalField, OpInfo(static_cast<uint32_t>(JSStringIterator::Field::IteratedString)), OpInfo(SpecString), iterator);

            Node* tuple = addToGraph(StringIteratorNextWithUndefined, Edge(string), Edge(position));
            Node* value = addToGraph(ExtractFromTuple, OpInfo(0), tuple);
            value->setResult(NodeResultJS);
            Node* nextPosition = addToGraph(ExtractFromTuple, OpInfo(1), tuple);
            nextPosition->setResult(NodeResultInt32);

            Node* doneIndex = jsConstant(jsNumber(JSStringIterator::doneIndex));
            Node* done = addToGraph(CompareStrictEq, Edge(nextPosition, Int32Use), Edge(doneIndex, Int32Use));

            Node* resultObject = addToGraph(NewObject, OpInfo(m_graph.registerStructure(iteratorResultStructure)));
            handlePutByOffset(resultObject, m_graph.identifiers().ensure(m_vm->propertyNames->value.impl()), iteratorResultObjectValuePropertyOffset, value);
            handlePutByOffset(resultObject, m_graph.identifiers().ensure(m_vm->propertyNames->done.impl()), iteratorResultObjectDonePropertyOffset, done);

            // Advance the iterator only after all nodes that can OSR exit, so that an exit cannot
            // observe the updated index and run next() again with the advanced position.
            addToGraph(PutInternalField, OpInfo(static_cast<uint32_t>(JSStringIterator::Field::Index)), iterator, nextPosition);

            setResult(resultObject);
            return CallOptimizationResult::Inlined;
        }

        case JSSetIterationNextIntrinsic:
        case JSMapIterationNextIntrinsic: {
            ASSERT(argumentCountIncludingThis == 3);

            insertChecks();
            Node* storage = get(virtualRegisterForArgumentIncludingThis(1, registerOffset));
            Node* entry = get(virtualRegisterForArgumentIncludingThis(2, registerOffset));
            BucketOwnerType type = intrinsic == JSSetIterationNextIntrinsic ? BucketOwnerType::Set : BucketOwnerType::Map;
            Node* result = addToGraph(MapIterationNext, OpInfo(type), Edge(storage), Edge(entry));
            setResult(result);
            return CallOptimizationResult::Inlined;
        }

        case JSSetIterationEntryIntrinsic:
        case JSMapIterationEntryIntrinsic: {
            ASSERT(argumentCountIncludingThis == 2);

            insertChecks();
            Node* storage = get(virtualRegisterForArgumentIncludingThis(1, registerOffset));
            BucketOwnerType type = intrinsic == JSSetIterationEntryIntrinsic ? BucketOwnerType::Set : BucketOwnerType::Map;
            Node* result = addToGraph(MapIterationEntry, OpInfo(type), Edge(storage));
            setResult(result);
            return CallOptimizationResult::Inlined;
        }

        case JSSetIterationEntryKeyIntrinsic:
        case JSMapIterationEntryKeyIntrinsic: {
            ASSERT(argumentCountIncludingThis == 2);

            insertChecks();
            Node* storage = get(virtualRegisterForArgumentIncludingThis(1, registerOffset));
            BucketOwnerType type = intrinsic == JSSetIterationEntryKeyIntrinsic ? BucketOwnerType::Set : BucketOwnerType::Map;
            Node* result = addToGraph(MapIterationEntryKey, OpInfo(type), OpInfo(prediction), Edge(storage));
            setResult(result);
            return CallOptimizationResult::Inlined;
        }

        case JSMapIterationEntryValueIntrinsic: {
            ASSERT(argumentCountIncludingThis == 2);

            insertChecks();
            Node* storage = get(virtualRegisterForArgumentIncludingThis(1, registerOffset));
            Node* result = addToGraph(MapIterationEntryValue, OpInfo(BucketOwnerType::Map), OpInfo(prediction), Edge(storage));
            setResult(result);
            return CallOptimizationResult::Inlined;
        }

        case JSSetIteratorNextIntrinsic:
        case JSMapIteratorNextIntrinsic: {
            if (m_inlineStackTop->m_exitProfile.hasExitSite(m_currentIndex, BadType) || m_inlineStackTop->m_exitProfile.hasExitSite(m_currentIndex, BadCache))
                return CallOptimizationResult::DidNothing;

            JSGlobalObject* globalObject = m_graph.globalObjectFor(currentNodeOrigin().semantic);

            Structure* iteratorResultStructure = globalObject->iteratorResultObjectStructureConcurrently();
            if (!iteratorResultStructure)
                return CallOptimizationResult::DidNothing;

            bool isMapIterator = intrinsic == JSMapIteratorNextIntrinsic;
            UseKind iteratorUseKind = isMapIterator ? MapIteratorObjectUse : SetIteratorObjectUse;
            UseKind ownerUseKind = isMapIterator ? MapObjectUse : SetObjectUse;
            SpeculatedType ownerSpec = isMapIterator ? SpecMapObject : SpecSetObject;
            BucketOwnerType ownerType = isMapIterator ? BucketOwnerType::Map : BucketOwnerType::Set;
            Structure* iteratorStructure = isMapIterator ? globalObject->mapIteratorStructure() : globalObject->setIteratorStructure();

            unsigned storageFieldIndex = isMapIterator ? static_cast<unsigned>(JSMapIterator::Field::Storage) : static_cast<unsigned>(JSSetIterator::Field::Storage);
            unsigned iteratedObjectFieldIndex = isMapIterator ? static_cast<unsigned>(JSMapIterator::Field::IteratedObject) : static_cast<unsigned>(JSSetIterator::Field::IteratedObject);
            unsigned entryFieldIndex = isMapIterator ? static_cast<unsigned>(JSMapIterator::Field::Entry) : static_cast<unsigned>(JSSetIterator::Field::Entry);
            unsigned kindFieldIndex = isMapIterator ? static_cast<unsigned>(JSMapIterator::Field::Kind) : static_cast<unsigned>(JSSetIterator::Field::Kind);

            // Pass true so endSpecialCase skips emitArgumentPhantoms; we emit our own
            // intra-continuation-block Phantoms below.
            insertChecks(true);

            VirtualRegister iteratorOperand = virtualRegisterForArgumentIncludingThis(0, registerOffset);

            Node* iterator = get(iteratorOperand);
            addToGraph(CheckStructure, OpInfo(m_graph.addStructureSet(iteratorStructure)), iterator);
            addToGraph(Check, Edge(iterator, iteratorUseKind));

            Node* storageField = addToGraph(GetInternalField, OpInfo(storageFieldIndex), OpInfo(SpecCellOther | SpecEmpty), iterator);
            Node* iteratedObjectField = addToGraph(GetInternalField, OpInfo(iteratedObjectFieldIndex), OpInfo(ownerSpec), iterator);
            Node* entryField = addToGraph(GetInternalField, OpInfo(entryFieldIndex), OpInfo(SpecInt32Only), iterator);

            Node* tuple = addToGraph(MapIteratorNext, Edge(storageField), Edge(iteratedObjectField, ownerUseKind), Edge(entryField));

            Node* newStorage = addToGraph(ExtractFromTuple, OpInfo(0), tuple);
            newStorage->setResult(NodeResultJS);
            Node* newEntry = addToGraph(ExtractFromTuple, OpInfo(1), tuple);
            newEntry->setResult(NodeResultInt32);

            FrozenValue* sentinelConst = m_graph.freezeStrong(m_graph.m_vm.orderedHashTableSentinel());
            Node* doneNode = addToGraph(CompareEqPtr, OpInfo(sentinelConst), newStorage);

            // Stash the advanced (storage, entry) and the per-kind value into private
            // tmps so successor blocks read them via phi merges rather than cross-block
            // edges that would violate the CPS validator.
            auto nextTmps = allocatePrivateTmps(3);
            Operand tmpStorage = nextTmps.operandAt(0);
            Operand tmpEntry = nextTmps.operandAt(1);
            Operand tmpValue = nextTmps.operandAt(2);

            set(tmpStorage, newStorage, ImmediateNakedSet);
            flush(tmpStorage);
            set(tmpEntry, newEntry, ImmediateNakedSet);
            flush(tmpEntry);

            BasicBlock* doneBlock = allocateUntargetableBlock();
            BasicBlock* notDoneBlock = allocateUntargetableBlock();
            BasicBlock* keysBlock = allocateUntargetableBlock();
            BasicBlock* valuesBlock = isMapIterator ? allocateUntargetableBlock() : nullptr;
            BasicBlock* entriesBlock = allocateUntargetableBlock();
            BasicBlock* continuation = allocateUntargetableBlock();

            emitExitOK();

            {
                BranchData* branchData = m_graph.m_branchData.add();
                branchData->taken = BranchTarget(doneBlock);
                branchData->notTaken = BranchTarget(notDoneBlock);
                addToGraph(Branch, OpInfo(branchData), doneNode);
                flushForTerminal();
            }

            // done: value = undefined.
            {
                m_currentBlock = doneBlock;
                clearCaches();
                keepUsesOfCurrentInstructionAlive(m_currentInstruction, m_currentIndex.checkpoint());
                emitExitOK();

                set(tmpValue, jsConstant(jsUndefined()), ImmediateNakedSet);
                emitExitOK();
                addToGraph(Jump, OpInfo(continuation));
            }

            // !done: dispatch on Kind.
            {
                m_currentBlock = notDoneBlock;
                clearCaches();
                keepUsesOfCurrentInstructionAlive(m_currentInstruction, m_currentIndex.checkpoint());
                emitExitOK();

                Node* iteratorInBlock = get(iteratorOperand);
                Node* kindField = addToGraph(GetInternalField, OpInfo(kindFieldIndex), OpInfo(SpecInt32Only), iteratorInBlock);

                SwitchData& data = *m_graph.m_switchData.add();
                data.kind = SwitchImm;
                data.fallThrough = BranchTarget(entriesBlock);
                data.cases.append(SwitchCase(LazyJSValue(m_graph.freeze(jsNumber(static_cast<int32_t>(IterationKind::Keys)))), keysBlock));
                if (isMapIterator) {
                    data.cases.append(SwitchCase(LazyJSValue(m_graph.freeze(jsNumber(static_cast<int32_t>(IterationKind::Values)))), valuesBlock));
                    data.cases.append(SwitchCase(LazyJSValue(m_graph.freeze(jsNumber(static_cast<int32_t>(IterationKind::Entries)))), entriesBlock));
                } else {
                    // Set's Values yields the same as Keys, so reuse keysBlock.
                    data.cases.append(SwitchCase(LazyJSValue(m_graph.freeze(jsNumber(static_cast<int32_t>(IterationKind::Values)))), keysBlock));
                    data.cases.append(SwitchCase(LazyJSValue(m_graph.freeze(jsNumber(static_cast<int32_t>(IterationKind::Entries)))), entriesBlock));
                }
                addToGraph(Switch, OpInfo(&data), kindField);
                flushForTerminal();
            }

            auto loadKey = [&]() -> Node* {
                Node* keyStorage = get(tmpStorage);
                Node* keyEntry = get(tmpEntry);
                return addToGraph(MapIteratorKey, OpInfo(ownerType), OpInfo(SpecBytecodeTop), Edge(keyStorage), Edge(keyEntry));
            };
            auto loadValue = [&]() -> Node* {
                Node* keyStorage = get(tmpStorage);
                Node* keyEntry = get(tmpEntry);
                return addToGraph(MapIteratorValue, OpInfo(ownerType), OpInfo(SpecBytecodeTop), Edge(keyStorage), Edge(keyEntry));
            };

            // Keys (Map and Set, plus Set's Values which yields the key).
            {
                m_currentBlock = keysBlock;
                clearCaches();
                keepUsesOfCurrentInstructionAlive(m_currentInstruction, m_currentIndex.checkpoint());
                emitExitOK();

                Node* keyValue = loadKey();
                emitExitOK();
                set(tmpValue, keyValue, ImmediateNakedSet);
                emitExitOK();
                addToGraph(Jump, OpInfo(continuation));
            }

            // Values (Map only).
            if (isMapIterator) {
                m_currentBlock = valuesBlock;
                clearCaches();
                keepUsesOfCurrentInstructionAlive(m_currentInstruction, m_currentIndex.checkpoint());
                emitExitOK();

                Node* valValue = loadValue();
                emitExitOK();
                set(tmpValue, valValue, ImmediateNakedSet);
                emitExitOK();
                addToGraph(Jump, OpInfo(continuation));
            }

            // Entries: [key, value] for Map, [key, key] for Set.
            {
                m_currentBlock = entriesBlock;
                clearCaches();
                keepUsesOfCurrentInstructionAlive(m_currentInstruction, m_currentIndex.checkpoint());
                emitExitOK();

                Node* keyValue = loadKey();
                emitExitOK();
                Node* secondValue = keyValue;
                if (isMapIterator) {
                    secondValue = loadValue();
                    emitExitOK();
                }
                addVarArgChild(keyValue);
                addVarArgChild(secondValue);
                unsigned vectorHint = 2;
                Node* arr = addToGraph(Node::VarArg, NewArray, OpInfo(ArrayWithContiguous), OpInfo(vectorHint));
                set(tmpValue, arr, ImmediateNakedSet);
                emitExitOK();
                addToGraph(Jump, OpInfo(continuation));
            }

            {
                m_currentBlock = continuation;
                clearCaches();
                keepUsesOfCurrentInstructionAlive(m_currentInstruction, m_currentIndex.checkpoint());
                emitExitOK();

                Node* finalValue = get(tmpValue);
                Node* committedStorage = get(tmpStorage);
                Node* committedEntry = get(tmpEntry);
                Node* finalDone = addToGraph(CompareEqPtr, OpInfo(sentinelConst), committedStorage);

                // Mirror endSpecialCase's emitArgumentPhantoms via get() so the edges
                // stay intra-block; Phantom(callTargetNode) is omitted for the same
                // cross-block reason.
                for (int i = 0; i < argumentCountIncludingThis; ++i)
                    addToGraph(Phantom, get(virtualRegisterForArgumentIncludingThis(i, registerOffset)));

                Node* resultObject = addToGraph(NewObject, OpInfo(m_graph.registerStructure(iteratorResultStructure)));
                handlePutByOffset(resultObject, m_graph.identifiers().ensure(m_vm->propertyNames->value.impl()), iteratorResultObjectValuePropertyOffset, finalValue);
                handlePutByOffset(resultObject, m_graph.identifiers().ensure(m_vm->propertyNames->done.impl()), iteratorResultObjectDonePropertyOffset, finalDone);

                Node* iteratorInBlock = get(iteratorOperand);
                addToGraph(PutInternalField, OpInfo(storageFieldIndex), iteratorInBlock, committedStorage);
                addToGraph(PutInternalField, OpInfo(entryFieldIndex), iteratorInBlock, committedEntry);

                setResult(resultObject);
            }
            return CallOptimizationResult::Inlined;
        }

        case JSSetStorageIntrinsic:
        case JSMapStorageIntrinsic: {
            ASSERT(argumentCountIncludingThis == 2);

            insertChecks();
            Node* map = get(virtualRegisterForArgumentIncludingThis(1, registerOffset));
            UseKind useKind = intrinsic == JSSetStorageIntrinsic ? SetObjectUse : MapObjectUse;
            Node* storage = addToGraph(MapStorageOrSentinel, Edge(map, useKind));
            setResult(storage);
            return CallOptimizationResult::Inlined;
        }

        case JSWeakMapGetIntrinsic: {
            if (argumentCountIncludingThis < 2)
                return CallOptimizationResult::DidNothing;

            if (m_inlineStackTop->m_exitProfile.hasExitSite(m_currentIndex, BadType))
                return CallOptimizationResult::DidNothing;

            insertChecks();
            Node* map = get(virtualRegisterForArgumentIncludingThis(0, registerOffset));
            Node* key = get(virtualRegisterForArgumentIncludingThis(1, registerOffset));
            addToGraph(Check, Edge(key, CellUse));
            Node* hash = addToGraph(MapHash, key);
            Node* holder = addToGraph(WeakMapGet, Edge(map, WeakMapObjectUse), Edge(key, CellUse), Edge(hash, Int32Use));
            Node* resultNode = addToGraph(ExtractValueFromWeakMapGet, OpInfo(), OpInfo(prediction), holder);

            setResult(resultNode);
            return CallOptimizationResult::Inlined;
        }

        case JSWeakMapHasIntrinsic: {
            if (argumentCountIncludingThis < 2)
                return CallOptimizationResult::DidNothing;

            if (m_inlineStackTop->m_exitProfile.hasExitSite(m_currentIndex, BadType))
                return CallOptimizationResult::DidNothing;

            insertChecks();
            Node* map = get(virtualRegisterForArgumentIncludingThis(0, registerOffset));
            Node* key = get(virtualRegisterForArgumentIncludingThis(1, registerOffset));
            addToGraph(Check, Edge(key, CellUse));
            Node* hash = addToGraph(MapHash, key);
            Node* holder = addToGraph(WeakMapGet, Edge(map, WeakMapObjectUse), Edge(key, CellUse), Edge(hash, Int32Use));
            Node* invertedResult = addToGraph(IsEmpty, holder);
            Node* resultNode = addToGraph(LogicalNot, invertedResult);

            setResult(resultNode);
            return CallOptimizationResult::Inlined;
        }

        case JSWeakSetHasIntrinsic: {
            if (argumentCountIncludingThis < 2)
                return CallOptimizationResult::DidNothing;

            if (m_inlineStackTop->m_exitProfile.hasExitSite(m_currentIndex, BadType))
                return CallOptimizationResult::DidNothing;

            insertChecks();
            Node* map = get(virtualRegisterForArgumentIncludingThis(0, registerOffset));
            Node* key = get(virtualRegisterForArgumentIncludingThis(1, registerOffset));
            addToGraph(Check, Edge(key, CellUse));
            Node* hash = addToGraph(MapHash, key);
            Node* holder = addToGraph(WeakMapGet, Edge(map, WeakSetObjectUse), Edge(key, CellUse), Edge(hash, Int32Use));
            Node* invertedResult = addToGraph(IsEmpty, holder);
            Node* resultNode = addToGraph(LogicalNot, invertedResult);

            setResult(resultNode);
            return CallOptimizationResult::Inlined;
        }

        case JSWeakSetAddIntrinsic: {
            if (argumentCountIncludingThis < 2)
                return CallOptimizationResult::DidNothing;

            if (m_inlineStackTop->m_exitProfile.hasExitSite(m_currentIndex, BadType))
                return CallOptimizationResult::DidNothing;

            insertChecks();
            Node* base = get(virtualRegisterForArgumentIncludingThis(0, registerOffset));
            Node* key = get(virtualRegisterForArgumentIncludingThis(1, registerOffset));
            addToGraph(Check, Edge(key, CellUse));
            Node* hash = addToGraph(MapHash, key);
            addToGraph(WeakSetAdd, Edge(base, WeakSetObjectUse), Edge(key, CellUse), Edge(hash, Int32Use));
            setResult(base);
            return CallOptimizationResult::Inlined;
        }

        case JSWeakMapSetIntrinsic: {
            if (argumentCountIncludingThis < 3)
                return CallOptimizationResult::DidNothing;

            if (m_inlineStackTop->m_exitProfile.hasExitSite(m_currentIndex, BadType))
                return CallOptimizationResult::DidNothing;

            insertChecks();
            Node* base = get(virtualRegisterForArgumentIncludingThis(0, registerOffset));
            Node* key = get(virtualRegisterForArgumentIncludingThis(1, registerOffset));
            Node* value = get(virtualRegisterForArgumentIncludingThis(2, registerOffset));

            addToGraph(Check, Edge(key, CellUse));
            Node* hash = addToGraph(MapHash, key);

            addVarArgChild(Edge(base, WeakMapObjectUse));
            addVarArgChild(Edge(key, CellUse));
            addVarArgChild(Edge(value));
            addVarArgChild(Edge(hash, Int32Use));
            addToGraph(Node::VarArg, WeakMapSet, OpInfo(0), OpInfo(0));
            setResult(base);
            return CallOptimizationResult::Inlined;
        }

        case DatePrototypeGetTimeIntrinsic: {
            insertChecks();
            Node* base = get(virtualRegisterForArgumentIncludingThis(0, registerOffset));
            setResult(addToGraph(DateGetTime, OpInfo(intrinsic), OpInfo(), base));
            return CallOptimizationResult::Inlined;
        }

        case DatePrototypeSetTimeIntrinsic: {
            if (m_inlineStackTop->m_exitProfile.hasExitSite(m_currentIndex, BadType))
                return CallOptimizationResult::DidNothing;
            if (argumentCountIncludingThis < 2)
                return CallOptimizationResult::DidNothing;
            if (!MacroAssembler::supportsFloatingPointRounding(CPUFeatureSet::host()))
                return CallOptimizationResult::DidNothing;
            insertChecks();
            Node* base = get(virtualRegisterForArgumentIncludingThis(0, registerOffset));
            Node* time = get(virtualRegisterForArgumentIncludingThis(1, registerOffset));
            setResult(addToGraph(DateSetTime, OpInfo(), OpInfo(), base, time));
            return CallOptimizationResult::Inlined;
        }

        case DatePrototypeGetMillisecondsIntrinsic:
        case DatePrototypeGetUTCMillisecondsIntrinsic: {
            insertChecks();
            Node* base = get(virtualRegisterForArgumentIncludingThis(0, registerOffset));
            setResult(addToGraph(DateGetMilliseconds, OpInfo(), OpInfo(prediction), base));
            return CallOptimizationResult::Inlined;
        }

        case DatePrototypeGetUTCFullYearIntrinsic:
        case DatePrototypeGetUTCMonthIntrinsic:
        case DatePrototypeGetUTCDateIntrinsic:
        case DatePrototypeGetUTCDayIntrinsic:
        case DatePrototypeGetUTCHoursIntrinsic:
        case DatePrototypeGetUTCMinutesIntrinsic:
        case DatePrototypeGetUTCSecondsIntrinsic:
        case DatePrototypeGetFullYearIntrinsic:
        case DatePrototypeGetMonthIntrinsic:
        case DatePrototypeGetDateIntrinsic:
        case DatePrototypeGetDayIntrinsic:
        case DatePrototypeGetHoursIntrinsic:
        case DatePrototypeGetMinutesIntrinsic:
        case DatePrototypeGetSecondsIntrinsic:
        case DatePrototypeGetTimezoneOffsetIntrinsic:
        case DatePrototypeGetYearIntrinsic: {
            insertChecks();
            // Every field comes out of one packed word, so the load and its validity check are a
            // separate node that all the accessors on a Date share.
            bool isUTC = false;
            switch (intrinsic) {
            case DatePrototypeGetUTCFullYearIntrinsic:
            case DatePrototypeGetUTCMonthIntrinsic:
            case DatePrototypeGetUTCDateIntrinsic:
            case DatePrototypeGetUTCDayIntrinsic:
            case DatePrototypeGetUTCHoursIntrinsic:
            case DatePrototypeGetUTCMinutesIntrinsic:
            case DatePrototypeGetUTCSecondsIntrinsic:
                isUTC = true;
                break;
            default:
                break;
            }
            Node* base = get(virtualRegisterForArgumentIncludingThis(0, registerOffset));
            Node* storage = addToGraph(DateGetStorage, OpInfo(isUTC), OpInfo(), base);
            setResult(addToGraph(DateGetInt32OrNaN, OpInfo(intrinsic), OpInfo(prediction), Edge(storage, KnownStorageUse)));
            return CallOptimizationResult::Inlined;
        }

        case DataViewGetInt8:
        case DataViewGetUint8:
        case DataViewGetInt16:
        case DataViewGetUint16:
        case DataViewGetInt32:
        case DataViewGetUint32:
        case DataViewGetFloat16:
        case DataViewGetFloat32:
        case DataViewGetFloat64:
        case DataViewGetBigInt64:
        case DataViewGetBigUint64: {
            // To inline data view accesses, we assume the architecture we're running on:
            // - Is little endian.
            // - Allows unaligned loads/stores without crashing. 

            if (argumentCountIncludingThis < 2)
                return CallOptimizationResult::DidNothing;
            if (m_inlineStackTop->m_exitProfile.hasExitSite(m_currentIndex, BadType))
                return CallOptimizationResult::DidNothing;

            if (intrinsic == DataViewGetFloat16 && !CCallHelpers::supportsFloat16(CPUFeatureSet::host()))
                return CallOptimizationResult::DidNothing;

            insertChecks();

            uint8_t byteSize;
            NodeType op = DataViewGetInt;
            bool isSigned = false;
            bool isResizable = false;
            switch (intrinsic) {
            case DataViewGetInt8:
                isSigned = true;
                [[fallthrough]];
            case DataViewGetUint8:
                byteSize = 1;
                break;

            case DataViewGetInt16:
                isSigned = true;
                [[fallthrough]];
            case DataViewGetUint16:
                byteSize = 2;
                break;

            case DataViewGetInt32:
                isSigned = true;
                [[fallthrough]];
            case DataViewGetUint32:
                byteSize = 4;
                break;

            case DataViewGetFloat16:
                byteSize = 2;
                op = DataViewGetFloat;
                break;
            case DataViewGetFloat32:
                byteSize = 4;
                op = DataViewGetFloat;
                break;
            case DataViewGetFloat64:
                byteSize = 8;
                op = DataViewGetFloat;
                break;

            case DataViewGetBigInt64:
                isSigned = true;
                [[fallthrough]];
            case DataViewGetBigUint64:
                byteSize = 8;
                break;
            default:
                RELEASE_ASSERT_NOT_REACHED();
            }

            TriState isLittleEndian = TriState::Indeterminate;
            Node* littleEndianChild = nullptr;
            if (byteSize > 1) {
                if (argumentCountIncludingThis < 3)
                    isLittleEndian = TriState::False;
                else {
                    littleEndianChild = get(virtualRegisterForArgumentIncludingThis(2, registerOffset));
                    if (littleEndianChild->hasConstant()) {
                        JSValue constant = littleEndianChild->constant()->value();
                        if (constant) {
                            isLittleEndian = constant.pureToBoolean();
                            if (isLittleEndian != TriState::Indeterminate)
                                littleEndianChild = nullptr;
                        }
                    } else
                        isLittleEndian = TriState::Indeterminate;
                }
            }

            if (m_inlineStackTop->m_exitProfile.hasExitSite(m_currentIndex, UnexpectedResizableArrayBufferView))
                isResizable = true;
            else
                isResizable = getArrayMode(Array::Read).mayBeResizableOrGrowableSharedTypedArray();

            DataViewData data { };
            data.isLittleEndian = isLittleEndian;
            data.isSigned = isSigned;
            data.isResizable = isResizable;
            data.byteSize = byteSize;

            setResult(
                addToGraph(op, OpInfo(data.asQuadWord), OpInfo(prediction), get(virtualRegisterForArgumentIncludingThis(0, registerOffset)), get(virtualRegisterForArgumentIncludingThis(1, registerOffset)), littleEndianChild));
            return CallOptimizationResult::Inlined;
        }

        case DataViewSetInt8:
        case DataViewSetUint8:
        case DataViewSetInt16:
        case DataViewSetUint16:
        case DataViewSetInt32:
        case DataViewSetUint32:
        case DataViewSetFloat16:
        case DataViewSetFloat32:
        case DataViewSetFloat64:
        case DataViewSetBigInt64:
        case DataViewSetBigUint64: {
            if (argumentCountIncludingThis < 3)
                return CallOptimizationResult::DidNothing;

            if (m_inlineStackTop->m_exitProfile.hasExitSite(m_currentIndex, BadType))
                return CallOptimizationResult::DidNothing;

            if (intrinsic == DataViewSetFloat16 && !CCallHelpers::supportsFloat16(CPUFeatureSet::host()))
                return CallOptimizationResult::DidNothing;

            insertChecks();

            uint8_t byteSize;
            bool isFloatingPoint = false;
            bool isSigned = false;
            bool isResizable = false;
            switch (intrinsic) {
            case DataViewSetInt8:
                isSigned = true;
                [[fallthrough]];
            case DataViewSetUint8:
                byteSize = 1;
                break;

            case DataViewSetInt16:
                isSigned = true;
                [[fallthrough]];
            case DataViewSetUint16:
                byteSize = 2;
                break;

            case DataViewSetInt32:
                isSigned = true;
                [[fallthrough]];
            case DataViewSetUint32:
                byteSize = 4;
                break;

            case DataViewSetFloat16:
                isFloatingPoint = true;
                byteSize = 2;
                break;
            case DataViewSetFloat32:
                isFloatingPoint = true;
                byteSize = 4;
                break;
            case DataViewSetFloat64:
                isFloatingPoint = true;
                byteSize = 8;
                break;

            case DataViewSetBigInt64:
                isSigned = true;
                [[fallthrough]];
            case DataViewSetBigUint64:
                byteSize = 8;
                break;
            default:
                RELEASE_ASSERT_NOT_REACHED();
            }

            TriState isLittleEndian = TriState::Indeterminate;
            Node* littleEndianChild = nullptr;
            if (byteSize > 1) {
                if (argumentCountIncludingThis < 4)
                    isLittleEndian = TriState::False;
                else {
                    littleEndianChild = get(virtualRegisterForArgumentIncludingThis(3, registerOffset));
                    if (littleEndianChild->hasConstant()) {
                        JSValue constant = littleEndianChild->constant()->value();
                        if (constant) {
                            isLittleEndian = constant.pureToBoolean();
                            if (isLittleEndian != TriState::Indeterminate)
                                littleEndianChild = nullptr;
                        }
                    } else
                        isLittleEndian = TriState::Indeterminate;
                }
            }

            if (m_inlineStackTop->m_exitProfile.hasExitSite(m_currentIndex, UnexpectedResizableArrayBufferView))
                isResizable = true;
            else
                isResizable = getArrayMode(Array::Read).mayBeResizableOrGrowableSharedTypedArray();

            DataViewData data { };
            data.isLittleEndian = isLittleEndian;
            data.isSigned = isSigned;
            data.isResizable = isResizable;
            data.byteSize = byteSize;
            data.isFloatingPoint = isFloatingPoint;

            addVarArgChild(get(virtualRegisterForArgumentIncludingThis(0, registerOffset)));
            addVarArgChild(get(virtualRegisterForArgumentIncludingThis(1, registerOffset)));
            addVarArgChild(get(virtualRegisterForArgumentIncludingThis(2, registerOffset)));
            addVarArgChild(littleEndianChild);

            addToGraph(Node::VarArg, DataViewSet, OpInfo(data.asQuadWord), OpInfo());
            setResult(addToGraph(JSConstant, OpInfo(m_constantUndefined)));
            return CallOptimizationResult::Inlined;
        }

#if USE(BUN_JSC_ADDITIONS)
        case BufferAccessorIntrinsic: {
            for (ExitKind kind : { BadType, BadIndexingType, OutOfBounds, Int52Overflow, Uncountable }) {
                if (m_inlineStackTop->m_exitProfile.hasExitSite(m_currentIndex, kind))
                    return CallOptimizationResult::DidNothing;
            }

            NativeExecutable* nativeExecutable = variant.nativeExecutable();
            if (!nativeExecutable)
                return CallOptimizationResult::DidNothing;
            std::optional<BufferAccessorDescriptor> descriptor = bufferAccessorDescriptor(nativeExecutable->function());
            if (!descriptor)
                return CallOptimizationResult::DidNothing;

            DataViewData data = descriptor->data;
            Array::Action action = descriptor->isWrite ? Array::Write : Array::Read;
            ArrayMode profiledMode = getArrayMode(action);
            if (m_inlineStackTop->m_exitProfile.hasExitSite(m_currentIndex, UnexpectedResizableArrayBufferView))
                data.isResizable = true;
            else
                data.isResizable = profiledMode.mayBeResizableOrGrowableSharedTypedArray();
            bool mayBeLargeTypedArray = profiledMode.mayBeLargeTypedArray() || m_inlineStackTop->m_exitProfile.hasExitSite(m_currentIndex, Overflow);
            ArrayMode arrayMode = ArrayMode(Array::SelectUsingPredictions, Array::NonArray, Array::InBounds, Array::AsIs, action, mayBeLargeTypedArray, data.isResizable);

            if (descriptor->byteLengthFromArgument) {
                int byteLengthArgument = descriptor->isWrite ? 3 : 2;
                if (argumentCountIncludingThis <= byteLengthArgument)
                    return CallOptimizationResult::DidNothing;
                Node* byteLength = get(virtualRegisterForArgumentIncludingThis(byteLengthArgument, registerOffset));
                if (!byteLength->isNumberConstant())
                    return CallOptimizationResult::DidNothing;
                double width = byteLength->asNumber();
                if (width != 1 && width != 2 && width != 4)
                    return CallOptimizationResult::DidNothing;
                data.byteSize = static_cast<uint8_t>(width);
            }

            auto offsetArgument = [&](int argumentIndex) -> Node* {
                if (argumentCountIncludingThis <= argumentIndex)
                    return jsConstant(jsNumber(0));
                Node* offset = get(virtualRegisterForArgumentIncludingThis(argumentIndex, registerOffset));
                if (!descriptor->byteLengthFromArgument && offset->isUndefinedOrNullConstant() && !offset->asJSValue().isNull())
                    return jsConstant(jsNumber(0));
                return offset;
            };

            if (descriptor->isWrite) {
                if (argumentCountIncludingThis < 2)
                    return CallOptimizationResult::DidNothing;

                insertChecks();

                Node* offset = offsetArgument(2);
                Node* returnValue = makeSafe(addToGraph(ArithAdd, offset, jsConstant(jsNumber(data.byteSize))));
                addVarArgChild(get(virtualRegisterForArgumentIncludingThis(0, registerOffset)));
                addVarArgChild(offset);
                addVarArgChild(get(virtualRegisterForArgumentIncludingThis(1, registerOffset)));
                addVarArgChild(nullptr);
                addToGraph(Node::VarArg, BufferWrite, OpInfo(arrayMode.asWord()), OpInfo(data.asQuadWord));
                setResult(returnValue);
                return CallOptimizationResult::Inlined;
            }

            insertChecks();

            Node* offset = offsetArgument(1);

            addVarArgChild(get(virtualRegisterForArgumentIncludingThis(0, registerOffset)));
            addVarArgChild(offset);
            addVarArgChild(nullptr);
            setResult(addToGraph(Node::VarArg, data.isFloatingPoint ? BufferReadFloat : BufferReadInt, OpInfo(arrayMode.asWord()), OpInfo(data.asQuadWord)));
            return CallOptimizationResult::Inlined;
        }
#endif // USE(BUN_JSC_ADDITIONS)

        case ObjectHasOwnIntrinsic:
        case HasOwnPropertyIntrinsic: {
            bool isObjectHasOwn = intrinsic == ObjectHasOwnIntrinsic;

            if (argumentCountIncludingThis < (isObjectHasOwn ? 3 : 2))
                return CallOptimizationResult::DidNothing;

            // This can be racy, that's fine. We know that once we observe that this is created,
            // that it will never be destroyed until the VM is destroyed. It's unlikely that
            // we'd ever get to the point where we inline this as an intrinsic without the
            // cache being created, however, it's possible if we always throw exceptions inside
            // hasOwnProperty.
            if (!m_vm->hasOwnPropertyCache())
                return CallOptimizationResult::DidNothing;

            insertChecks();
            Node* object = get(virtualRegisterForArgumentIncludingThis(isObjectHasOwn ? 1 : 0, registerOffset));
            Node* key = get(virtualRegisterForArgumentIncludingThis(isObjectHasOwn ? 2 : 1, registerOffset));
            Node* resultNode = addToGraph(HasOwnProperty, object, key);
            setResult(resultNode);
            return CallOptimizationResult::Inlined;
        }

        case StringPrototypeSubstringIntrinsic:
        case StringPrototypeSliceIntrinsic: {
            if (argumentCountIncludingThis < 2)
                return CallOptimizationResult::DidNothing;

            if (m_inlineStackTop->m_exitProfile.hasExitSite(m_currentIndex, BadType))
                return CallOptimizationResult::DidNothing;

            insertChecks();
            Node* thisString = get(virtualRegisterForArgumentIncludingThis(0, registerOffset));
            Node* start = get(virtualRegisterForArgumentIncludingThis(1, registerOffset));
            Node* end = nullptr;
            if (argumentCountIncludingThis > 2)
                end = get(virtualRegisterForArgumentIncludingThis(2, registerOffset));
            Node* resultNode = addToGraph(intrinsic == StringPrototypeSubstringIntrinsic ? StringSubstring : StringSlice, thisString, start, end);
            setResult(resultNode);
            return CallOptimizationResult::Inlined;
        }

        case StringPrototypeSubstrIntrinsic: {
            if (argumentCountIncludingThis < 2)
                return CallOptimizationResult::DidNothing;

            if (m_inlineStackTop->m_exitProfile.hasExitSite(m_currentIndex, BadType))
                return CallOptimizationResult::DidNothing;

            insertChecks();
            Node* thisString = get(virtualRegisterForArgumentIncludingThis(0, registerOffset));
            Node* start = get(virtualRegisterForArgumentIncludingThis(1, registerOffset));
            Node* length = nullptr;
            if (argumentCountIncludingThis > 2)
                length = get(virtualRegisterForArgumentIncludingThis(2, registerOffset));
            Node* resultNode = addToGraph(StringSubstr, thisString, start, length);
            setResult(resultNode);
            return CallOptimizationResult::Inlined;
        }

        case StringPrototypeToLowerCaseIntrinsic: {
            if (m_inlineStackTop->m_exitProfile.hasExitSite(m_currentIndex, BadType))
                return CallOptimizationResult::DidNothing;

            insertChecks();
            Node* thisString = get(virtualRegisterForArgumentIncludingThis(0, registerOffset));
            Node* resultNode = addToGraph(ToLowerCase, thisString);
            setResult(resultNode);
            return CallOptimizationResult::Inlined;
        }

        case StringPrototypeToUpperCaseIntrinsic: {
            if (m_inlineStackTop->m_exitProfile.hasExitSite(m_currentIndex, BadType))
                return CallOptimizationResult::DidNothing;

            insertChecks();
            Node* thisString = get(virtualRegisterForArgumentIncludingThis(0, registerOffset));
            Node* resultNode = addToGraph(ToUpperCase, thisString);
            setResult(resultNode);
            return CallOptimizationResult::Inlined;
        }

        case StringPrototypeTrimIntrinsic:
        case StringPrototypeTrimStartIntrinsic:
        case StringPrototypeTrimEndIntrinsic: {
            if (m_inlineStackTop->m_exitProfile.hasExitSite(m_currentIndex, BadType))
                return CallOptimizationResult::DidNothing;

            insertChecks();
            Node* thisString = get(virtualRegisterForArgumentIncludingThis(0, registerOffset));
            Node* resultNode = addToGraph(StringTrim, OpInfo(intrinsic), thisString);
            setResult(resultNode);
            return CallOptimizationResult::Inlined;
        }

        case NumberPrototypeToStringIntrinsic: {
            if (m_inlineStackTop->m_exitProfile.hasExitSite(m_currentIndex, BadType))
                return CallOptimizationResult::DidNothing;

            insertChecks();
            Node* thisNumber = get(virtualRegisterForArgumentIncludingThis(0, registerOffset));
            if (argumentCountIncludingThis == 1) {
                Node* resultNode = addToGraph(NumberToStringWithValidRadixConstant, OpInfo(10), thisNumber);
                setResult(resultNode);
            } else {
                Node* radix = get(virtualRegisterForArgumentIncludingThis(1, registerOffset));
                Node* resultNode = addToGraph(NumberToStringWithRadix, thisNumber, radix);
                setResult(resultNode);
            }
            return CallOptimizationResult::Inlined;
        }

        case NumberIsIntegerIntrinsic: {
            if (argumentCountIncludingThis < 2)
                return CallOptimizationResult::DidNothing;

            insertChecks();
            Node* input = get(virtualRegisterForArgumentIncludingThis(1, registerOffset));
            Node* resultNode = addToGraph(NumberIsInteger, input);
            setResult(resultNode);
            return CallOptimizationResult::Inlined;
        }

        case CPUMfenceIntrinsic:
        case CPURdtscIntrinsic:
        case CPUCpuidIntrinsic:
        case CPUPauseIntrinsic: {
#if CPU(X86_64)
            if (!m_graph.m_plan.isFTL())
                return CallOptimizationResult::DidNothing;
            insertChecks();
            setResult(addToGraph(CPUIntrinsic, OpInfo(intrinsic), OpInfo()));
            return CallOptimizationResult::Inlined;
#else
            return CallOptimizationResult::DidNothing;
#endif
        }

        case FunctionToStringIntrinsic: {
            if (m_inlineStackTop->m_exitProfile.hasExitSite(m_currentIndex, BadType))
                return CallOptimizationResult::DidNothing;

            insertChecks();
            Node* function = get(virtualRegisterForArgumentIncludingThis(0, registerOffset));
            Node* resultNode = addToGraph(FunctionToString, function);
            setResult(resultNode);
            return CallOptimizationResult::Inlined;
        }

        case FunctionBindIntrinsic: {
            if (m_inlineStackTop->m_exitProfile.hasExitSite(m_currentIndex, BadType))
                return CallOptimizationResult::DidNothing;

            constexpr int numChildren = static_cast<int>((JSBoundFunction::maxEmbeddedArgs + /* boundThis */ 1) + /* this */ 1);
            if (argumentCountIncludingThis > numChildren)
                return CallOptimizationResult::DidNothing;

            insertChecks();

            int index = 0;
            for (; index < argumentCountIncludingThis; ++index)
                addVarArgChild(get(virtualRegisterForArgumentIncludingThis(index, registerOffset)));
            for (; index < numChildren - static_cast<int>(JSBoundFunction::maxEmbeddedArgs); ++index)
                addVarArgChild(jsConstant(jsUndefined()));
            for (; index < numChildren; ++index)
                addVarArgChild(jsConstant(JSValue()));
            Node* resultNode = addToGraph(Node::VarArg, FunctionBind, OpInfo(0), OpInfo(static_cast<unsigned>(argumentCountIncludingThis >= 2 ? argumentCountIncludingThis - 2 : 0)));
            setResult(resultNode);
            return CallOptimizationResult::Inlined;
        }

        case NumberConstructorIntrinsic: {
            insertChecks();
            if (argumentCountIncludingThis <= 1)
                setResult(jsConstant(jsNumber(0)));
            else
                setResult(addToGraph(CallNumberConstructor, OpInfo(0), OpInfo(prediction), get(virtualRegisterForArgumentIncludingThis(1, registerOffset))));
            return CallOptimizationResult::Inlined;
        }

        case StringConstructorIntrinsic: {
            insertChecks();
            if (argumentCountIncludingThis <= 1)
                setResult(jsConstant(m_vm->smallStrings.emptyString()));
            else
                setResult(addToGraph(CallStringConstructor, get(virtualRegisterForArgumentIncludingThis(1, registerOffset))));
            return CallOptimizationResult::Inlined;
        }

        case BooleanConstructorIntrinsic: {
            insertChecks();
            if (argumentCountIncludingThis <= 1)
                setResult(jsConstant(jsBoolean(false)));
            else
                setResult(addToGraph(ToBoolean, get(virtualRegisterForArgumentIncludingThis(1, registerOffset))));
            return CallOptimizationResult::Inlined;
        }

#if ENABLE(WEBASSEMBLY)
        case WasmFunctionIntrinsic: {
            if (callOp != Call && !(callOp == TailCall && !allInlineFramesAreTailCalls()))
                return CallOptimizationResult::DidNothing;
            if (m_inlineStackTop->m_exitProfile.hasExitSite(m_currentIndex, BadType))
                return CallOptimizationResult::DidNothing;
            if (m_inlineStackTop->m_exitProfile.hasExitSite(m_currentIndex, BadConstantValue))
                return CallOptimizationResult::DidNothing;
            if (!m_graph.m_plan.isFTL())
                return CallOptimizationResult::DidNothing;

            // We encourage CallWasm conversion by checking callee constant here.
            // This allows strength reduction to fold this Call to CallWasm.
            auto* function = variant.function();
            if (!function)
                return CallOptimizationResult::DidNothing;

            insertChecks();
            auto* frozenFunction = m_graph.freeze(function);
            addToGraph(CheckIsConstant, OpInfo(frozenFunction), Edge(callee, CellUse));
            RELEASE_ASSERT(!didSetResult);
            addCall(resultOperand, callOp, OpInfo(), jsConstant(frozenFunction), argumentCountIncludingThis, registerOffset, prediction);
            didSetResult = true;
            return CallOptimizationResult::Inlined;
        }
#endif

        case BoundFunctionCallIntrinsic: {
            JSFunction* function = variant.function();
            if (!function)
                return CallOptimizationResult::DidNothing;
            JSBoundFunction* boundFunction = dynamicDowncast<JSBoundFunction>(function);
            if (!boundFunction)
                return CallOptimizationResult::DidNothing;

            insertChecks(true);
            auto* frozenFunction = m_graph.freeze(function);
            addToGraph(CheckIsConstant, OpInfo(frozenFunction), Edge(callee, CellUse));

            // Make a call. We don't try to get fancy with using the smallest operand number because
            // the stack layout phase should compress the stack anyway.
            //
            // We do not override the existing stack for this call. We newly allocate stack space and fill it with values
            // to keep OSR exit correct when we exit in the middle of this stack construction. We exit to the caller side
            // when we failed to construct this frame. And this is totally OK since we are not clobbering values.

            unsigned numberOfParameters = argumentCountIncludingThis;
            numberOfParameters++; // True return PC.
            numberOfParameters += boundFunction->boundArgsLength();

            // Start with a register offset that corresponds to the last in-use register.
            int newRegisterOffset = virtualRegisterForLocal(m_inlineStackTop->m_profiledBlock->numCalleeLocals() - 1).offset();
            newRegisterOffset -= numberOfParameters;
            newRegisterOffset -= CallFrame::headerSizeInRegisters;

            // Get the alignment right.
            newRegisterOffset = -WTF::roundUpToMultipleOf(stackAlignmentRegisters(), -newRegisterOffset);

            ensureLocals(m_inlineStackTop->remapOperand(VirtualRegister(newRegisterOffset)).toLocal());

            // We first emit all arguments in the graph (since it can involve newly added constants), and then we set all of them.
            // Once one of set has a check, the subsequent sets' checks need to be hoisted too. If we are interleaving jsConstant addition,
            // these checks can be hoisted above the constant which needs to be checked.
            //
            // Note that if check failed here, we exit to bound function's caller. Since bound function does not have side effect until we actually
            // call the wrapped function, this is OK.
            Vector<Node*> arguments;
            arguments.append(jsConstant(boundFunction->boundThis()));
            boundFunction->forEachBoundArg([&](JSValue argument) {
                arguments.append(jsConstant(argument));
                return IterationStatus::Continue;
            });

            if (argumentCountIncludingThis > 1) {
                for (int index = 1; index < argumentCountIncludingThis; ++index)
                    arguments.append(get(virtualRegisterForArgumentIncludingThis(index, registerOffset)));
            }

            // Issue SetLocals. This has two effects:
            // 1) That's how handleCall() sees the arguments.
            // 2) If we inline then this ensures that the arguments are flushed so that if you use
            //    the dreaded arguments object on the call target, the right things happen. Well, sort of -
            //    since we only really care about 'this' in this case. But we're not going to take that
            //    shortcut.
            unsigned currentArgumentIndex = 0;
            for (Node* argument : arguments)
                set(virtualRegisterForArgumentIncludingThis(currentArgumentIndex++, newRegisterOffset), argument, ImmediateNakedSet);

            // We've set some locals, but they are not user-visible since they are newly allocated for this inlined call. It's still OK to exit from here.
            // JSBoundFunction's trampoline does not have user-visible effect. So exiting to the pre-bound function location is OK.
            emitExitOK();

            // Bound function itself is completely wiped. And we should behave as if the current caller is directly calling this function.
            // If the current caller is calling the callee in a tail-call form, then it should be a tail-call.
            Terminality terminality = handleCall(resultOperand, callOp, kind, osrExitIndex, jsConstant(boundFunction->targetFunction()), numberOfParameters - 1, newRegisterOffset, CallLinkStatus(CallVariant(boundFunction->targetFunction())), prediction, nullptr);
            didSetResult = true;
            return terminality == NonTerminal ? CallOptimizationResult::Inlined : CallOptimizationResult::InlinedTerminal;
        }

        case AsyncIteratorIntrinsic:
        case IteratorIntrinsic: {
            insertChecks();
            Node* thisNode = get(virtualRegisterForArgumentIncludingThis(0, registerOffset));
            setResult(addToGraph(ToThis, OpInfo(ECMAMode::strict()), OpInfo(prediction), thisNode));
            return CallOptimizationResult::Inlined;
        }

        case IteratorHelperCreateIntrinsic: {
            if (argumentCountIncludingThis < 3)
                return CallOptimizationResult::DidNothing;

            insertChecks();
            JSGlobalObject* globalObject = m_graph.globalObjectFor(currentNodeOrigin().semantic);
            Node* generator = get(virtualRegisterForArgumentIncludingThis(1, registerOffset));
            Node* underlyingIterator = get(virtualRegisterForArgumentIncludingThis(2, registerOffset));
            Node* iteratorHelper  = addToGraph(NewInternalFieldObject, OpInfo(m_graph.registerStructure(globalObject->iteratorHelperStructure())));
            addToGraph(PutInternalField, OpInfo(static_cast<uint32_t>(JSIteratorHelper::Field::Generator)), iteratorHelper, generator);
            addToGraph(PutInternalField, OpInfo(static_cast<uint32_t>(JSIteratorHelper::Field::UnderlyingIterator)), iteratorHelper, underlyingIterator);
            setResult(iteratorHelper);
            return CallOptimizationResult::Inlined;
        }

        case WrapForValidIteratorCreateIntrinsic: {
            if (argumentCountIncludingThis < 3)
                return CallOptimizationResult::DidNothing;

            insertChecks();
            JSGlobalObject* globalObject = m_graph.globalObjectFor(currentNodeOrigin().semantic);
            Node* iterator = get(virtualRegisterForArgumentIncludingThis(1, registerOffset));
            Node* nextMethod = get(virtualRegisterForArgumentIncludingThis(2, registerOffset));
            Node* wrapperObject = addToGraph(NewInternalFieldObject, OpInfo(m_graph.registerStructure(globalObject->wrapForValidIteratorStructure())));
            addToGraph(PutInternalField, OpInfo(static_cast<uint32_t>(JSWrapForValidIterator::Field::IteratedIterator)), wrapperObject, iterator);
            addToGraph(PutInternalField, OpInfo(static_cast<uint32_t>(JSWrapForValidIterator::Field::IteratedNextMethod)), wrapperObject, nextMethod);
            setResult(wrapperObject);
            return CallOptimizationResult::Inlined;
        }

        case RegExpStringIteratorCreateIntrinsic: {
            if (argumentCountIncludingThis < 5)
                return CallOptimizationResult::DidNothing;

            insertChecks();
            JSGlobalObject* globalObject = m_graph.globalObjectFor(currentNodeOrigin().semantic);
            Node* regExp = get(virtualRegisterForArgumentIncludingThis(1, registerOffset));
            Node* string = get(virtualRegisterForArgumentIncludingThis(2, registerOffset));
            Node* global = get(virtualRegisterForArgumentIncludingThis(3, registerOffset));
            Node* fullUnicode = get(virtualRegisterForArgumentIncludingThis(4, registerOffset));
            Node* regExpStringIterator = addToGraph(NewInternalFieldObject, OpInfo(m_graph.registerStructure(globalObject->regExpStringIteratorStructure())));
            addToGraph(PutInternalField, OpInfo(static_cast<uint32_t>(JSRegExpStringIterator::Field::RegExp)), regExpStringIterator, regExp);
            addToGraph(PutInternalField, OpInfo(static_cast<uint32_t>(JSRegExpStringIterator::Field::String)), regExpStringIterator, string);
            // Combine global and fullUnicode into a single flags field: flags = global | (fullUnicode << 1)
            Node* one = addToGraph(JSConstant, OpInfo(m_graph.freeze(jsNumber(1))));
            Node* fullUnicodeShifted = addToGraph(ArithBitLShift, fullUnicode, one);
            Node* flags = addToGraph(ArithBitOr, global, fullUnicodeShifted);
            addToGraph(PutInternalField, OpInfo(static_cast<uint32_t>(JSRegExpStringIterator::Field::Flags)), regExpStringIterator, flags);
            setResult(regExpStringIterator);
            return CallOptimizationResult::Inlined;
        }

        case ResolvePromiseWithFirstResolvingFunctionCallCheckIntrinsic: {
            if (argumentCountIncludingThis < 3)
                return CallOptimizationResult::DidNothing;

            insertChecks();
            Node* promise = get(virtualRegisterForArgumentIncludingThis(1, registerOffset));
            Node* argument = get(virtualRegisterForArgumentIncludingThis(2, registerOffset));
            addToGraph(ResolvePromiseFirstResolving, Edge(promise, KnownCellUse), Edge(argument));
            setResult(addToGraph(JSConstant, OpInfo(m_constantUndefined)));
            return CallOptimizationResult::Inlined;
        }

        case RejectPromiseWithFirstResolvingFunctionCallCheckIntrinsic: {
            if (argumentCountIncludingThis < 3)
                return CallOptimizationResult::DidNothing;

            insertChecks();
            Node* promise = get(virtualRegisterForArgumentIncludingThis(1, registerOffset));
            Node* argument = get(virtualRegisterForArgumentIncludingThis(2, registerOffset));
            addToGraph(RejectPromiseFirstResolving, Edge(promise, KnownCellUse), Edge(argument));
            setResult(addToGraph(JSConstant, OpInfo(m_constantUndefined)));
            return CallOptimizationResult::Inlined;
        }

        case FulfillPromiseWithFirstResolvingFunctionCallCheckIntrinsic: {
            if (argumentCountIncludingThis < 3)
                return CallOptimizationResult::DidNothing;

            insertChecks();
            Node* promise = get(virtualRegisterForArgumentIncludingThis(1, registerOffset));
            Node* argument = get(virtualRegisterForArgumentIncludingThis(2, registerOffset));
            addToGraph(FulfillPromiseFirstResolving, Edge(promise, KnownCellUse), Edge(argument));
            setResult(addToGraph(JSConstant, OpInfo(m_constantUndefined)));
            return CallOptimizationResult::Inlined;
        }

        case NewResolvedPromiseIntrinsic: {
            if (argumentCountIncludingThis < 2)
                return CallOptimizationResult::DidNothing;

            insertChecks();
            Node* argument = get(virtualRegisterForArgumentIncludingThis(1, registerOffset));
            setResult(addToGraph(NewResolvedPromise, Edge(argument)));
            return CallOptimizationResult::Inlined;
        }

        case NewRejectedPromiseIntrinsic: {
            if (argumentCountIncludingThis < 2)
                return CallOptimizationResult::DidNothing;

            insertChecks();
            Node* argument = get(virtualRegisterForArgumentIncludingThis(1, registerOffset));
            setResult(addToGraph(NewRejectedPromise, Edge(argument)));
            return CallOptimizationResult::Inlined;
        }

        case PromiseConstructorResolveIntrinsic: {
            if (argumentCountIncludingThis < 2)
                return CallOptimizationResult::DidNothing;

            if (m_inlineStackTop->m_exitProfile.hasExitSite(m_currentIndex, BadType))
                return CallOptimizationResult::DidNothing;
            if (m_inlineStackTop->m_exitProfile.hasExitSite(m_currentIndex, BadConstantValue))
                return CallOptimizationResult::DidNothing;
            if (m_inlineStackTop->m_exitProfile.hasExitSite(m_currentIndex, BadCache))
                return CallOptimizationResult::DidNothing;

            insertChecks();
            Node* constructor = get(virtualRegisterForArgumentIncludingThis(0, registerOffset));
            Node* argument = get(virtualRegisterForArgumentIncludingThis(1, registerOffset));
            setResult(addToGraph(PromiseResolve, Edge(constructor, ObjectUse), Edge(argument)));
            return CallOptimizationResult::Inlined;
        }

        case PromiseResolveIntrinsic: {
            if (argumentCountIncludingThis < 3)
                return CallOptimizationResult::DidNothing;

            if (m_inlineStackTop->m_exitProfile.hasExitSite(m_currentIndex, BadType))
                return CallOptimizationResult::DidNothing;
            if (m_inlineStackTop->m_exitProfile.hasExitSite(m_currentIndex, BadConstantValue))
                return CallOptimizationResult::DidNothing;
            if (m_inlineStackTop->m_exitProfile.hasExitSite(m_currentIndex, BadCache))
                return CallOptimizationResult::DidNothing;

            insertChecks();
            Node* constructor = get(virtualRegisterForArgumentIncludingThis(1, registerOffset));
            Node* argument = get(virtualRegisterForArgumentIncludingThis(2, registerOffset));
            setResult(addToGraph(PromiseResolve, Edge(constructor, ObjectUse), Edge(argument)));
            return CallOptimizationResult::Inlined;
        }

        case PromiseConstructorRejectIntrinsic: {
            if (argumentCountIncludingThis < 2)
                return CallOptimizationResult::DidNothing;

            if (m_inlineStackTop->m_exitProfile.hasExitSite(m_currentIndex, BadType))
                return CallOptimizationResult::DidNothing;
            if (m_inlineStackTop->m_exitProfile.hasExitSite(m_currentIndex, BadConstantValue))
                return CallOptimizationResult::DidNothing;
            if (m_inlineStackTop->m_exitProfile.hasExitSite(m_currentIndex, BadCache))
                return CallOptimizationResult::DidNothing;

            insertChecks();
            Node* constructor = get(virtualRegisterForArgumentIncludingThis(0, registerOffset));
            Node* argument = get(virtualRegisterForArgumentIncludingThis(1, registerOffset));
            setResult(addToGraph(PromiseReject, Edge(constructor, ObjectUse), Edge(argument)));
            return CallOptimizationResult::Inlined;
        }

        case PromiseRejectIntrinsic: {
            if (argumentCountIncludingThis < 3)
                return CallOptimizationResult::DidNothing;

            if (m_inlineStackTop->m_exitProfile.hasExitSite(m_currentIndex, BadType))
                return CallOptimizationResult::DidNothing;
            if (m_inlineStackTop->m_exitProfile.hasExitSite(m_currentIndex, BadConstantValue))
                return CallOptimizationResult::DidNothing;
            if (m_inlineStackTop->m_exitProfile.hasExitSite(m_currentIndex, BadCache))
                return CallOptimizationResult::DidNothing;

            insertChecks();
            Node* constructor = get(virtualRegisterForArgumentIncludingThis(1, registerOffset));
            Node* argument = get(virtualRegisterForArgumentIncludingThis(2, registerOffset));
            setResult(addToGraph(PromiseReject, Edge(constructor, ObjectUse), Edge(argument)));
            return CallOptimizationResult::Inlined;
        }

        case PromisePrototypeThenIntrinsic: {
            if (argumentCountIncludingThis < 1)
                return CallOptimizationResult::DidNothing;

            if (m_inlineStackTop->m_exitProfile.hasExitSite(m_currentIndex, BadType))
                return CallOptimizationResult::DidNothing;
            if (m_inlineStackTop->m_exitProfile.hasExitSite(m_currentIndex, BadConstantValue))
                return CallOptimizationResult::DidNothing;
            if (m_inlineStackTop->m_exitProfile.hasExitSite(m_currentIndex, BadCache))
                return CallOptimizationResult::DidNothing;

            insertChecks();
            Node* promise = get(virtualRegisterForArgumentIncludingThis(0, registerOffset));
            Node* onFulfilled = nullptr;
            if (argumentCountIncludingThis < 2)
                onFulfilled = addToGraph(JSConstant, OpInfo(m_constantUndefined));
            else
                onFulfilled = get(virtualRegisterForArgumentIncludingThis(1, registerOffset));

            Node* onRejected = nullptr;
            if (argumentCountIncludingThis < 3)
                onRejected = addToGraph(JSConstant, OpInfo(m_constantUndefined));
            else
                onRejected = get(virtualRegisterForArgumentIncludingThis(2, registerOffset));

            setResult(addToGraph(PromiseThen, Edge(promise, PromiseObjectUse), Edge(onFulfilled), Edge(onRejected)));
            return CallOptimizationResult::Inlined;
        }

        case PromisePrototypeCatchIntrinsic: {
            if (argumentCountIncludingThis < 1)
                return CallOptimizationResult::DidNothing;

            if (m_inlineStackTop->m_exitProfile.hasExitSite(m_currentIndex, BadType))
                return CallOptimizationResult::DidNothing;
            if (m_inlineStackTop->m_exitProfile.hasExitSite(m_currentIndex, BadConstantValue))
                return CallOptimizationResult::DidNothing;
            if (m_inlineStackTop->m_exitProfile.hasExitSite(m_currentIndex, BadCache))
                return CallOptimizationResult::DidNothing;

            JSGlobalObject* globalObject = m_inlineStackTop->m_codeBlock->globalObject();

            if (!m_graph.isWatchingPromiseThenWatchpoint(currentCodeOrigin()))
                return CallOptimizationResult::DidNothing;

            Structure* promiseStructure = globalObject->promiseStructure();
            m_graph.registerStructure(promiseStructure);
            ASSERT(promiseStructure->storedPrototype().isObject());
            ASSERT(promiseStructure->storedPrototype().asCell()->classInfo() == JSPromisePrototype::info());

            FrozenValue* promisePrototypeObjectValue = m_graph.freeze(promiseStructure->storedPrototype());
            Structure* promisePrototypeStructure = promisePrototypeObjectValue->structure();

            auto isPromisePropertySame = [&] (JSValue primordialProperty, UniquedStringImpl* propertyUID) {
                JSValue currentProperty;
                if (!m_graph.getPrototypeProperty(promiseStructure->storedPrototypeObject(), promisePrototypeStructure, propertyUID, currentProperty))
                    return false;
                return currentProperty == primordialProperty;
            };

            if (!isPromisePropertySame(globalObject->promiseProtoThenFunction(), m_vm->propertyNames->then.impl()))
                return CallOptimizationResult::DidNothing;

            insertChecks();

            Node* promise = get(virtualRegisterForArgumentIncludingThis(0, registerOffset));
            addToGraph(Check, Edge(promise, PromiseObjectUse));

            addToGraph(CheckStructure, OpInfo(m_graph.addStructureSet(promiseStructure)), promise);

            Node* onFulfilled = addToGraph(JSConstant, OpInfo(m_constantUndefined));

            Node* onRejected = nullptr;
            if (argumentCountIncludingThis < 2)
                onRejected = addToGraph(JSConstant, OpInfo(m_constantUndefined));
            else
                onRejected = get(virtualRegisterForArgumentIncludingThis(1, registerOffset));

            setResult(addToGraph(PromiseThen, Edge(promise, PromiseObjectUse), Edge(onFulfilled), Edge(onRejected)));
            return CallOptimizationResult::Inlined;
        }

        default:
            return CallOptimizationResult::DidNothing;
        }
    };

    CallOptimizationResult optimizationResult = inlineIntrinsic();
    if (optimizationResult != CallOptimizationResult::DidNothing) {
        RELEASE_ASSERT(didSetResult);
        return optimizationResult;
    }
    return CallOptimizationResult::DidNothing;
}

template<typename ChecksFunctor>
bool ByteCodeParser::handleDOMJITCall(Node* callTarget, Operand result, const DOMJIT::Signature* signature, int registerOffset, int argumentCountIncludingThis, SpeculatedType prediction, NOESCAPE const ChecksFunctor& insertChecks)
{
    if (argumentCountIncludingThis != static_cast<int>(1 + signature->argumentCount))
        return false;
    if (m_inlineStackTop->m_exitProfile.hasExitSite(m_currentIndex, BadType))
        return false;

    // FIXME: Currently, we only support functions which arguments are up to 2.
    // Eventually, we should extend this. But possibly, 2 or 3 can cover typical use cases.
    // https://bugs.webkit.org/show_bug.cgi?id=164346
    ASSERT_WITH_MESSAGE(argumentCountIncludingThis <= JSC_DOMJIT_SIGNATURE_MAX_ARGUMENTS_INCLUDING_THIS, "Currently CallDOM does not support an arbitrary length arguments.");

    insertChecks();
    addCall(result, Call, OpInfo(signature), callTarget, argumentCountIncludingThis, registerOffset, prediction);
    return true;
}


template<typename ChecksFunctor>
bool ByteCodeParser::handleIntrinsicGetter(Operand result, SpeculatedType prediction, const GetByVariant& variant, Node* thisNode, Node* unwrapped, NOESCAPE const ChecksFunctor& insertChecks)
{
    if (thisNode != unwrapped)
        return false;

    switch (variant.intrinsic()) {
    case DataViewByteLengthIntrinsic: {
        if (m_inlineStackTop->m_exitProfile.hasExitSite(m_currentIndex, BadIndexingType)
            || m_inlineStackTop->m_exitProfile.hasExitSite(m_currentIndex, OutOfBounds))
            return false;

        ASSERT((*variant.structureSet().begin())->typeInfo().type() == DataViewType);
        bool mayBeLargeArrayBuffer = !isInt32Speculation(prediction) || m_inlineStackTop->m_exitProfile.hasExitSite(m_currentIndex, Overflow);
#if !USE(LARGE_TYPED_ARRAYS)
        if (mayBeLargeArrayBuffer)
            return false;
#endif

        addToGraph(Check, Edge(thisNode, DataViewObjectUse));
        addToGraph(CheckDetached, thisNode);

        bool mayBeResizableOrGrowableSharedArrayBuffer = m_inlineStackTop->m_exitProfile.hasExitSite(m_currentIndex, UnexpectedResizableArrayBufferView);
        variant.structureSet().forEach([&](Structure* structure) {
            ASSERT(structure->typeInfo().type() == DataViewType);
            mayBeResizableOrGrowableSharedArrayBuffer |= isResizableOrGrowableSharedTypedArrayIncludingDataView(structure->classInfoForCells());
        });

        NodeType op = mayBeLargeArrayBuffer ? DataViewGetByteLengthAsInt52 : DataViewGetByteLength;
        Node* lengthNode = addToGraph(op, OpInfo(mayBeResizableOrGrowableSharedArrayBuffer), Edge(thisNode, DataViewObjectUse));
        if (mayBeResizableOrGrowableSharedArrayBuffer)
            lengthNode->mergeFlags(NodeMustGenerate);
        emitExitOK();

        set(result, lengthNode);
        return true;
    }
    case TypedArrayByteLengthIntrinsic: {
        bool mayBeLargeTypedArray = !isInt32Speculation(prediction) || m_inlineStackTop->m_exitProfile.hasExitSite(m_currentIndex, Overflow);
#if !USE(LARGE_TYPED_ARRAYS)
        if (mayBeLargeTypedArray)
            return false;
#endif
        TypedArrayType type = typedArrayType((*variant.structureSet().begin())->typeInfo().type());
        Array::Type arrayType = toArrayType(type);
        bool mayBeResizableOrGrowableSharedTypedArray = m_inlineStackTop->m_exitProfile.hasExitSite(m_currentIndex, UnexpectedResizableArrayBufferView);
        size_t logSize = logElementSize(type);

        variant.structureSet().forEach([&] (Structure* structure) {
            TypedArrayType curType = typedArrayType(structure->typeInfo().type());
            ASSERT(logSize == logElementSize(curType));
            arrayType = refineTypedArrayType(arrayType, curType);
            mayBeResizableOrGrowableSharedTypedArray |= isResizableOrGrowableSharedTypedArrayIncludingDataView(structure->classInfoForCells());
            ASSERT(arrayType != Array::Generic);
        });

        insertChecks();
        NodeType op = mayBeLargeTypedArray ? GetTypedArrayLengthAsInt52 : GetArrayLength;
        Node* lengthNode = addToGraph(op, OpInfo(ArrayMode(arrayType, Array::NonArray, Array::InBounds, Array::AsIs, Array::Read, mayBeLargeTypedArray, mayBeResizableOrGrowableSharedTypedArray).asWord()), thisNode);
        // Our ArrayMode shouldn't cause us to exit here so we should be ok to exit without effects.
        emitExitOK();

        if (!logSize) {
            set(result, lengthNode);
            return true;
        }

        // We cannot use a BitLShift here because typed arrays may have a byteLength that overflows Int32.
        Node* typeSize = jsConstant(jsNumber(1 << logSize));
        set(result, addToGraph(ArithMul, lengthNode, typeSize));

        return true;
    }

    case TypedArrayLengthIntrinsic: {
        bool mayBeLargeTypedArray = !isInt32Speculation(prediction) || m_inlineStackTop->m_exitProfile.hasExitSite(m_currentIndex, Overflow);
#if !USE(LARGE_TYPED_ARRAYS)
        if (mayBeLargeTypedArray)
            return false;
#endif
        TypedArrayType type = typedArrayType((*variant.structureSet().begin())->typeInfo().type());
        Array::Type arrayType = toArrayType(type);
        bool mayBeResizableOrGrowableSharedTypedArray = m_inlineStackTop->m_exitProfile.hasExitSite(m_currentIndex, UnexpectedResizableArrayBufferView);

        variant.structureSet().forEach([&] (Structure* structure) {
            TypedArrayType curType = typedArrayType(structure->typeInfo().type());
            arrayType = refineTypedArrayType(arrayType, curType);
            mayBeResizableOrGrowableSharedTypedArray |= isResizableOrGrowableSharedTypedArrayIncludingDataView(structure->classInfoForCells());
            ASSERT(arrayType != Array::Generic);
        });

        insertChecks();
        NodeType op = mayBeLargeTypedArray ? GetTypedArrayLengthAsInt52 : GetArrayLength;
        set(result, addToGraph(op, OpInfo(ArrayMode(arrayType, Array::NonArray, Array::InBounds, Array::AsIs, Array::Read, mayBeLargeTypedArray, mayBeResizableOrGrowableSharedTypedArray).asWord()), thisNode));

        return true;
    }

    case TypedArrayByteOffsetIntrinsic: {
        bool mayBeLargeTypedArray = !isInt32Speculation(prediction) || m_inlineStackTop->m_exitProfile.hasExitSite(m_currentIndex, Overflow);
#if !USE(LARGE_TYPED_ARRAYS)
        if (mayBeLargeTypedArray)
            return false;
#endif

        TypedArrayType type = typedArrayType((*variant.structureSet().begin())->typeInfo().type());
        Array::Type arrayType = toArrayType(type);
        bool mayBeResizableOrGrowableSharedTypedArray = m_inlineStackTop->m_exitProfile.hasExitSite(m_currentIndex, UnexpectedResizableArrayBufferView);

        variant.structureSet().forEach([&] (Structure* structure) {
            TypedArrayType curType = typedArrayType(structure->typeInfo().type());
            arrayType = refineTypedArrayType(arrayType, curType);
            mayBeResizableOrGrowableSharedTypedArray |= isResizableOrGrowableSharedTypedArrayIncludingDataView(structure->classInfoForCells());
            ASSERT(arrayType != Array::Generic);
        });


        insertChecks();
        NodeType op = mayBeLargeTypedArray ? GetTypedArrayByteOffsetAsInt52 : GetTypedArrayByteOffset;
        set(result, addToGraph(op, OpInfo(ArrayMode(arrayType, Array::NonArray, Array::InBounds, Array::AsIs, Array::Read, mayBeLargeTypedArray, mayBeResizableOrGrowableSharedTypedArray).asWord()), thisNode));

        return true;
    }

    case TypedArrayBufferIntrinsic: {
        insertChecks();
        addToGraph(CheckStructure, OpInfo(m_graph.addStructureSet(variant.structureSet())), thisNode);
        set(result, addToGraph(GetTypedArrayBuffer, Edge(thisNode, KnownCellUse)));
        return true;
    }

    case UnderscoreProtoIntrinsic: {
        insertChecks();

        bool canFold = !variant.structureSet().isEmpty();
        JSValue prototype;
        variant.structureSet().forEach([&] (Structure* structure) {
            if (structure->typeInfo().overridesGetPrototype()) {
                canFold = false;
                return;
            }

            if (structure->hasPolyProto()) {
                canFold = false;
                return;
            }
            if (!prototype)
                prototype = structure->storedPrototype();
            else if (prototype != structure->storedPrototype())
                canFold = false;
        });

        // OK, only one prototype is found. We perform constant folding here.
        // This information is important for super's constructor call to get new.target constant.
        if (prototype && canFold) {
            set(result, weakJSConstant(prototype));
            return true;
        }

        set(result, addToGraph(GetPrototypeOf, OpInfo(0), OpInfo(prediction), thisNode));
        return true;
    }

    case SpeciesGetterIntrinsic: {
        insertChecks();
        set(result, addToGraph(ToThis, OpInfo(ECMAMode::strict()), OpInfo(prediction), thisNode));
        return true;
    }

#if ENABLE(WEBASSEMBLY)
    case WebAssemblyInstanceExportsIntrinsic: {
        if (variant.structureSet().isEmpty())
            return false;

        bool canOptimize = true;
        variant.structureSet().forEach([&](Structure* structure) {
            if (structure->typeInfo().type() != WebAssemblyInstanceType)
                canOptimize = false;
        });
        if (!canOptimize)
            return false;

        // We do not need to actually look up CustomGetterSetter here. Checking Structures or registering watchpoints are enough,
        // since replacement of CustomGetterSetter always incurs Structure transition.
        if (!check(variant.conditionSet()))
            return false;
        addToGraph(CheckStructure, OpInfo(m_graph.addStructureSet(variant.structureSet())), thisNode);
        set(result, addToGraph(GetWebAssemblyInstanceExports, Edge(thisNode, KnownCellUse)));
        return true;
    }
#endif

    case JSSetSizeIntrinsic: {
        insertChecks();
        set(result, addToGraph(MapOrSetSize, Edge(thisNode, SetObjectUse)));
        return true;
    }

    case JSMapSizeIntrinsic: {
        insertChecks();
        set(result, addToGraph(MapOrSetSize, Edge(thisNode, MapObjectUse)));
        return true;
    }

    case RegExpHasIndicesIntrinsic:
    case RegExpGlobalIntrinsic:
    case RegExpIgnoreCaseIntrinsic:
    case RegExpMultilineIntrinsic:
    case RegExpDotAllIntrinsic:
    case RegExpUnicodeIntrinsic:
    case RegExpUnicodeSetsIntrinsic:
    case RegExpStickyIntrinsic: {
        Yarr::Flags flag;
        switch (variant.intrinsic()) {
        case RegExpHasIndicesIntrinsic: flag = Yarr::Flags::HasIndices; break;
        case RegExpGlobalIntrinsic: flag = Yarr::Flags::Global; break;
        case RegExpIgnoreCaseIntrinsic: flag = Yarr::Flags::IgnoreCase; break;
        case RegExpMultilineIntrinsic: flag = Yarr::Flags::Multiline; break;
        case RegExpDotAllIntrinsic: flag = Yarr::Flags::DotAll; break;
        case RegExpUnicodeIntrinsic: flag = Yarr::Flags::Unicode; break;
        case RegExpUnicodeSetsIntrinsic: flag = Yarr::Flags::UnicodeSets; break;
        case RegExpStickyIntrinsic: flag = Yarr::Flags::Sticky; break;
        default: RELEASE_ASSERT_NOT_REACHED(); flag = Yarr::Flags::Global; break;
        }
        insertChecks();
        set(result, addToGraph(GetRegExpFlag, OpInfo(flag), Edge(thisNode, RegExpObjectUse)));
        return true;
    }

    default:
        return false;
    }
    RELEASE_ASSERT_NOT_REACHED();
}

NODELETE static void blessCallDOMGetter(Node* node)
{
    DOMJIT::CallDOMGetterSnippet* snippet = node->callDOMGetterData()->snippet;
    if (snippet && !snippet->effect.mustGenerate())
        node->clearFlags(NodeMustGenerate);
}

bool ByteCodeParser::handleDOMJITGetter(Operand result, const GetByVariant& variant, Node* thisNode, Node* unwrapped, unsigned identifierNumber, SpeculatedType prediction)
{
    if (!variant.domAttribute())
        return false;

    auto* domAttribute = variant.domAttribute();

    // We do not need to actually look up CustomGetterSetter here. Checking Structures or registering watchpoints are enough,
    // since replacement of CustomGetterSetter always incurs Structure transition.
    if (!check(variant.conditionSet()))
        return false;
    addToGraph(CheckStructure, OpInfo(m_graph.addStructureSet(variant.structureSet())), unwrapped);
    
    // We do not need to emit CheckIsConstant thingy here. When the custom accessor is replaced to different one, Structure transition occurs.
    addToGraph(CheckJSCast, OpInfo(domAttribute->classInfo), unwrapped);
    
    bool wasSeenInJIT = true;
    GetByStatus* status = m_graph.m_plan.recordedStatuses().addGetByStatus(currentCodeOrigin(), GetByStatus(GetByStatus::CustomAccessor, wasSeenInJIT));
    bool success = status->appendVariant(variant);
    RELEASE_ASSERT(success);
    addToGraph(FilterGetByStatus, OpInfo(status), thisNode);

    CallDOMGetterData* callDOMGetterData = m_graph.m_callDOMGetterData.add();
    callDOMGetterData->customAccessorGetter = variant.customAccessorGetter();
    ASSERT(callDOMGetterData->customAccessorGetter);
    // JITOperationList::assertIsJITOperation(callDOMGetterData->customAccessorGetter);
    callDOMGetterData->requiredClassInfo = domAttribute->classInfo;

    if (const auto* domJIT = domAttribute->domJIT) {
        callDOMGetterData->domJIT = domJIT;
        Ref<DOMJIT::CallDOMGetterSnippet> snippet = domJIT->compiler()();
        callDOMGetterData->snippet = snippet.ptr();
        m_graph.m_domJITSnippets.append(WTF::move(snippet));
    }
    DOMJIT::CallDOMGetterSnippet* callDOMGetterSnippet = callDOMGetterData->snippet;
    callDOMGetterData->identifierNumber = identifierNumber;

    Node* callDOMGetterNode = nullptr;
    // GlobalObject of thisNode is always used to create a DOMWrapper.
    if (callDOMGetterSnippet && callDOMGetterSnippet->requireGlobalObject) {
        Node* globalObject = addToGraph(GetGlobalObject, thisNode);
        callDOMGetterNode = addToGraph(CallDOMGetter, OpInfo(callDOMGetterData), OpInfo(prediction), thisNode, globalObject);
    } else
        callDOMGetterNode = addToGraph(CallDOMGetter, OpInfo(callDOMGetterData), OpInfo(prediction), thisNode);
    blessCallDOMGetter(callDOMGetterNode);
    set(result, callDOMGetterNode);
    return true;
}

bool ByteCodeParser::handleModuleNamespaceLoad(VirtualRegister result, SpeculatedType prediction, Node* base, GetByStatus getById)
{
    if (m_inlineStackTop->m_exitProfile.hasExitSite(m_currentIndex, BadConstantValue))
        return false;
    addToGraph(CheckIsConstant, OpInfo(m_graph.freeze(getById.moduleNamespaceObject())), Edge(base, CellUse));

    addToGraph(FilterGetByStatus, OpInfo(m_graph.m_plan.recordedStatuses().addGetByStatus(currentCodeOrigin(), getById)), base);

    // Ideally we wouldn't have to do this Phantom. But:
    //
    // For the constant case: we must do it because otherwise we would have no way of knowing
    // that the scope is live at OSR here.
    //
    // For the non-constant case: GetClosureVar could be DCE'd, but baseline's implementation
    // won't be able to handle an Undefined scope.
    addToGraph(Phantom, base);

    // Constant folding in the bytecode parser is important for performance. This may not
    // have executed yet. If it hasn't, then we won't have a prediction. Lacking a
    // prediction, we'd otherwise think that it has to exit. Then when it did execute, we
    // would recompile. But if we can fold it here, we avoid the exit.
    m_graph.freeze(getById.moduleEnvironment());
    if (JSValue value = m_graph.tryGetConstantClosureVar(getById.moduleEnvironment(), getById.scopeOffset())) {
        set(result, weakJSConstant(value));
        return true;
    }
    set(result, addToGraph(GetClosureVar, OpInfo(getById.scopeOffset().offset()), OpInfo(prediction), weakJSConstant(getById.moduleEnvironment())));
    return true;
}

void ByteCodeParser::emitProxyObjectLoadCall(VirtualRegister destination, SpeculatedType prediction, Node* base, Node* propertyNameNode, Node* functionNode, GetByStatus getByStatus, BytecodeIndex osrExitIndex)
{
    addToGraph(Check, Edge(base, ProxyObjectUse));

    addToGraph(FilterGetByStatus, OpInfo(m_graph.m_plan.recordedStatuses().addGetByStatus(currentCodeOrigin(), getByStatus)), base);

    // Make a call. We don't try to get fancy with using the smallest operand number because
    // the stack layout phase should compress the stack anyway.

    unsigned numberOfParameters = 0;
    numberOfParameters++; // |this|
    numberOfParameters++; // |propertyName|
    numberOfParameters++; // |receiver|
    numberOfParameters++; // True return PC.

    // Start with a register offset that corresponds to the last in-use register.
    int registerOffset = virtualRegisterForLocal(m_inlineStackTop->m_profiledBlock->numCalleeLocals() - 1).offset();
    registerOffset -= numberOfParameters;
    registerOffset -= CallFrame::headerSizeInRegisters;

    // Get the alignment right.
    registerOffset = -WTF::roundUpToMultipleOf(stackAlignmentRegisters(), -registerOffset);

    ensureLocals(m_inlineStackTop->remapOperand(VirtualRegister(registerOffset)).toLocal());

    // Issue SetLocals. This has two effects:
    // 1) That's how handleCall() sees the arguments.
    // 2) If we inline then this ensures that the arguments are flushed so that if you use
    //    the dreaded arguments object on the getter, the right things happen. Well, sort of -
    //    since we only really care about 'this' in this case. But we're not going to take that
    //    shortcut.
    set(virtualRegisterForArgumentIncludingThis(0, registerOffset), base, ImmediateNakedSet);
    set(virtualRegisterForArgumentIncludingThis(1, registerOffset), propertyNameNode, ImmediateNakedSet);
    set(virtualRegisterForArgumentIncludingThis(2, registerOffset), base, ImmediateNakedSet); // FIXME: We can extend this to handle arbitrary receiver.

    // We've set some locals, but they are not user-visible. It's still OK to exit from here.
    emitExitOK();

    handleCall(destination, Call, InlineCallFrame::ProxyObjectLoadCall, osrExitIndex, functionNode, numberOfParameters - 1, registerOffset, *getByStatus.variants()[0].callLinkStatus(), prediction, nullptr);
}

void ByteCodeParser::emitProxyObjectStoreCall(Node* base, Node* propertyNameNode, Node* value, Node* functionNode, ECMAMode ecmaMode, PutByStatus putByStatus, BytecodeIndex osrExitIndex)
{
    addToGraph(Check, Edge(base, ProxyObjectUse));

    addToGraph(FilterPutByStatus, OpInfo(m_graph.m_plan.recordedStatuses().addPutByStatus(currentCodeOrigin(), putByStatus)), base);

    // Make a call. We don't try to get fancy with using the smallest operand number because
    // the stack layout phase should compress the stack anyway.

    unsigned numberOfParameters = 0;
    numberOfParameters++; // |this|
    numberOfParameters++; // |propertyName|
    numberOfParameters++; // |receiver|
    numberOfParameters++; // |value|
    numberOfParameters++; // True return PC.

    // Start with a register offset that corresponds to the last in-use register.
    int registerOffset = virtualRegisterForLocal(m_inlineStackTop->m_profiledBlock->numCalleeLocals() - 1).offset();
    registerOffset -= numberOfParameters;
    registerOffset -= CallFrame::headerSizeInRegisters;

    // Get the alignment right.
    registerOffset = -WTF::roundUpToMultipleOf(stackAlignmentRegisters(), -registerOffset);

    ensureLocals(m_inlineStackTop->remapOperand(VirtualRegister(registerOffset)).toLocal());

    // Issue SetLocals. This has two effects:
    // 1) That's how handleCall() sees the arguments.
    // 2) If we inline then this ensures that the arguments are flushed so that if you use
    //    the dreaded arguments object on the getter, the right things happen. Well, sort of -
    //    since we only really care about 'this' in this case. But we're not going to take that
    //    shortcut.
    set(virtualRegisterForArgumentIncludingThis(0, registerOffset), base, ImmediateNakedSet);
    set(virtualRegisterForArgumentIncludingThis(1, registerOffset), propertyNameNode, ImmediateNakedSet);
    set(virtualRegisterForArgumentIncludingThis(2, registerOffset), base, ImmediateNakedSet); // FIXME: We can extend this to handle arbitrary receiver.
    set(virtualRegisterForArgumentIncludingThis(3, registerOffset), value, ImmediateNakedSet);

    // We've set some locals, but they are not user-visible. It's still OK to exit from here.
    emitExitOK();

    handleCall(VirtualRegister(), Call, InlineCallFrame::ProxyObjectStoreCall, osrExitIndex, functionNode, numberOfParameters - 1, registerOffset, *putByStatus.variants()[0].callLinkStatus(), SpecOther, nullptr, ecmaMode);
}

void ByteCodeParser::emitProxyObjectInCall(VirtualRegister destination, SpeculatedType prediction, Node* base, Node* propertyNameNode, Node* functionNode, InByStatus inByStatus, BytecodeIndex osrExitIndex)
{
    addToGraph(Check, Edge(base, ProxyObjectUse));

    addToGraph(FilterInByStatus, OpInfo(m_graph.m_plan.recordedStatuses().addInByStatus(currentCodeOrigin(), inByStatus)), base);

    // Make a call. We don't try to get fancy with using the smallest operand number because
    // the stack layout phase should compress the stack anyway.

    unsigned numberOfParameters = 0;
    numberOfParameters++; // |this|
    numberOfParameters++; // |propertyName|
    numberOfParameters++; // True return PC.

    // Start with a register offset that corresponds to the last in-use register.
    int registerOffset = virtualRegisterForLocal(m_inlineStackTop->m_profiledBlock->numCalleeLocals() - 1).offset();
    registerOffset -= numberOfParameters;
    registerOffset -= CallFrame::headerSizeInRegisters;

    // Get the alignment right.
    registerOffset = -WTF::roundUpToMultipleOf(stackAlignmentRegisters(), -registerOffset);

    ensureLocals(m_inlineStackTop->remapOperand(VirtualRegister(registerOffset)).toLocal());

    // Issue SetLocals. This has two effects:
    // 1) That's how handleCall() sees the arguments.
    // 2) If we inline then this ensures that the arguments are flushed so that if you use
    //    the dreaded arguments object on the getter, the right things happen. Well, sort of -
    //    since we only really care about 'this' in this case. But we're not going to take that
    //    shortcut.
    set(virtualRegisterForArgumentIncludingThis(0, registerOffset), base, ImmediateNakedSet);
    set(virtualRegisterForArgumentIncludingThis(1, registerOffset), propertyNameNode, ImmediateNakedSet);

    // We've set some locals, but they are not user-visible. It's still OK to exit from here.
    emitExitOK();

    handleCall(destination, Call, InlineCallFrame::ProxyObjectInCall, osrExitIndex, functionNode, numberOfParameters - 1, registerOffset, *inByStatus.variants()[0].callLinkStatus(), prediction, nullptr);
}

bool ByteCodeParser::handleProxyObjectLoad(VirtualRegister destination, SpeculatedType prediction, Node* base, GetByStatus getByStatus, BytecodeIndex osrExitIndex)
{
    if (m_inlineStackTop->m_exitProfile.hasExitSite(m_currentIndex, BadType))
        return false;
    JSGlobalObject* globalObject = m_inlineStackTop->m_codeBlock->globalObject();
    auto* function = globalObject->performProxyObjectGetFunctionConcurrently();
    if (!function) [[unlikely]]
        return false;

    Node* functionNode = weakJSConstant(function);
    Node* propertyNameNode = weakJSConstant(getByStatus.variants()[0].identifier().cell());
    emitProxyObjectLoadCall(destination, prediction, base, propertyNameNode, functionNode, getByStatus, osrExitIndex);
    return true;
}

bool ByteCodeParser::handleIndexedProxyObjectLoad(VirtualRegister destination, SpeculatedType prediction, Node* base, Node* propertyNameNode, GetByStatus getByStatus, BytecodeIndex osrExitIndex)
{
    if (m_inlineStackTop->m_exitProfile.hasExitSite(m_currentIndex, BadType))
        return false;
    JSGlobalObject* globalObject = m_inlineStackTop->m_codeBlock->globalObject();
    auto* function = globalObject->performProxyObjectGetByValFunctionConcurrently();
    if (!function) [[unlikely]]
        return false;

    Node* functionNode = weakJSConstant(function);
    emitProxyObjectLoadCall(destination, prediction, base, propertyNameNode, functionNode, getByStatus, osrExitIndex);
    return true;
}

bool ByteCodeParser::handleProxyObjectStore(Node* base, Node* value, ECMAMode ecmaMode, PutByStatus putByStatus, BytecodeIndex osrExitIndex)
{
    if (m_inlineStackTop->m_exitProfile.hasExitSite(m_currentIndex, BadType))
        return false;
    JSGlobalObject* globalObject = m_inlineStackTop->m_codeBlock->globalObject();
    auto* function = ecmaMode.isStrict() ? globalObject->performProxyObjectSetStrictFunctionConcurrently() : globalObject->performProxyObjectSetSloppyFunctionConcurrently();
    if (!function) [[unlikely]]
        return false;

    Node* functionNode = weakJSConstant(function);
    Node* propertyNameNode = weakJSConstant(putByStatus.variants()[0].identifier().cell());
    emitProxyObjectStoreCall(base, propertyNameNode, value, functionNode, ecmaMode, putByStatus, osrExitIndex);
    return true;
}

bool ByteCodeParser::handleIndexedProxyObjectStore(Node* base, Node* propertyNameNode, Node* value, ECMAMode ecmaMode, PutByStatus putByStatus, BytecodeIndex osrExitIndex)
{
    if (m_inlineStackTop->m_exitProfile.hasExitSite(m_currentIndex, BadType))
        return false;
    JSGlobalObject* globalObject = m_inlineStackTop->m_codeBlock->globalObject();
    auto* function = ecmaMode.isStrict() ? globalObject->performProxyObjectSetByValStrictFunctionConcurrently() : globalObject->performProxyObjectSetByValSloppyFunctionConcurrently();
    if (!function) [[unlikely]]
        return false;

    Node* functionNode = weakJSConstant(function);
    emitProxyObjectStoreCall(base, propertyNameNode, value, functionNode, ecmaMode, putByStatus, osrExitIndex);
    return true;
}

bool ByteCodeParser::handleProxyObjectIn(VirtualRegister destination, Node* base, InByStatus inByStatus, BytecodeIndex osrExitIndex)
{
    if (m_inlineStackTop->m_exitProfile.hasExitSite(m_currentIndex, BadType))
        return false;
    JSGlobalObject* globalObject = m_inlineStackTop->m_codeBlock->globalObject();
    auto* function = globalObject->performProxyObjectHasFunctionConcurrently();
    if (!function) [[unlikely]]
        return false;

    Node* functionNode = weakJSConstant(function);
    Node* propertyNameNode = weakJSConstant(inByStatus.variants()[0].identifier().cell());
    emitProxyObjectInCall(destination, SpecBoolean, base, propertyNameNode, functionNode, inByStatus, osrExitIndex);
    return true;
}

bool ByteCodeParser::handleIndexedProxyObjectIn(VirtualRegister destination, Node* base, Node* propertyNameNode, InByStatus inByStatus, BytecodeIndex osrExitIndex)
{
    if (m_inlineStackTop->m_exitProfile.hasExitSite(m_currentIndex, BadType))
        return false;
    JSGlobalObject* globalObject = m_inlineStackTop->m_codeBlock->globalObject();
    auto* function = globalObject->performProxyObjectHasByValFunctionConcurrently();
    if (!function) [[unlikely]]
        return false;

    Node* functionNode = weakJSConstant(function);
    emitProxyObjectInCall(destination, SpecBoolean, base, propertyNameNode, functionNode, inByStatus, osrExitIndex);
    return true;
}

// Whether the nodes substituted for a call to this constant function are correct when it comes from a realm other than
// the calling code's. These nodes carry the function's realm, as a structure or a frozen global object, and use it
// instead of the calling code's realm.
static bool constantFunctionSupportsCalleeFromAnyRealm(const ClassInfo* classInfo)
{
    return classInfo == ObjectConstructor::info()
        || classInfo == RegExpConstructor::info()
        || classInfo == MapConstructor::info()
        || classInfo == SetConstructor::info()
        || classInfo == WeakMapConstructor::info()
        || classInfo == WeakSetConstructor::info()
        || classInfo == ProxyConstructor::info()
        || classInfo == JSArrayBufferConstructor::info()
        || classInfo == JSSharedArrayBufferConstructor::info();
}

template<typename ChecksFunctor>
bool ByteCodeParser::handleTypedArrayConstructor(
    Operand result, JSObject* function, int registerOffset,
    int argumentCountIncludingThis, TypedArrayType type, NOESCAPE const ChecksFunctor& insertChecks, CodeSpecializationKind kind)
{
    if (!isTypedView(type))
        return false;
    
    if (function->classInfo() != constructorClassInfoForType(type))
        return false;
    
    if (kind == CodeSpecializationKind::CodeForCall)
        return false;
    
    // We only have an intrinsic for the case where you say:
    //
    // new FooArray(blah);
    //
    // Of course, 'blah' could be any of the following:
    //
    // - Integer, indicating that you want to allocate an array of that length.
    //   This is the thing we're hoping for, and what we can actually do meaningful
    //   optimizations for.
    //
    // - Array buffer, indicating that you want to create a view onto that _entire_
    //   buffer.
    //
    // - Non-buffer object, indicating that you want to create a copy of that
    //   object by pretending that it quacks like an array.
    //
    // - Anything else, indicating that you want to have an exception thrown at
    //   you.
    //
    // The intrinsic, NewTypedArray, will behave as if it could do any of these
    // things up until we do Fixup. Thereafter, if child1 (i.e. 'blah') is
    // predicted Int32, then we lock it in as a normal typed array allocation.
    // Otherwise, NewTypedArray turns into a totally opaque function call that
    // may clobber the world - by virtue of it accessing properties on what could
    // be an object.
    //
    // Note that although the generic form of NewTypedArray sounds sort of awful,
    // it is actually quite likely to be more efficient than a fully generic
    // Construct. So, we might want to think about making NewTypedArray variadic,
    // or else making Construct not super slow.
    
    if (argumentCountIncludingThis != 2)
        return false;

    // Check both structures are already initialized.
    {
        constexpr bool isResizableOrGrowableShared = false;
        if (!function->realm()->typedArrayStructureConcurrently(type, isResizableOrGrowableShared))
            return false;
    }
    {
        constexpr bool isResizableOrGrowableShared = true;
        if (!function->realm()->typedArrayStructureConcurrently(type, isResizableOrGrowableShared))
            return false;
    }

    insertChecks();
    set(result,
        addToGraph(NewTypedArray, OpInfo(type), get(virtualRegisterForArgumentIncludingThis(1, registerOffset))));
    return true;
}

template<typename ChecksFunctor>
bool ByteCodeParser::handleConstantFunction(
    Node* callTargetNode, Operand result, JSObject* function, int registerOffset,
    int argumentCountIncludingThis, CodeSpecializationKind kind, SpeculatedType prediction, Node* newTarget, NOESCAPE const ChecksFunctor& insertChecks)
{
    VERBOSE_LOG("    Handling constant function ", JSValue(function), "\n");
    UNUSED_PARAM(newTarget);
    
    // The code below assumes that the result operand is valid. It isn't when the result is unused, as for
    // op_call_ignore_result or a setter call, but such calls to these constructors are rare.
    if (!result.isValid())
        return false;

    if (function->realmMayBeNull() != m_inlineStackTop->m_codeBlock->globalObject() && !constantFunctionSupportsCalleeFromAnyRealm(function->classInfo()))
        return false;

    if (function->classInfo() == ArrayConstructor::info()) {
        if (kind == CodeSpecializationKind::CodeForConstruct) {
            Node* newTargetNode = get(virtualRegisterForArgumentIncludingThis(0, registerOffset));
            // We cannot handle the case where new.target != callee (i.e. a construct from a super call) because we
            // don't know what the prototype of the constructed object will be.
            // FIXME: If we have inlined super calls up to the call site, however, we should be able to figure out the structure. https://bugs.webkit.org/show_bug.cgi?id=152700
            if (newTargetNode != callTargetNode)
                return false;
        }

        insertChecks();
        if (argumentCountIncludingThis == 2) {
            set(result, addToGraph(NewArrayWithSize, OpInfo(ArrayWithUndecided), get(virtualRegisterForArgumentIncludingThis(1, registerOffset))));
            return true;
        }

        for (int i = 1; i < argumentCountIncludingThis; ++i)
            addVarArgChild(get(virtualRegisterForArgumentIncludingThis(i, registerOffset)));
        set(result, addToGraph(Node::VarArg, NewArray, OpInfo(ArrayWithUndecided), OpInfo(argumentCountIncludingThis - 1)));
        return true;
    }

    if (function->classInfo() == NumberConstructor::info()) {
        if (kind == CodeSpecializationKind::CodeForConstruct)
            return false;

        insertChecks();
        if (argumentCountIncludingThis <= 1)
            set(result, jsConstant(jsNumber(0)));
        else
            set(result, addToGraph(CallNumberConstructor, OpInfo(0), OpInfo(prediction), get(virtualRegisterForArgumentIncludingThis(1, registerOffset))));

        return true;
    }

    if (function->classInfo() == BooleanConstructor::info()) {
        if (kind == CodeSpecializationKind::CodeForConstruct)
            return false;

        insertChecks();

        Node* resultNode;
        if (argumentCountIncludingThis <= 1)
            resultNode = jsConstant(jsBoolean(false));
        else
            resultNode = addToGraph(ToBoolean, get(virtualRegisterForArgumentIncludingThis(1, registerOffset)));

        set(result, resultNode);
        return true;
    }
    
    if (function->classInfo() == StringConstructor::info()) {
        if (kind == CodeSpecializationKind::CodeForConstruct) {
            Node* newTargetNode = get(virtualRegisterForArgumentIncludingThis(0, registerOffset));
            // We cannot handle the case where new.target != callee (i.e. a construct from a super call) because we
            // don't know what the prototype of the constructed object will be.
            // FIXME: If we have inlined super calls up to the call site, however, we should be able to figure out the structure. https://bugs.webkit.org/show_bug.cgi?id=152700
            if (newTargetNode != callTargetNode)
                return false;
        }

        insertChecks();
        
        Node* argumentNode;
        if (argumentCountIncludingThis <= 1)
            argumentNode = jsConstant(m_vm->smallStrings.emptyString());
        else
            argumentNode = get(virtualRegisterForArgumentIncludingThis(1, registerOffset));
        
        Node* resultNode;
        if (kind == CodeSpecializationKind::CodeForConstruct)
            resultNode = addToGraph(NewStringObject, OpInfo(m_graph.registerStructure(function->realm()->stringObjectStructure())), addToGraph(ToString, argumentNode));
        else
            resultNode = addToGraph(CallStringConstructor, argumentNode);
        
        set(result, resultNode);
        return true;
    }

    if (function->classInfo() == RegExpConstructor::info() && kind == CodeSpecializationKind::CodeForConstruct) {
        Node* newTargetNode = get(virtualRegisterForArgumentIncludingThis(0, registerOffset));
        // We cannot handle the case where new.target != callee (i.e. a construct from a super call) because we
        // don't know what the prototype of the constructed object will be.
        // FIXME: If we have inlined super calls up to the call site, however, we should be able to figure out the structure. https://bugs.webkit.org/show_bug.cgi?id=152700
        if (newTargetNode != callTargetNode)
            return false;

        auto* structure = function->realm()->regExpStructure();
        if (structure) {
            if (argumentCountIncludingThis >= 3) {
                insertChecks();
                auto* content = get(virtualRegisterForArgumentIncludingThis(1, registerOffset));
                auto* flags = get(virtualRegisterForArgumentIncludingThis(2, registerOffset));
                Node* resultNode = addToGraph(NewRegExpUntyped, OpInfo(m_graph.registerStructure(structure)), content, flags);
                set(result, resultNode);
                return true;
            }
        }
    }

    auto hasNoOpIterable = [&] {
        if (argumentCountIncludingThis <= 1)
            return true;
        Node* iterable = get(virtualRegisterForArgumentIncludingThis(1, registerOffset));
        return iterable->hasConstant() && iterable->asJSValue().isUndefinedOrNull();
    };

    if (function->classInfo() == MapConstructor::info() && kind == CodeSpecializationKind::CodeForConstruct) {
        Node* newTargetNode = get(virtualRegisterForArgumentIncludingThis(0, registerOffset));
        // We cannot handle the case where new.target != callee (i.e. a construct from a super call) because we
        // don't know what the prototype of the constructed object will be.
        // FIXME: If we have inlined super calls up to the call site, however, we should be able to figure out the structure. https://bugs.webkit.org/show_bug.cgi?id=152700
        if (newTargetNode != callTargetNode)
            return false;

        auto* structure = function->realm()->mapStructureConcurrently();
        if (structure && hasNoOpIterable()) {
            insertChecks();
            Node* resultNode = addToGraph(NewMap, OpInfo(m_graph.registerStructure(structure)));
            set(result, resultNode);
            return true;
        }
    }

    if (function->classInfo() == SetConstructor::info() && kind == CodeSpecializationKind::CodeForConstruct) {
        Node* newTargetNode = get(virtualRegisterForArgumentIncludingThis(0, registerOffset));
        // We cannot handle the case where new.target != callee (i.e. a construct from a super call) because we
        // don't know what the prototype of the constructed object will be.
        // FIXME: If we have inlined super calls up to the call site, however, we should be able to figure out the structure. https://bugs.webkit.org/show_bug.cgi?id=152700
        if (newTargetNode != callTargetNode)
            return false;

        auto* structure = function->realm()->setStructureConcurrently();
        if (structure && hasNoOpIterable()) {
            insertChecks();
            Node* resultNode = addToGraph(NewSet, OpInfo(m_graph.registerStructure(structure)));
            set(result, resultNode);
            return true;
        }
    }

    if (function->classInfo() == WeakMapConstructor::info() && kind == CodeSpecializationKind::CodeForConstruct) {
        Node* newTargetNode = get(virtualRegisterForArgumentIncludingThis(0, registerOffset));
        // We cannot handle the case where new.target != callee (i.e. a construct from a super call) because we
        // don't know what the prototype of the constructed object will be.
        // FIXME: If we have inlined super calls up to the call site, however, we should be able to figure out the structure. https://bugs.webkit.org/show_bug.cgi?id=152700
        if (newTargetNode != callTargetNode)
            return false;

        auto* structure = function->realm()->weakMapStructureConcurrently();
        if (structure && hasNoOpIterable()) {
            insertChecks();
            Node* resultNode = addToGraph(NewWeakMap, OpInfo(m_graph.registerStructure(structure)));
            set(result, resultNode);
            return true;
        }
    }

    if (function->classInfo() == WeakSetConstructor::info() && kind == CodeSpecializationKind::CodeForConstruct) {
        Node* newTargetNode = get(virtualRegisterForArgumentIncludingThis(0, registerOffset));
        // We cannot handle the case where new.target != callee (i.e. a construct from a super call) because we
        // don't know what the prototype of the constructed object will be.
        // FIXME: If we have inlined super calls up to the call site, however, we should be able to figure out the structure. https://bugs.webkit.org/show_bug.cgi?id=152700
        if (newTargetNode != callTargetNode)
            return false;

        auto* structure = function->realm()->weakSetStructureConcurrently();
        if (structure && hasNoOpIterable()) {
            insertChecks();
            Node* resultNode = addToGraph(NewWeakSet, OpInfo(m_graph.registerStructure(structure)));
            set(result, resultNode);
            return true;
        }
    }

    if (function->classInfo() == ProxyConstructor::info() && kind == CodeSpecializationKind::CodeForConstruct) {
        auto* structure = function->realm()->proxyObjectStructureConcurrently();
        if (structure && argumentCountIncludingThis >= 3 && !m_inlineStackTop->m_exitProfile.hasExitSite(m_currentIndex, BadType)) {
            insertChecks();
            Node* target = get(virtualRegisterForArgumentIncludingThis(1, registerOffset));
            Node* handler = get(virtualRegisterForArgumentIncludingThis(2, registerOffset));
            set(result, addToGraph(NewProxyObject, OpInfo(m_graph.registerStructure(structure)), target, handler));
            return true;
        }
    }

    if ((function->classInfo() == JSArrayBufferConstructor::info() || function->classInfo() == JSSharedArrayBufferConstructor::info()) && kind == CodeSpecializationKind::CodeForConstruct) {
        Node* newTargetNode = get(virtualRegisterForArgumentIncludingThis(0, registerOffset));
        // We cannot handle the case where new.target != callee (i.e. a construct from a super call) because we
        // don't know what the prototype of the constructed object will be.
        // FIXME: If we have inlined super calls up to the call site, however, we should be able to figure out the structure. https://bugs.webkit.org/show_bug.cgi?id=152700
        if (newTargetNode != callTargetNode)
            return false;

        auto* structure = function->realm()->arrayBufferStructureConcurrently(function->classInfo() == JSArrayBufferConstructor::info() ? ArrayBufferSharingMode::Default : ArrayBufferSharingMode::Shared);
        if (argumentCountIncludingThis == 2 && structure) {
            insertChecks();
            Node* resultNode = addToGraph(NewTypedArrayBuffer, OpInfo(m_graph.registerStructure(structure)), get(virtualRegisterForArgumentIncludingThis(1, registerOffset)));
            set(result, resultNode);
            return true;
        }
    }

    if (function->classInfo() == SymbolConstructor::info() && kind == CodeSpecializationKind::CodeForCall) {
        Node* newTargetNode = get(virtualRegisterForArgumentIncludingThis(0, registerOffset));
        // We cannot handle the case where new.target != callee (i.e. a construct from a super call) because we
        // don't know what the prototype of the constructed object will be.
        // FIXME: If we have inlined super calls up to the call site, however, we should be able to figure out the structure. https://bugs.webkit.org/show_bug.cgi?id=152700
        if (newTargetNode != callTargetNode)
            return false;

        insertChecks();

        Node* resultNode;

        if (argumentCountIncludingThis <= 1)
            resultNode = addToGraph(NewSymbol);
        else
            resultNode = addToGraph(NewSymbol, get(virtualRegisterForArgumentIncludingThis(1, registerOffset)));

        set(result, resultNode);
        return true;
    }

    if (function->classInfo() == ObjectConstructor::info()) {
        if (kind == CodeSpecializationKind::CodeForConstruct) {
            Node* newTargetNode = get(virtualRegisterForArgumentIncludingThis(0, registerOffset));
            // We cannot handle the case where new.target != callee (i.e. a construct from a super call) because we
            // don't know what the prototype of the constructed object will be.
            // FIXME: If we have inlined super calls up to the call site, however, we should be able to figure out the structure. https://bugs.webkit.org/show_bug.cgi?id=152700
            if (newTargetNode != callTargetNode)
                return false;
        }

        insertChecks();

        Node* resultNode;
        if (argumentCountIncludingThis <= 1)
            resultNode = addToGraph(NewObject, OpInfo(m_graph.registerStructure(function->realm()->objectStructureForObjectConstructor())));
        else
            resultNode = addToGraph(CallObjectConstructor, OpInfo(m_graph.freeze(function->realm())), OpInfo(prediction), get(virtualRegisterForArgumentIncludingThis(1, registerOffset)));
        set(result, resultNode);
        return true;
    }

    if (kind == CodeSpecializationKind::CodeForConstruct) {
        Node* newTargetNode = get(virtualRegisterForArgumentIncludingThis(0, registerOffset));
        // We cannot handle the case where new.target != callee (i.e. a construct from a super call) because we
        // don't know what the prototype of the constructed object will be.
        // FIXME: If we have inlined super calls up to the call site, however, we should be able to figure out the structure. https://bugs.webkit.org/show_bug.cgi?id=152700
        if (newTargetNode != callTargetNode)
            return false;
    }

    for (unsigned typeIndex = 0; typeIndex < NumberOfTypedArrayTypes; ++typeIndex) {
        bool handled = handleTypedArrayConstructor(
            result, function, registerOffset, argumentCountIncludingThis,
            indexToTypedArrayType(typeIndex), insertChecks, kind);
        if (handled)
            return true;
    }
    
    return false;
}

Node* ByteCodeParser::handleGetByOffset(
    SpeculatedType prediction, Node* base, unsigned identifierNumber, PropertyOffset offset, NodeType op)
{
    Node* propertyStorage;
    if (isInlineOffset(offset))
        propertyStorage = base;
    else
        propertyStorage = addToGraph(GetButterfly, base);
    
    StorageAccessData* data = m_graph.m_storageAccessData.add();
    data->offset = offset;
    data->identifierNumber = identifierNumber;
    
    Node* getByOffset = addToGraph(op, OpInfo(data), OpInfo(prediction), Edge(propertyStorage, KnownStorageUse), Edge(base));

    return getByOffset;
}

Node* ByteCodeParser::handlePutByOffset(
    Node* base, unsigned identifier, PropertyOffset offset,
    Node* value)
{
    Node* propertyStorage;
    if (isInlineOffset(offset))
        propertyStorage = base;
    else
        propertyStorage = addToGraph(GetButterfly, base);
    
    StorageAccessData* data = m_graph.m_storageAccessData.add();
    data->offset = offset;
    data->identifierNumber = identifier;
    
    Node* result = addToGraph(PutByOffset, OpInfo(data), Edge(propertyStorage, KnownStorageUse), Edge(base), Edge(value));
    
    return result;
}

bool ByteCodeParser::check(const ObjectPropertyCondition& condition)
{
    if (!condition)
        return false;
    
    if (m_graph.watchCondition(condition))
        return true;

    if (condition.kind() == PropertyCondition::Equivalence)
        return false;
    
    Structure* structure = condition.object()->structure();
    if (!condition.structureEnsuresValidity(Concurrency::ConcurrentThread, structure))
        return false;
    
    addToGraph(
        CheckStructure,
        OpInfo(m_graph.addStructureSet(structure)),
        weakJSConstant(condition.object()));
    return true;
}

NODELETE bool ByteCodeParser::needsDynamicLookup(ResolveType type, OpcodeID opcode)
{
    ASSERT(opcode == op_resolve_scope || opcode == op_get_from_scope || opcode == op_put_to_scope);

    JSGlobalObject* globalObject = m_inlineStackTop->m_codeBlock->globalObject();
    if (needsVarInjectionChecks(type) && globalObject->varInjectionWatchpointSet().hasBeenInvalidated())
        return true;

    switch (type) {
    case GlobalVar:
    case GlobalVarWithVarInjectionChecks: {
        if (opcode == op_put_to_scope && globalObject->varReadOnlyWatchpointSet().hasBeenInvalidated())
            return true;

        return false;
    }

    case GlobalProperty:    
    case GlobalLexicalVar:
    case ClosureVar:
    case ResolvedClosureVar:
    case ModuleVar:
    case LazyClosureVar:
    case ResolvedLazyClosureVar:
        return false;

    case UnresolvedProperty:
    case UnresolvedPropertyWithVarInjectionChecks: {
        // The heuristic for UnresolvedProperty scope accesses is we will ForceOSRExit if we
        // haven't exited from from this access before to let the baseline JIT try to better
        // cache the access. If we've already exited from this operation, it's unlikely that
        // the baseline will come up with a better ResolveType and instead we will compile
        // this as a dynamic scope access.

        // We only track our heuristic through resolve_scope since resolve_scope will
        // dominate unresolved gets/puts on that scope.
        if (opcode != op_resolve_scope)
            return true;

        if (m_inlineStackTop->m_exitProfile.hasExitSite(m_currentIndex, InadequateCoverage)) {
            // We've already exited so give up on getting better ResolveType information.
            return true;
        }

        // We have not exited yet, so let's have the baseline get better ResolveType information for us.
        // This type of code is often seen when we tier up in a loop but haven't executed the part
        // of a function that comes after the loop.
        return false;
    }

    case Dynamic:
        return true;

    case GlobalPropertyWithVarInjectionChecks:
    case GlobalLexicalVarWithVarInjectionChecks:
    case ClosureVarWithVarInjectionChecks:
        return false;
    }

    ASSERT_NOT_REACHED();
    return false;
}

GetByOffsetMethod ByteCodeParser::planLoad(const ObjectPropertyCondition& condition)
{
    VERBOSE_LOG("Planning a load: ", condition, "\n");
    
    // We might promote this to Equivalence, and a later DFG pass might also do such promotion
    // even if we fail, but for simplicity this cannot be asked to load an equivalence condition.
    // None of the clients of this method will request a load of an Equivalence condition anyway,
    // and supporting it would complicate the heuristics below.
    RELEASE_ASSERT(condition.kind() == PropertyCondition::Presence);
    
    // Here's the ranking of how to handle this, from most preferred to least preferred:
    //
    // 1) Watchpoint on an equivalence condition and return a constant node for the loaded value.
    //    No other code is emitted, and the structure of the base object is never registered.
    //    Hence this results in zero code and we won't jettison this compilation if the object
    //    transitions, even if the structure is watchable right now.
    //
    // 2) Need to emit a load, and the current structure of the base may be watched by the
    //    DFG anyway (i.e. dfgMayWatch). Watch the structure and emit the load. Don't watch the
    //    condition, since the act of turning the base into a constant in IR will cause the DFG to
    //    watch the structure anyway and doing so would subsume watching the condition.
    //
    // 3) Need to emit a load, and the current structure of the base is watchable but not by the
    //    DFG (i.e. transitionWatchpointSetIsStillValid() and !dfgMayWatchIfPossible()). Watch
    //    the condition, and emit a load.
    //
    // 4) Need to emit a load, and the current structure of the base is not watchable. Emit a
    //    structure check, and emit a load.
    //
    // 5) The condition does not hold. Give up and return null.
    
    // First, try to promote Presence to Equivalence. We do this before doing anything else
    // because it's the most profitable. Also, there are cases where the presence is watchable but
    // we don't want to watch it unless it became an equivalence (see the relationship between
    // (1), (2), and (3) above).
    ObjectPropertyCondition equivalenceCondition = condition.attemptToMakeEquivalenceWithoutBarrier();
    if (m_graph.watchCondition(equivalenceCondition))
        return GetByOffsetMethod::constant(m_graph.freeze(equivalenceCondition.requiredValue()));
    
    // At this point, we'll have to materialize the condition's base as a constant in DFG IR. Once
    // we do this, the frozen value will have its own idea of what the structure is. Use that from
    // now on just because it's less confusing.
    FrozenValue* base = m_graph.freeze(condition.object());
    Structure* structure = base->structure();
    
    // Check if the structure that we've registered makes the condition hold. If not, just give
    // up. This is case (5) above.
    if (!condition.structureEnsuresValidity(Concurrency::ConcurrentThread, structure))
        return GetByOffsetMethod();
    
    // If the structure may be watched by the DFG, then watch it and use this fact to emit the load.
    // This is case (2) above.
    if (m_graph.tryWatch(structure))
        return m_graph.promoteToConstant(GetByOffsetMethod::loadFromPrototype(base, condition.offset()));
    
    // If we can watch the condition right now, then we can emit the load after watching it. This
    // is case (3) above.
    if (m_graph.watchCondition(condition))
        return m_graph.promoteToConstant(GetByOffsetMethod::loadFromPrototype(base, condition.offset()));
    
    // We can't watch anything but we know that the current structure satisfies the condition. So,
    // check for that structure and then emit the load.
    addToGraph(
        CheckStructure, 
        OpInfo(m_graph.addStructureSet(structure)),
        addToGraph(JSConstant, OpInfo(base)));
    return m_graph.promoteToConstant(GetByOffsetMethod::loadFromPrototype(base, condition.offset()));
}

Node* ByteCodeParser::load(
    SpeculatedType prediction, unsigned identifierNumber, const GetByOffsetMethod& method,
    NodeType op)
{
    switch (method.kind()) {
    case GetByOffsetMethod::Invalid:
        return nullptr;
    case GetByOffsetMethod::Constant:
        return addToGraph(JSConstant, OpInfo(method.constant()));
    case GetByOffsetMethod::LoadFromPrototype: {
        Node* baseNode = addToGraph(JSConstant, OpInfo(method.prototype()));
        return handleGetByOffset(
            prediction, baseNode, identifierNumber, method.offset(), op);
    }
    case GetByOffsetMethod::Load:
        // Will never see this from planLoad().
        RELEASE_ASSERT_NOT_REACHED();
        return nullptr;
    }
    
    RELEASE_ASSERT_NOT_REACHED();
    return nullptr;
}

Node* ByteCodeParser::load(
    SpeculatedType prediction, const ObjectPropertyCondition& condition, NodeType op)
{
    GetByOffsetMethod method = planLoad(condition);
    return load(prediction, m_graph.identifiers().ensure(condition.uid()), method, op);
}

bool ByteCodeParser::check(const ObjectPropertyConditionSet& conditionSet)
{
    for (const ObjectPropertyCondition& condition : conditionSet) {
        if (!check(condition))
            return false;
    }
    return true;
}

GetByOffsetMethod ByteCodeParser::planLoad(const ObjectPropertyConditionSet& conditionSet)
{
    VERBOSE_LOG("conditionSet = ", conditionSet, "\n");

    GetByOffsetMethod result;
    for (const ObjectPropertyCondition& condition : conditionSet) {
        switch (condition.kind()) {
        case PropertyCondition::Presence:
            RELEASE_ASSERT(!result); // Should only see exactly one of these.
            result = planLoad(condition);
            if (!result)
                return GetByOffsetMethod();
            break;
        default:
            if (!check(condition))
                return GetByOffsetMethod();
            break;
        }
    }
    if (!result) {
        // We have a unset property.
        ASSERT(!conditionSet.numberOfConditionsWithKind(PropertyCondition::Presence));
        return GetByOffsetMethod::constant(m_constantUndefined);
    }
    return result;
}

Node* ByteCodeParser::load(
    SpeculatedType prediction, const ObjectPropertyConditionSet& conditionSet, NodeType op)
{
    GetByOffsetMethod method = planLoad(conditionSet);
    return load(
        prediction,
        m_graph.identifiers().ensure(conditionSet.slotBaseCondition().uid()),
        method, op);
}

ObjectPropertyCondition ByteCodeParser::presenceConditionIfConsistent(JSObject* knownBase, UniquedStringImpl* uid, PropertyOffset offset, const StructureSet& set)
{
    Structure* structure = knownBase->structure();
    unsigned attributes;
    PropertyOffset baseOffset = structure->getConcurrently(uid, attributes);
    if (offset != baseOffset)
        return ObjectPropertyCondition();

    // We need to check set contains knownBase's structure because knownBase's GetOwnPropertySlot could normally prevent access
    // to this property, for example via a cross-origin restriction check. So unless we've executed this access before we can't assume
    // just because knownBase has a property uid at offset we're allowed to access.
    if (!set.contains(structure))
        return ObjectPropertyCondition();

    return ObjectPropertyCondition::presenceWithoutBarrier(knownBase, uid, offset, attributes);
}

void ByteCodeParser::checkReplacement(
    Node* base, UniquedStringImpl* uid, PropertyOffset offset, const StructureSet& set)
{
    if (JSObject* knownBase = base->dynamicCastConstant<JSObject*>()) {
        auto condition = presenceConditionIfConsistent(knownBase, uid, offset, set);
        if (condition) {
            auto replacementCondition = condition.attemptToMakeReplacementWithoutBarrier();
            if (check(replacementCondition))
                return;
        }
    }

#if ASSERT_ENABLED
    for (auto structure : set)
        ASSERT(!structure->propertyReplacementWatchpointSet(offset)->isStillValid());
#endif

    addToGraph(CheckStructure, OpInfo(m_graph.addStructureSet(set)), base);
}

template<typename VariantType>
Node* ByteCodeParser::load(
    SpeculatedType prediction, Node* base, Node* unwrapped, unsigned identifierNumber, const VariantType& variant)
{
    // Make sure backwards propagation knows that we've used base.
    addToGraph(Phantom, base);
    
    bool needStructureCheck = true;
    
    UniquedStringImpl* uid = m_graph.identifiers()[identifierNumber];
    
    if (JSObject* knownBase = unwrapped->dynamicCastConstant<JSObject*>()) {
        // Try to optimize away the structure check. Note that it's not worth doing anything about this
        // if the base's structure is watched.
        Structure* structure = unwrapped->constant()->structure();
        if (!m_graph.tryWatch(structure)) {
            if (!variant.conditionSet().isEmpty()) {
                // This means that we're loading from a prototype or we have a property miss. We expect
                // the base not to have the property. We can only use ObjectPropertyCondition if all of
                // the structures in the variant.structureSet() agree on the prototype (it would be
                // hilariously rare if they didn't). Note that we are relying on structureSet() having
                // at least one element. That will always be true here because of how GetByStatus/PutByStatus work.

                // FIXME: right now, if we have an OPCS, we have mono proto. However, this will
                // need to be changed in the future once we have a hybrid data structure for
                // poly proto:
                // https://bugs.webkit.org/show_bug.cgi?id=177339
                JSObject* prototype = variant.structureSet()[0]->storedPrototypeObject();
                bool allAgree = true;
                for (unsigned i = 1; i < variant.structureSet().size(); ++i) {
                    if (variant.structureSet()[i]->storedPrototypeObject() != prototype) {
                        allAgree = false;
                        break;
                    }
                }
                if (allAgree) {
                    ObjectPropertyCondition condition = ObjectPropertyCondition::absenceWithoutBarrier(
                        knownBase, uid, prototype);
                    if (check(condition))
                        needStructureCheck = false;
                }
            } else {
                // This means we're loading directly from base. We can avoid all of the code that follows
                // if we can prove that the property is a constant. Otherwise, we try to prove that the
                // property is watchably present, in which case we get rid of the structure check.

                ObjectPropertyCondition presenceCondition =
                    presenceConditionIfConsistent(knownBase, uid, variant.offset(), variant.structureSet());
                if (presenceCondition) {
                    ObjectPropertyCondition equivalenceCondition =
                        presenceCondition.attemptToMakeEquivalenceWithoutBarrier();
                    if (m_graph.watchCondition(equivalenceCondition))
                        return weakJSConstant(equivalenceCondition.requiredValue());
                    
                    if (check(presenceCondition))
                        needStructureCheck = false;
                }
            }
        }
    }

    if (needStructureCheck)
        addToGraph(CheckStructure, OpInfo(m_graph.addStructureSet(variant.structureSet())), unwrapped);

    if (variant.isPropertyUnset()) {
        if (m_graph.watchConditions(variant.conditionSet()))
            return jsConstant(jsUndefined());
        return nullptr;
    }

    SpeculatedType loadPrediction;
    NodeType loadOp;
    if (variant.callLinkStatus() || variant.intrinsic() != NoIntrinsic) {
        loadPrediction = SpecCellOther;
        loadOp = GetGetterSetterByOffset;
    } else {
        loadPrediction = prediction;
        loadOp = GetByOffset;
    }
    
    Node* loadedValue;
    if (!variant.conditionSet().isEmpty())
        loadedValue = load(loadPrediction, variant.conditionSet(), loadOp);
    else {
        if (needStructureCheck && unwrapped->hasConstant()) {
            // We did emit a structure check. That means that we have an opportunity to do constant folding
            // here, since we didn't do it above.
            JSValue constant = m_graph.tryGetConstantProperty(
                unwrapped->asJSValue(), *m_graph.addStructureSet(variant.structureSet()), variant.offset());
            if (constant)
                return weakJSConstant(constant);
        }

        loadedValue = handleGetByOffset(
            loadPrediction, unwrapped, identifierNumber, variant.offset(), loadOp);
    }

    return loadedValue;
}

Node* ByteCodeParser::replace(Node* base, unsigned identifier, const PutByVariant& variant, Node* value)
{
    RELEASE_ASSERT(variant.kind() == PutByVariant::Replace);

    checkReplacement(base, m_graph.identifiers()[identifier], variant.offset(), variant.structure());
    return handlePutByOffset(base, identifier, variant.offset(), value);
}

void ByteCodeParser::simplifyGetByStatus(Node* base, GetByStatus& getByStatus)
{
    // Attempt to reduce the set of things in the GetByStatus.
    if (base->op() == NewObject) {
        bool ok = true;
        for (unsigned i = m_currentBlock->size(); i--;) {
            Node* node = m_currentBlock->at(i);
            if (node == base)
                break;
            if (writesOverlap(m_graph, node, JSCell_structureID)) {
                ok = false;
                break;
            }
        }
        if (ok)
            getByStatus.filter(base->structure().get());
    }
}

void ByteCodeParser::handleGetById(
    VirtualRegister destination, SpeculatedType prediction, Node* base, CacheableIdentifier identifier, unsigned identifierNumber,
    GetByStatus getByStatus, AccessType type, BytecodeIndex osrExitIndex)
{
    Node* unwrapped = base;
    if (getByStatus.viaGlobalProxy())
        unwrapped = addToGraph(UnwrapGlobalProxy, Edge(base, GlobalProxyUse));

    simplifyGetByStatus(base, getByStatus);

    NodeType getById;
    if (type == AccessType::GetById)
        getById = getByStatus.makesCalls() ? GetByIdFlush : GetById;
    else
        getById = getByStatus.makesCalls() ? GetByIdDirectFlush : GetByIdDirect;
    auto* data = m_graph.m_getByIdData.add(GetByIdData { identifier, getByStatus.preferredCacheType() });

    if (getByStatus.isModuleNamespace()) {
        if (handleModuleNamespaceLoad(destination, prediction, base, getByStatus)) {
            if (m_graph.compilation()) [[unlikely]]
                m_graph.compilation()->noticeInlinedGetById();
            return;
        }
    }
    if (getByStatus.isProxyObject()) {
        if (handleProxyObjectLoad(destination, prediction, base, getByStatus, osrExitIndex)) {
            if (m_graph.compilation()) [[unlikely]]
                m_graph.compilation()->noticeInlinedGetById();
            return;
        }
    }
    if (type == AccessType::GetById) {
        if (getByStatus.isMegamorphic() && canUseMegamorphicGetById(*m_vm, identifier.uid())) {
            set(destination, addToGraph(GetByIdMegamorphic, OpInfo(data), OpInfo(prediction), base));
            return;
        }
    }

    // Special path for custom accessors since custom's offset does not have any meaning.
    // So, this is completely different from Simple one. But we have a chance to optimize it when we use DOMJIT.
    if (getByStatus.numVariants() == 1) {
        GetByVariant variant = getByStatus[0];
        if (getByStatus.isCustomAccessor()) {
            // DOMGetter does not perform type check for base. So if we found variant.domAttribute(), we must use CallDOMGetter.
            if (Options::useDOMJIT() && variant.domAttribute()) {
                ASSERT(!getByStatus.makesCalls());
                if (handleDOMJITGetter(destination, variant, base, unwrapped, identifierNumber, prediction)) {
                    if (m_graph.compilation()) [[unlikely]]
                        m_graph.compilation()->noticeInlinedGetById();
                    return;
                }
                set(destination, addToGraph(getById, OpInfo(data), OpInfo(prediction), base));
                return;
            }

            if (!check(variant.conditionSet())) {
                set(destination, addToGraph(getById, OpInfo(data), OpInfo(prediction), base));
                return;
            }

            if (m_graph.compilation()) [[unlikely]]
                m_graph.compilation()->noticeInlinedGetById();

            addToGraph(FilterGetByStatus, OpInfo(m_graph.m_plan.recordedStatuses().addGetByStatus(currentCodeOrigin(), getByStatus)), base);
            addToGraph(CheckStructure, OpInfo(m_graph.addStructureSet(variant.structureSet())), unwrapped);
            auto* customData = m_graph.m_callCustomAccessorData.add();
            customData->m_customAccessor = variant.customAccessorGetter();
            customData->m_identifier = identifier;
            set(destination, addToGraph(CallCustomAccessorGetter, OpInfo(customData), OpInfo(prediction), base));
            return;

        }
    }

    ASSERT(type == AccessType::GetById || type == AccessType::GetByIdDirect ||  !getByStatus.makesCalls());
    if (!getByStatus.isSimple() || !getByStatus.numVariants() || !Options::useAccessInlining()) {
        set(destination,
            addToGraph(getById, OpInfo(data), OpInfo(prediction), base));
        return;
    }
    
    // FIXME: If we use the GetByStatus for anything then we should record it and insert a node
    // after everything else (like the GetByOffset or whatever) that will filter the recorded
    // GetByStatus. That means that the constant folder also needs to do the same!
    
    if (getByStatus.numVariants() > 1) {
        if (getByStatus.makesCalls() || !m_graph.m_plan.isFTL()
            || !Options::usePolymorphicAccessInlining()
            || getByStatus.numVariants() > Options::maxPolymorphicAccessInliningListSize()) {
            set(destination,
                addToGraph(getById, OpInfo(data), OpInfo(prediction), base));
            return;
        }

        addToGraph(FilterGetByStatus, OpInfo(m_graph.m_plan.recordedStatuses().addGetByStatus(currentCodeOrigin(), getByStatus)), base);

        Vector<MultiGetByOffsetCase, 2> cases;
        
        // 1) Emit prototype structure checks for all chains. This could sort of maybe not be
        //    optimal, if there is some rarely executed case in the chain that requires a lot
        //    of checks and those checks are not watchpointable.
        for (const GetByVariant& variant : getByStatus.variants()) {
            if (variant.intrinsic() != NoIntrinsic) {
                set(destination,
                    addToGraph(getById, OpInfo(data), OpInfo(prediction), base));
                return;
            }

            if (variant.conditionSet().isEmpty()) {
                cases.append(
                    MultiGetByOffsetCase(
                        *m_graph.addStructureSet(variant.structureSet()),
                        GetByOffsetMethod::load(variant.offset())));
                continue;
            }

            GetByOffsetMethod method = planLoad(variant.conditionSet());
            if (!method) {
                set(destination,
                    addToGraph(getById, OpInfo(data), OpInfo(prediction), base));
                return;
            }
            
            cases.append(MultiGetByOffsetCase(*m_graph.addStructureSet(variant.structureSet()), method));
        }

        if (m_graph.compilation()) [[unlikely]]
            m_graph.compilation()->noticeInlinedGetById();
    
        // 2) Emit a MultiGetByOffset
        MultiGetByOffsetData* multiData = m_graph.m_multiGetByOffsetData.add();
        multiData->cases = cases;
        multiData->identifierNumber = identifierNumber;
        set(destination, addToGraph(MultiGetByOffset, OpInfo(multiData), OpInfo(prediction), unwrapped));
        return;
    }

    addToGraph(FilterGetByStatus, OpInfo(m_graph.m_plan.recordedStatuses().addGetByStatus(currentCodeOrigin(), getByStatus)), base);

    ASSERT(getByStatus.numVariants() == 1);
    GetByVariant variant = getByStatus[0];
    
    Node* loadedValue = load(prediction, base, unwrapped, identifierNumber, variant);
    if (!loadedValue) {
        set(destination, addToGraph(getById, OpInfo(data), OpInfo(prediction), base));
        return;
    }

    ASSERT(type == AccessType::GetById || type == AccessType::GetByIdDirect || !variant.callLinkStatus());

    auto const getGetter = [&] {
        if (JSValue getterValue = m_graph.tryGetConstantGetter(loadedValue))
            return weakJSConstant(getterValue);

        return addToGraph(GetGetter, loadedValue);
    };

    if (variant.intrinsic() != NoIntrinsic) {
        auto const addChecks = [&] {
            Node* getter = getGetter();
            addToGraph(CheckIsConstant, OpInfo(m_graph.freeze(variant.intrinsicFunction())), getter);
        };

        if (handleIntrinsicGetter(destination, prediction, variant, base, unwrapped, addChecks)) {
            if (m_graph.compilation()) [[unlikely]]
                m_graph.compilation()->noticeInlinedGetById();
            addToGraph(Phantom, base);
            return;
        }

        // We couldn't handle this as an intrinsic and can't emit a direct call
        // to the intrinsic function--bail and emit a regular GetById
        if (!variant.callLinkStatus()) {
            set(destination,
                addToGraph(getById, OpInfo(data), OpInfo(prediction), base));
            return;
        }
    }

    if (m_graph.compilation()) [[unlikely]]
        m_graph.compilation()->noticeInlinedGetById();

    if (!variant.callLinkStatus()) {
        set(destination, loadedValue);
        return;
    }

    // Make a call. We don't try to get fancy with using the smallest operand number because
    // the stack layout phase should compress the stack anyway.
    Node* getter = getGetter();
    
    unsigned numberOfParameters = 0;
    numberOfParameters++; // The 'this' argument.
    numberOfParameters++; // True return PC.
    
    // Start with a register offset that corresponds to the last in-use register.
    int registerOffset = virtualRegisterForLocal(
        m_inlineStackTop->m_profiledBlock->numCalleeLocals() - 1).offset();
    registerOffset -= numberOfParameters;
    registerOffset -= CallFrame::headerSizeInRegisters;
    
    // Get the alignment right.
    registerOffset = -WTF::roundUpToMultipleOf(
        stackAlignmentRegisters(),
        -registerOffset);
    
    ensureLocals(
        m_inlineStackTop->remapOperand(
            VirtualRegister(registerOffset)).toLocal());
    
    // Issue SetLocals. This has two effects:
    // 1) That's how handleCall() sees the arguments.
    // 2) If we inline then this ensures that the arguments are flushed so that if you use
    //    the dreaded arguments object on the getter, the right things happen. Well, sort of -
    //    since we only really care about 'this' in this case. But we're not going to take that
    //    shortcut.
    set(virtualRegisterForArgumentIncludingThis(0, registerOffset), base, ImmediateNakedSet);

    // We've set some locals, but they are not user-visible. It's still OK to exit from here.
    emitExitOK();

    handleCall(
        destination, Call, InlineCallFrame::GetterCall, osrExitIndex,
        getter, numberOfParameters - 1, registerOffset, *variant.callLinkStatus(), prediction, nullptr);
}

// A variant on handleGetById which is more limited in scope
void ByteCodeParser::handleGetPrivateNameById(
    VirtualRegister destination, SpeculatedType prediction, Node* base, CacheableIdentifier identifier, unsigned identifierNumber, GetByStatus getByStatus)
{
    Node* unwrapped = base;
    if (getByStatus.viaGlobalProxy())
        unwrapped = addToGraph(UnwrapGlobalProxy, Edge(base, GlobalProxyUse));

    simplifyGetByStatus(base, getByStatus);

    ASSERT(!getByStatus.isCustomAccessor());
    ASSERT(!getByStatus.makesCalls());
    if (!getByStatus.isSimple() || !getByStatus.numVariants() || !Options::useAccessInlining()) {
        auto* data = m_graph.m_getByIdData.add(GetByIdData { identifier, CacheType::GetByIdSelf });
        set(destination, addToGraph(GetPrivateNameById, OpInfo(data), OpInfo(prediction), base, nullptr));
        return;
    }

    if (getByStatus.numVariants() > 1) {
        if (!m_graph.m_plan.isFTL()
            || !Options::usePolymorphicAccessInlining()
            || getByStatus.numVariants() > Options::maxPolymorphicAccessInliningListSize()) {
            auto* data = m_graph.m_getByIdData.add(GetByIdData { identifier, CacheType::GetByIdSelf });
            set(destination, addToGraph(GetPrivateNameById, OpInfo(data), OpInfo(prediction), base, nullptr));
            return;
        }

        addToGraph(FilterGetByStatus, OpInfo(m_graph.m_plan.recordedStatuses().addGetByStatus(currentCodeOrigin(), getByStatus)), base);

        Vector<MultiGetByOffsetCase, 2> cases;

        for (const GetByVariant& variant : getByStatus.variants()) {
            ASSERT(variant.intrinsic() == NoIntrinsic);
            ASSERT(variant.conditionSet().isEmpty());

            GetByOffsetMethod method = GetByOffsetMethod::load(variant.offset());
            cases.append(MultiGetByOffsetCase(*m_graph.addStructureSet(variant.structureSet()), method));
        }

        if (m_graph.compilation()) [[unlikely]]
            m_graph.compilation()->noticeInlinedGetById();

        // 2) Emit a MultiGetByOffset
        MultiGetByOffsetData* multiData = m_graph.m_multiGetByOffsetData.add();
        multiData->cases = cases;
        multiData->identifierNumber = identifierNumber;
        set(destination,
            addToGraph(MultiGetByOffset, OpInfo(multiData), OpInfo(prediction), unwrapped));
        return;
    }

    // FIXME: If we use the GetByStatus for anything then we should record it and insert a node
    // after everything else (like the GetByOffset or whatever) that will filter the recorded
    // GetByStatus. That means that the constant folder also needs to do the same!
    addToGraph(FilterGetByStatus, OpInfo(m_graph.m_plan.recordedStatuses().addGetByStatus(currentCodeOrigin(), getByStatus)), base);

    ASSERT(getByStatus.numVariants() == 1);
    GetByVariant variant = getByStatus[0];

    Node* loadedValue = load(prediction, base, unwrapped, identifierNumber, variant);
    if (!loadedValue) {
        auto* data = m_graph.m_getByIdData.add(GetByIdData { identifier, CacheType::GetByIdSelf });
        set(destination, addToGraph(GetPrivateNameById, OpInfo(data), OpInfo(prediction), base, nullptr));
        return;
    }

    if (m_graph.compilation()) [[unlikely]]
        m_graph.compilation()->noticeInlinedGetById();

    ASSERT(!variant.callLinkStatus());
    if (variant.intrinsic() == NoIntrinsic)
        set(destination, loadedValue);
}

void ByteCodeParser::handleDeleteById(
    VirtualRegister destination, Node* base, CacheableIdentifier identifier,
    unsigned identifierNumber, DeleteByStatus deleteByStatus, ECMAMode ecmaMode)
{
    if (!deleteByStatus.isSimple() || !deleteByStatus.variants().size() || !Options::useAccessInlining()) {
        set(destination,
            addToGraph(DeleteById, OpInfo(identifier), OpInfo(ecmaMode), base));
        return;
    }

    if (deleteByStatus.variants().size() > 1) {
        if (!m_graph.m_plan.isFTL()
            || !Options::usePolymorphicAccessInlining()
            || deleteByStatus.variants().size() > Options::maxPolymorphicAccessInliningListSize()) {
            set(destination,
                addToGraph(DeleteById, OpInfo(identifier), OpInfo(ecmaMode), base));
            return;
        }

        addToGraph(FilterDeleteByStatus, OpInfo(m_graph.m_plan.recordedStatuses().addDeleteByStatus(currentCodeOrigin(), deleteByStatus)), base);

        bool hasHit = false;
        bool hasMiss = false;
        bool hasMissNonconfigurable = false;

        for (const DeleteByVariant& variant : deleteByStatus.variants()) {
            m_graph.registerStructure(variant.oldStructure());
            if (variant.newStructure()) {
                m_graph.registerStructure(variant.newStructure());
                hasHit = true;
            } else if (variant.result())
                hasMiss = true;
            else
                hasMissNonconfigurable = true;
        }

        if (!hasHit) {
            if ((hasMiss && !hasMissNonconfigurable) || (!hasMiss && hasMissNonconfigurable)) {
                StructureSet baseSet;

                for (const DeleteByVariant& variant : deleteByStatus.variants())
                    baseSet.add(variant.oldStructure());

                addToGraph(CheckStructure, OpInfo(m_graph.addStructureSet(baseSet)), base);
                set(destination, jsConstant(jsBoolean(deleteByStatus.variants()[0].result())));
                return;
            }
        }

        MultiDeleteByOffsetData* multiData = m_graph.m_multiDeleteByOffsetData.add();
        multiData->variants = deleteByStatus.variants();
        multiData->identifierNumber = identifierNumber;
        set(destination,
            addToGraph(MultiDeleteByOffset, OpInfo(multiData), base));
        return;
    }

    ASSERT(deleteByStatus.variants().size() == 1);
    DeleteByVariant variant = deleteByStatus.variants()[0];

    if (!variant.newStructure()) {
        addToGraph(FilterDeleteByStatus, OpInfo(m_graph.m_plan.recordedStatuses().addDeleteByStatus(currentCodeOrigin(), deleteByStatus)), base);
        addToGraph(CheckStructure, OpInfo(m_graph.addStructureSet(variant.oldStructure())), base);
        set(destination, jsConstant(jsBoolean(variant.result())));
        return;
    }

    addToGraph(FilterDeleteByStatus, OpInfo(m_graph.m_plan.recordedStatuses().addDeleteByStatus(currentCodeOrigin(), deleteByStatus)), base);
    addToGraph(CheckStructure, OpInfo(m_graph.addStructureSet(variant.oldStructure())), base);
    ASSERT(variant.oldStructure()->transitionWatchpointSetHasBeenInvalidated());
    ASSERT(variant.newStructure());
    ASSERT(isValidOffset(variant.offset()));

    Node* propertyStorage;
    Transition* transition = m_graph.m_transitions.add(
        m_graph.registerStructure(variant.oldStructure()), m_graph.registerStructure(variant.newStructure()));

    if (isInlineOffset(variant.offset()))
        propertyStorage = base;
    else
        propertyStorage = addToGraph(GetButterfly, base);

    StorageAccessData* storageData = m_graph.m_storageAccessData.add();
    storageData->offset = variant.offset();
    storageData->identifierNumber = identifierNumber;

    addToGraph(
        PutByOffset,
        OpInfo(storageData),
        Edge(propertyStorage, KnownStorageUse),
        Edge(base),
        Edge(jsConstant(JSValue())));

    addToGraph(PutStructure, OpInfo(transition), base);
    set(destination, jsConstant(jsBoolean(variant.result())));
    return;
}

bool ByteCodeParser::handleInByAsMatchStructure(VirtualRegister destination, Node* base, InByStatus status)
{
    if (!status.isSimple() || !Options::useAccessInlining())
        return false;

    bool allOK = true;
    MatchStructureData* data = m_graph.m_matchStructureData.add();
    for (const InByVariant& variant : status.variants()) {
        if (!check(variant.conditionSet())) {
            allOK = false;
            break;
        }
        for (Structure* structure : variant.structureSet()) {
            MatchStructureVariant matchVariant;
            matchVariant.structure = m_graph.registerStructure(structure);
            matchVariant.result = variant.isHit();

            data->variants.append(WTF::move(matchVariant));
        }
    }

    if (allOK) {
        addToGraph(FilterInByStatus, OpInfo(m_graph.m_plan.recordedStatuses().addInByStatus(currentCodeOrigin(), status)), base);
        set(destination, addToGraph(MatchStructure, OpInfo(data), base));
    }

    return allOK;
}

void ByteCodeParser::handleInById(VirtualRegister destination, Node* base, CacheableIdentifier identifier, InByStatus status, BytecodeIndex osrExitIndex)
{
    if (handleInByAsMatchStructure(destination, base, status))
        return;

    if (status.isProxyObject()) {
        if (handleProxyObjectIn(destination, base, status, osrExitIndex))
            return;
    }

    if (status.isMegamorphic() && canUseMegamorphicInById(*m_vm, identifier.uid())) {
        set(destination, addToGraph(InByIdMegamorphic, OpInfo(identifier), base));
        return;
    }

    set(destination, addToGraph(InById, OpInfo(identifier), base));
}

void ByteCodeParser::handleGetScope(VirtualRegister destination)
{
    Node* callee = get(VirtualRegister(CallFrameSlot::callee));
    Node* result;
    if (JSFunction* function = callee->dynamicCastConstant<JSFunction*>())
        result = weakJSConstant(function->scope());
    else
        result = addToGraph(GetScope, callee);
    set(destination, result);
}

void ByteCodeParser::handleCheckTraps()
{
    if (Options::usePollingTraps() || m_graph.m_plan.isUnlinked()) {
        addToGraph(CheckTraps);
        return;
    }
    // With signal-based traps this InvalidationPoint is also where VMTraps::tryInstallTrapBreakpoints()
    // plants the breakpoint that stops optimized code, so one must survive in every loop even when an
    // earlier one dominates it with no watchpoint fire in between (see Node::isVMTrapsBreakpointSite()).
    addToGraph(InvalidationPoint, OpInfo(true));
}

void ByteCodeParser::emitPutById(
    Node* base, CacheableIdentifier identifier, Node* value, const PutByStatus& putByStatus, bool isDirect, ECMAMode ecmaMode)
{
    if (isDirect)
        addToGraph(PutByIdDirect, OpInfo(identifier), OpInfo(ecmaMode), base, value);
    else
        addToGraph((putByStatus.isMegamorphic() && canUseMegamorphicPutById(*m_vm, identifier.uid())) ? PutByIdMegamorphic : putByStatus.makesCalls() ? PutByIdFlush : PutById, OpInfo(identifier), OpInfo(ecmaMode), base, value);
}

void ByteCodeParser::handlePutById(
    Node* base, CacheableIdentifier identifier, unsigned identifierNumber, Node* value,
    const PutByStatus& putByStatus, bool isDirect, BytecodeIndex osrExitIndex, ECMAMode ecmaMode)
{
    Node* unwrapped = base;
    if (putByStatus.viaGlobalProxy())
        unwrapped = addToGraph(UnwrapGlobalProxy, Edge(base, GlobalProxyUse));

    if (putByStatus.isCustomAccessor()) {
        if (putByStatus.numVariants() == 1) {
            // Special path for custom accessors since custom's offset does not have any meanings.
            // So, this is completely different from Simple one. But we have a chance to optimize it.
            auto variant = putByStatus[0];
            if (m_graph.compilation()) [[unlikely]]
                m_graph.compilation()->noticeInlinedPutById();
            addToGraph(FilterPutByStatus, OpInfo(m_graph.m_plan.recordedStatuses().addPutByStatus(currentCodeOrigin(), putByStatus)), base);
            if (!check(variant.conditionSet())) {
                emitPutById(base, identifier, value, putByStatus, isDirect, ecmaMode);
                return;
            }
            auto* data = m_graph.m_callCustomAccessorData.add();
            data->m_customAccessor = variant.customAccessorSetter();
            data->m_identifier = identifier;
            addToGraph(CheckStructure, OpInfo(m_graph.addStructureSet(variant.oldStructure())), unwrapped);
            addToGraph(CallCustomAccessorSetter, OpInfo(data), OpInfo(SpecNone), base, value);
            return;
        }
    }

    if (putByStatus.isProxyObject()) {
        if (handleProxyObjectStore(base, value, ecmaMode, putByStatus, osrExitIndex))
            return;
        emitPutById(base, identifier, value, putByStatus, isDirect, ecmaMode);
        return;
    }

    if (!putByStatus.isSimple() || !putByStatus.numVariants() || !Options::useAccessInlining()) {
        if (!putByStatus.isSet())
            addToGraph(ForceOSRExit);
        emitPutById(base, identifier, value, putByStatus, isDirect, ecmaMode);
        return;
    }
    
    if (putByStatus.numVariants() > 1) {
        if (!m_graph.m_plan.isFTL() || putByStatus.makesCalls()
            || !Options::usePolymorphicAccessInlining()
            || putByStatus.numVariants() > Options::maxPolymorphicAccessInliningListSize()) {
            emitPutById(base, identifier, value, putByStatus, isDirect, ecmaMode);
            return;
        }
        
        if (!isDirect) {
            for (unsigned variantIndex = putByStatus.numVariants(); variantIndex--;) {
                if (putByStatus[variantIndex].kind() != PutByVariant::Transition)
                    continue;
                if (!check(putByStatus[variantIndex].conditionSet())) {
                    emitPutById(base, identifier, value, putByStatus, isDirect, ecmaMode);
                    return;
                }
            }
        }
        
        if (m_graph.compilation()) [[unlikely]]
            m_graph.compilation()->noticeInlinedPutById();

        addToGraph(FilterPutByStatus, OpInfo(m_graph.m_plan.recordedStatuses().addPutByStatus(currentCodeOrigin(), putByStatus)), base);

        for (const PutByVariant& variant : putByStatus.variants()) {
            for (Structure* structure : variant.oldStructure())
                m_graph.registerStructure(structure);
            if (variant.kind() == PutByVariant::Transition)
                m_graph.registerStructure(variant.newStructure());
        }
        
        MultiPutByOffsetData* data = m_graph.m_multiPutByOffsetData.add();
        data->variants = putByStatus.variants();
        data->identifierNumber = identifierNumber;
        addToGraph(MultiPutByOffset, OpInfo(data), unwrapped, value);
        return;
    }
    
    ASSERT(putByStatus.numVariants() == 1);
    const PutByVariant& variant = putByStatus[0];
    
    switch (variant.kind()) {
    case PutByVariant::Replace: {
        addToGraph(FilterPutByStatus, OpInfo(m_graph.m_plan.recordedStatuses().addPutByStatus(currentCodeOrigin(), putByStatus)), base);

        replace(unwrapped, identifierNumber, variant, value);
        if (m_graph.compilation()) [[unlikely]]
            m_graph.compilation()->noticeInlinedPutById();
        return;
    }
    
    case PutByVariant::Transition: {
        addToGraph(FilterPutByStatus, OpInfo(m_graph.m_plan.recordedStatuses().addPutByStatus(currentCodeOrigin(), putByStatus)), base);

        addToGraph(CheckStructure, OpInfo(m_graph.addStructureSet(variant.oldStructure())), unwrapped);
        if (!check(variant.conditionSet())) {
            emitPutById(base, identifier, value, putByStatus, isDirect, ecmaMode);
            return;
        }

        ASSERT(variant.oldStructureForTransition()->transitionWatchpointSetHasBeenInvalidated());
    
        Node* propertyStorage;
        Transition* transition = m_graph.m_transitions.add(
            m_graph.registerStructure(variant.oldStructureForTransition()), m_graph.registerStructure(variant.newStructure()));

        if (variant.reallocatesStorage()) {

            // If we're growing the property storage then it must be because we're
            // storing into the out-of-line storage.
            ASSERT(!isInlineOffset(variant.offset()));

            if (!variant.oldStructureForTransition()->outOfLineCapacity()) {
                propertyStorage = addToGraph(
                    AllocatePropertyStorage, OpInfo(transition), unwrapped);
            } else {
                propertyStorage = addToGraph(
                    ReallocatePropertyStorage, OpInfo(transition),
                    Edge(unwrapped), Edge(addToGraph(GetButterfly, unwrapped), KnownStorageUse));
            }
        } else {
            if (isInlineOffset(variant.offset()))
                propertyStorage = unwrapped;
            else
                propertyStorage = addToGraph(GetButterfly, unwrapped);
        }

        StorageAccessData* data = m_graph.m_storageAccessData.add();
        data->offset = variant.offset();
        data->identifierNumber = identifierNumber;
        
        // NOTE: We could GC at this point because someone could insert an operation that GCs.
        // That's fine because:
        // - Things already in the structure will get scanned because we haven't messed with
        //   the object yet.
        // - The value we are fixing to put is going to be kept live by OSR exit handling. So
        //   if the GC does a conservative scan here it will see the new value.
        
        addToGraph(
            PutByOffset,
            OpInfo(data),
            Edge(propertyStorage, KnownStorageUse),
            Edge(unwrapped),
            Edge(value));
        
        if (variant.reallocatesStorage())
            addToGraph(NukeStructureAndSetButterfly, Edge(unwrapped), Edge(propertyStorage, KnownStorageUse));

        // FIXME: PutStructure goes last until we fix either
        // https://bugs.webkit.org/show_bug.cgi?id=142921 or
        // https://bugs.webkit.org/show_bug.cgi?id=142924.
        addToGraph(PutStructure, OpInfo(transition), unwrapped);

        if (m_graph.compilation()) [[unlikely]]
            m_graph.compilation()->noticeInlinedPutById();
        return;
    }
        
    case PutByVariant::Setter: {
        addToGraph(FilterPutByStatus, OpInfo(m_graph.m_plan.recordedStatuses().addPutByStatus(currentCodeOrigin(), putByStatus)), base);

        Node* loadedValue = load(SpecCellOther, base, unwrapped, identifierNumber, variant);
        if (!loadedValue) {
            emitPutById(base, identifier, value, putByStatus, isDirect, ecmaMode);
            return;
        }
        
        Node* setter = nullptr;
        if (JSValue setterValue = m_graph.tryGetConstantSetter(loadedValue))
            setter = weakJSConstant(setterValue);
        else
            setter = addToGraph(GetSetter, loadedValue);
        
        // Make a call. We don't try to get fancy with using the smallest operand number because
        // the stack layout phase should compress the stack anyway.
    
        unsigned numberOfParameters = 0;
        numberOfParameters++; // The 'this' argument.
        numberOfParameters++; // The new value.
        numberOfParameters++; // True return PC.
    
        // Start with a register offset that corresponds to the last in-use register.
        int registerOffset = virtualRegisterForLocal(
            m_inlineStackTop->m_profiledBlock->numCalleeLocals() - 1).offset();
        registerOffset -= numberOfParameters;
        registerOffset -= CallFrame::headerSizeInRegisters;
    
        // Get the alignment right.
        registerOffset = -WTF::roundUpToMultipleOf(
            stackAlignmentRegisters(),
            -registerOffset);
    
        ensureLocals(
            m_inlineStackTop->remapOperand(
                VirtualRegister(registerOffset)).toLocal());
    
        set(virtualRegisterForArgumentIncludingThis(0, registerOffset), base, ImmediateNakedSet);
        set(virtualRegisterForArgumentIncludingThis(1, registerOffset), value, ImmediateNakedSet);

        // We've set some locals, but they are not user-visible. It's still OK to exit from here.
        emitExitOK();

        handleCall(
            VirtualRegister(), Call, InlineCallFrame::SetterCall,
            osrExitIndex, setter, numberOfParameters - 1, registerOffset,
            *variant.callLinkStatus(), SpecOther, nullptr, ecmaMode);
        return;
    }

    default: {
        emitPutById(base, identifier, value, putByStatus, isDirect, ecmaMode);
        return;
    } }
}

void ByteCodeParser::handlePutPrivateNameById(
    Node* base, CacheableIdentifier identifier, unsigned identifierNumber, Node* value,
    const PutByStatus& putByStatus, PrivateFieldPutKind privateFieldPutKind)
{
    if (!putByStatus.isSimple() || !putByStatus.numVariants() || !Options::useAccessInlining()) {
        if (!putByStatus.isSet())
            addToGraph(ForceOSRExit);
        addToGraph(PutPrivateNameById, OpInfo(identifier), OpInfo(privateFieldPutKind), base, value);
        return;
    }
    
    if (putByStatus.numVariants() > 1) {
        if (!m_graph.m_plan.isFTL() || putByStatus.makesCalls()
            || !Options::usePolymorphicAccessInlining()
            || putByStatus.numVariants() > Options::maxPolymorphicAccessInliningListSize()) {
            addToGraph(PutPrivateNameById, OpInfo(identifier), OpInfo(privateFieldPutKind), base, value);
            return;
        }
        
        if (m_graph.compilation()) [[unlikely]]
            m_graph.compilation()->noticeInlinedPutById();
    
        addToGraph(FilterPutByStatus, OpInfo(m_graph.m_plan.recordedStatuses().addPutByStatus(currentCodeOrigin(), putByStatus)), base);
    
        for (const PutByVariant& variant : putByStatus.variants()) {
            for (Structure* structure : variant.oldStructure())
                m_graph.registerStructure(structure);
            if (variant.kind() == PutByVariant::Transition)
                m_graph.registerStructure(variant.newStructure());
        }
        
        MultiPutByOffsetData* data = m_graph.m_multiPutByOffsetData.add();
        data->variants = putByStatus.variants();
        data->identifierNumber = identifierNumber;
        addToGraph(MultiPutByOffset, OpInfo(data), base, value);
        return;
    }
    
    ASSERT(putByStatus.numVariants() == 1);
    const PutByVariant& variant = putByStatus[0];
    
    switch (variant.kind()) {
    case PutByVariant::Replace: {
        ASSERT(privateFieldPutKind.isSet());
        addToGraph(FilterPutByStatus, OpInfo(m_graph.m_plan.recordedStatuses().addPutByStatus(currentCodeOrigin(), putByStatus)), base);
    
        replace(base, identifierNumber, variant, value);
        if (m_graph.compilation()) [[unlikely]]
            m_graph.compilation()->noticeInlinedPutById();
        return;
    }
    
    case PutByVariant::Transition: {
        ASSERT(privateFieldPutKind.isDefine());
        addToGraph(FilterPutByStatus, OpInfo(m_graph.m_plan.recordedStatuses().addPutByStatus(currentCodeOrigin(), putByStatus)), base);
    
        addToGraph(CheckStructure, OpInfo(m_graph.addStructureSet(variant.oldStructure())), base);
        if (!check(variant.conditionSet())) {
            addToGraph(PutPrivateNameById, OpInfo(identifier), OpInfo(privateFieldPutKind), base, value);
            return;
        }
    
        ASSERT(variant.oldStructureForTransition()->transitionWatchpointSetHasBeenInvalidated());
    
        Node* propertyStorage;
        Transition* transition = m_graph.m_transitions.add(
            m_graph.registerStructure(variant.oldStructureForTransition()), m_graph.registerStructure(variant.newStructure()));
    
        if (variant.reallocatesStorage()) {
            // If we're growing the property storage then it must be because we're
            // storing into the out-of-line storage.
            ASSERT(!isInlineOffset(variant.offset()));
    
            if (!variant.oldStructureForTransition()->outOfLineCapacity()) {
                propertyStorage = addToGraph(
                    AllocatePropertyStorage, OpInfo(transition), base);
            } else {
                propertyStorage = addToGraph(
                    ReallocatePropertyStorage, OpInfo(transition),
                    Edge(base), Edge(addToGraph(GetButterfly, base), KnownStorageUse));
            }
        } else {
            if (isInlineOffset(variant.offset()))
                propertyStorage = base;
            else
                propertyStorage = addToGraph(GetButterfly, base);
        }
    
        StorageAccessData* data = m_graph.m_storageAccessData.add();
        data->offset = variant.offset();
        data->identifierNumber = identifierNumber;
        
        // NOTE: We could GC at this point because someone could insert an operation that GCs.
        // That's fine because:
        // - Things already in the structure will get scanned because we haven't messed with
        //   the object yet.
        // - The value we are fixing to put is going to be kept live by OSR exit handling. So
        //   if the GC does a conservative scan here it will see the new value.
        
        addToGraph(
            PutByOffset,
            OpInfo(data),
            Edge(propertyStorage, KnownStorageUse),
            Edge(base),
            Edge(value));
        
        if (variant.reallocatesStorage())
            addToGraph(NukeStructureAndSetButterfly, Edge(base), Edge(propertyStorage, KnownStorageUse));
    
        // FIXME: PutStructure goes last until we fix either
        // https://bugs.webkit.org/show_bug.cgi?id=142921 or
        // https://bugs.webkit.org/show_bug.cgi?id=142924.
        addToGraph(PutStructure, OpInfo(transition), base);
    
        if (m_graph.compilation()) [[unlikely]]
            m_graph.compilation()->noticeInlinedPutById();
        return;
    }
    
    default: {
        RELEASE_ASSERT_NOT_REACHED();
    } }
}

NODELETE void ByteCodeParser::prepareToParseBlock()
{
    clearCaches();
    ASSERT(m_setLocalQueue.isEmpty());
}

NODELETE void ByteCodeParser::clearCaches()
{
    m_constants.shrink(0);
}

template<typename Op>
void ByteCodeParser::parseGetById(const JSInstruction* currentInstruction, unsigned identifierNumber, CacheableIdentifier identifier)
{
    auto bytecode = currentInstruction->as<Op>();
    SpeculatedType prediction = getPrediction();
    
    Node* base = get(bytecode.m_base);
    
    AccessType type = AccessType::GetById;
    if constexpr (Op::opcodeID == op_get_by_id_direct)
        type = AccessType::GetByIdDirect;
    
    GetByStatus getByStatus = GetByStatus::computeFor(
        m_inlineStackTop->m_profiledBlock,
        m_inlineStackTop->m_baselineMap, m_icContextStack,
        currentCodeOrigin());

    handleGetById(bytecode.m_dst, prediction, base, identifier, identifierNumber, getByStatus, type, nextOpcodeIndex());
}

NODELETE static uint64_t makeDynamicVarOpInfo(unsigned identifierNumber, unsigned getPutInfo)
{
    static_assert(sizeof(identifierNumber) == 4,
        "We cannot fit identifierNumber into the high bits of m_opInfo");
    return static_cast<uint64_t>(identifierNumber) | (static_cast<uint64_t>(getPutInfo) << 32);
}

// The idiom:
//     if (true) { ...; goto label; } else label: continue
// Allows using NEXT_OPCODE as a statement, even in unbraced if+else, while containing a `continue`.
// The more common idiom:
//     do { ...; } while (false)
// Doesn't allow using `continue`.
#define NEXT_OPCODE(name) \
    if (true) { \
        m_currentIndex = BytecodeIndex(m_currentIndex.offset() + currentInstruction->size()); \
        goto WTF_CONCAT(NEXT_OPCODE_, __LINE__); /* Need a unique label: usable more than once per function. */ \
    } else \
        WTF_CONCAT(NEXT_OPCODE_, __LINE__): \
    continue

#define LAST_OPCODE_LINKED(name) do { \
        m_currentIndex = BytecodeIndex(m_currentIndex.offset() + currentInstruction->size()); \
        m_exitOK = false; \
        return; \
    } while (false)

#define LAST_OPCODE(name) \
    do { \
        if (m_currentBlock->terminal()) { \
            switch (m_currentBlock->terminal()->op()) { \
            case Jump: \
            case Branch: \
            case Switch: \
                ASSERT(!m_currentBlock->isLinked); \
                m_inlineStackTop->m_unlinkedBlocks.append(m_currentBlock); \
                break;\
            default: break; \
            } \
        } \
        LAST_OPCODE_LINKED(name); \
    } while (false)

void ByteCodeParser::parseBlock(unsigned limit)
{
    auto& instructions = m_inlineStackTop->m_codeBlock->instructions();
    BytecodeIndex blockBegin = m_currentIndex;

    // If we are the first basic block, introduce markers for arguments. This allows
    // us to track if a use of an argument may use the actual argument passed, as
    // opposed to using a value we set explicitly.
    if (m_currentBlock == m_graph.block(0) && !inlineCallFrame()) {
        auto addResult = m_graph.m_rootToArguments.add(m_currentBlock, ArgumentsVector());
        RELEASE_ASSERT(addResult.isNewEntry);
        ArgumentsVector& entrypointArguments = addResult.iterator->value;
        entrypointArguments.resize(m_numArguments);

        // We will emit SetArgumentDefinitely nodes. They don't exit, but we're at the top of an op_enter so
        // exitOK = true.
        m_exitOK = true;
        for (unsigned argument = 0; argument < m_numArguments; ++argument) {
            VariableAccessData* variable = newVariableAccessData(
                virtualRegisterForArgumentIncludingThis(argument));
            variable->mergeStructureCheckHoistingFailed(
                m_inlineStackTop->m_exitProfile.hasExitSite(m_currentIndex, BadCache));
            variable->mergeCheckArrayHoistingFailed(
                m_inlineStackTop->m_exitProfile.hasExitSite(m_currentIndex, BadIndexingType));
            
            Node* setArgument = addToGraph(SetArgumentDefinitely, OpInfo(variable));
            entrypointArguments[argument] = setArgument;
            m_currentBlock->variablesAtTail.setArgumentFirstTime(argument, setArgument);
        }
    }

    CodeBlock* codeBlock = m_inlineStackTop->m_codeBlock;

    auto jumpTarget = [&](int target) {
        if (target)
            return target;
        return codeBlock->outOfLineJumpOffset(m_currentInstruction);
    };

    while (true) {
        // We're staring at a new bytecode instruction. So we once again have a place that we can exit
        // to.
        m_exitOK = true;
        
        processSetLocalQueue();
        
        // Don't extend over jump destinations.
        if (m_currentIndex.offset() == limit) {
            // Ordinarily we want to plant a jump. But refuse to do this if the block is
            // empty. This is a special case for inlining, which might otherwise create
            // some empty blocks in some cases. When parseBlock() returns with an empty
            // block, it will get repurposed instead of creating a new one. Note that this
            // logic relies on every bytecode resulting in one or more nodes, which would
            // be true anyway except for op_loop_hint, which emits a Phantom to force this
            // to be true.

            if (!m_currentBlock->isEmpty())
                addJumpTo(m_currentIndex.offset());
            return;
        }

        // Switch on the current bytecode opcode.
        const JSInstruction* currentInstruction = instructions.at(m_currentIndex).ptr();
        m_currentInstruction = currentInstruction; // Some methods want to use this, and we'd rather not thread it through calls.
        OpcodeID opcodeID = currentInstruction->opcodeID();

        VERBOSE_LOG("    parsing ", currentCodeOrigin(), ": ", opcodeID, "\n");
        
        if (m_graph.compilation()) [[unlikely]] {
            addToGraph(CountExecution, OpInfo(m_graph.compilation()->executionCounterFor(
                Profiler::OriginStack(*m_vm->m_perBytecodeProfiler, m_codeBlock, currentCodeOrigin()))));
        }
        
        switch (opcodeID) {

        // === Function entry opcodes ===

        case op_enter: {
            Node* undefined = addToGraph(JSConstant, OpInfo(m_constantUndefined));
            // Initialize all locals to undefined.
            for (unsigned i = 0; i < m_inlineStackTop->m_codeBlock->numVars(); ++i)
                set(virtualRegisterForLocal(i), undefined, ImmediateNakedSet);

            if (codeBlock->hasTailCalls()) {
                m_inlineStackTop->m_entryBlockForRecursiveTailCall = allocateUntargetableBlock();
                addToGraph(Jump, OpInfo(m_inlineStackTop->m_entryBlockForRecursiveTailCall));
                m_currentBlock = m_inlineStackTop->m_entryBlockForRecursiveTailCall;
            }

            if (m_inlineStackTop->m_codeBlock->codeType() == EvalCode) {
                Node* callee = get(VirtualRegister(CallFrameSlot::callee));
                Node* result = addToGraph(GetEvalScope, callee);
                set(codeBlock->scopeRegister(), result);
            } else
                handleGetScope(codeBlock->scopeRegister());

            // Normally we wouldn't be allowed to exit here, but in this case we'd
            // only be re-initializing the locals and resetting the scope register
            emitExitOK();

            handleCheckTraps();

            NEXT_OPCODE(op_enter);
        }
            
        case op_to_this: {
            auto bytecode = currentInstruction->as<OpToThis>();
            Node* op1 = get(VirtualRegister(bytecode.m_srcDst));
            auto& metadata = bytecode.metadata(codeBlock);
            StructureID cachedStructureID = metadata.m_cachedStructureID;
            Structure* cachedStructure = nullptr;
            if (cachedStructureID)
                cachedStructure = cachedStructureID.decode();
            if (metadata.m_toThisStatus != ToThisOK
                || !cachedStructure
                || !cachedStructure->classInfoForCells()->isSubClassOf(JSObject::info())
                || cachedStructure->classInfoForCells()->isSubClassOf(JSScope::info())
                || m_inlineStackTop->m_exitProfile.hasExitSite(m_currentIndex, BadCache)
                || (op1->op() == GetLocal && op1->variableAccessData()->structureCheckHoistingFailed())) {
                set(bytecode.m_srcDst, addToGraph(ToThis, OpInfo(bytecode.m_ecmaMode), OpInfo(getPrediction()), op1));
            } else {
                addToGraph(
                    CheckStructure,
                    OpInfo(m_graph.addStructureSet(cachedStructure)),
                    op1);
            }
            NEXT_OPCODE(op_to_this);
        }

        case op_create_this: {
            auto bytecode = currentInstruction->as<OpCreateThis>();
            Node* callee = get(VirtualRegister(bytecode.m_callee));

            JSFunction* function = callee->dynamicCastConstant<JSFunction*>();
            if (!function) {
                JSCell* cachedFunction = bytecode.metadata(codeBlock).m_cachedCallee.unvalidatedGet();
                if (cachedFunction
                    && cachedFunction != JSCell::seenMultipleCalleeObjects()
                    && !m_inlineStackTop->m_exitProfile.hasExitSite(m_currentIndex, BadConstantValue)) {
                    ASSERT(cachedFunction->inherits<JSFunction>());

                    FrozenValue* frozen = m_graph.freeze(cachedFunction);
                    addToGraph(CheckIsConstant, OpInfo(frozen), callee);

                    function = static_cast<JSFunction*>(cachedFunction);
                }
            }

            bool alreadyEmitted = false;
            if (function) {
                if (FunctionRareData* rareData = function->rareData()) {
                    JSGlobalObject* globalObject = m_graph.globalObjectFor(currentNodeOrigin().semantic);
                    if (rareData->allocationProfileWatchpointSet().isStillValid() && globalObject->structureCacheClearedWatchpointSet().isStillValid()) {
                        Structure* structure = rareData->objectAllocationStructure();
                        JSObject* prototype = rareData->objectAllocationPrototype();
                        if (structure
                            && (structure->hasMonoProto() || prototype)) {

                            m_graph.freeze(rareData);
                            m_graph.watchpoints().addLazily(rareData->allocationProfileWatchpointSet());
                            m_graph.freeze(globalObject);
                            m_graph.watchpoints().addLazily(globalObject->structureCacheClearedWatchpointSet());
                            
                            Node* object = addToGraph(NewObject, OpInfo(m_graph.registerStructure(structure)));
                            if (structure->hasPolyProto()) {
                                StorageAccessData* data = m_graph.m_storageAccessData.add();
                                data->offset = knownPolyProtoOffset;
                                data->identifierNumber = m_graph.identifiers().ensure(m_graph.m_vm.propertyNames->builtinNames().polyProtoName().impl());
                                ASSERT(isInlineOffset(knownPolyProtoOffset));
                                addToGraph(PutByOffset, OpInfo(data), Edge(object, KnownStorageUse), Edge(object), Edge(weakJSConstant(prototype)));
                            }
                            set(VirtualRegister(bytecode.m_dst), object);
                            // The callee is still live up to this point.
                            addToGraph(Phantom, callee);
                            alreadyEmitted = true;
                        }
                    }
                }
            }
            if (!alreadyEmitted) {
                set(VirtualRegister(bytecode.m_dst),
                    addToGraph(CreateThis, OpInfo(bytecode.m_inlineCapacity), callee));
            }
            NEXT_OPCODE(op_create_this);
        }

        case op_create_promise: {
            JSGlobalObject* globalObject = m_graph.globalObjectFor(currentNodeOrigin().semantic);
            auto bytecode = currentInstruction->as<OpCreatePromise>();
            Node* callee = get(VirtualRegister(bytecode.m_callee));

            bool alreadyEmitted = false;

            {
                // Attempt to convert to NewPromise first in easy case.
                JSPromiseConstructor* promiseConstructor = callee->dynamicCastConstant<JSPromiseConstructor*>();
                if (promiseConstructor == globalObject->promiseConstructor()) {
                    JSCell* cachedFunction = bytecode.metadata(codeBlock).m_cachedCallee.unvalidatedGet();
                    if (cachedFunction
                        && cachedFunction != JSCell::seenMultipleCalleeObjects()
                        && !m_inlineStackTop->m_exitProfile.hasExitSite(m_currentIndex, BadConstantValue)
                        && cachedFunction == globalObject->promiseConstructor()) {
                        FrozenValue* frozen = m_graph.freeze(cachedFunction);
                        addToGraph(CheckIsConstant, OpInfo(frozen), callee);

                        promiseConstructor = uncheckedDowncast<JSPromiseConstructor>(cachedFunction);
                    }
                }
                if (promiseConstructor) {
                    addToGraph(Phantom, callee);
                    Node* promise = addToGraph(NewPromise, OpInfo(m_graph.registerStructure(globalObject->promiseStructure())));
                    set(VirtualRegister(bytecode.m_dst), promise);
                    alreadyEmitted = true;
                }
            }

            // Derived function case.
            if (!alreadyEmitted) {
                JSFunction* function = callee->dynamicCastConstant<JSFunction*>();
                if (!function) {
                    JSCell* cachedFunction = bytecode.metadata(codeBlock).m_cachedCallee.unvalidatedGet();
                    if (cachedFunction
                        && cachedFunction != JSCell::seenMultipleCalleeObjects()
                        && !m_inlineStackTop->m_exitProfile.hasExitSite(m_currentIndex, BadConstantValue)) {
                        ASSERT(cachedFunction->inherits<JSFunction>());

                        FrozenValue* frozen = m_graph.freeze(cachedFunction);
                        addToGraph(CheckIsConstant, OpInfo(frozen), callee);

                        function = static_cast<JSFunction*>(cachedFunction);
                    }
                }

                if (function) {
                    if (FunctionRareData* rareData = function->rareData()) {
                        if (rareData->allocationProfileWatchpointSet().isStillValid() && globalObject->structureCacheClearedWatchpointSet().isStillValid()) {
                            Structure* structure = rareData->internalFunctionAllocationStructure();
                            if (structure
                                && structure->classInfoForCells() == JSPromise::info()
                                && structure->realm() == globalObject) {
                                m_graph.freeze(rareData);
                                m_graph.watchpoints().addLazily(rareData->allocationProfileWatchpointSet());
                                m_graph.freeze(globalObject);
                                m_graph.watchpoints().addLazily(globalObject->structureCacheClearedWatchpointSet());

                                Node* promise = addToGraph(NewPromise, OpInfo(m_graph.registerStructure(structure)));
                                set(VirtualRegister(bytecode.m_dst), promise);
                                // The callee is still live up to this point.
                                addToGraph(Phantom, callee);
                                alreadyEmitted = true;
                            }
                        }
                    }
                }
                if (!alreadyEmitted)
                    set(VirtualRegister(bytecode.m_dst), addToGraph(CreatePromise, OpInfo(), OpInfo(), callee));
            }
            NEXT_OPCODE(op_create_promise);
        }

        case op_create_generator: {
            handleCreateInternalFieldObject(JSGenerator::info(), CreateGenerator, NewInternalFieldObject, currentInstruction->as<OpCreateGenerator>());
            NEXT_OPCODE(op_create_generator);
        }

        case op_create_async_generator: {
            handleCreateInternalFieldObject(JSAsyncGenerator::info(), CreateAsyncGenerator, NewInternalFieldObject, currentInstruction->as<OpCreateAsyncGenerator>());
            NEXT_OPCODE(op_create_async_generator);
        }

        case op_new_object: {
            auto bytecode = currentInstruction->as<OpNewObject>();
            set(bytecode.m_dst,
                addToGraph(NewObject,
                    OpInfo(m_graph.registerStructure(bytecode.metadata(codeBlock).m_objectAllocationProfile.structure()))));
            NEXT_OPCODE(op_new_object);
        }

        case op_new_promise: {
            auto bytecode = currentInstruction->as<OpNewPromise>();
            JSGlobalObject* globalObject = m_graph.globalObjectFor(currentNodeOrigin().semantic);
            Node* promise = addToGraph(NewPromise, OpInfo(m_graph.registerStructure(globalObject->promiseStructure())));
            set(bytecode.m_dst, promise);
            NEXT_OPCODE(op_new_promise);
        }

        case op_new_async_function_generator: {
            auto bytecode = currentInstruction->as<OpNewAsyncFunctionGenerator>();
            JSGlobalObject* globalObject = m_graph.globalObjectFor(currentNodeOrigin().semantic);
            set(bytecode.m_dst, addToGraph(NewInternalFieldObject, OpInfo(m_graph.registerStructure(globalObject->asyncFunctionGeneratorStructure())), OpInfo(bytecode.m_numberOfFrameSlots)));
            NEXT_OPCODE(op_new_async_function_generator);
        }

        case op_new_array: {
            auto bytecode = currentInstruction->as<OpNewArray>();
            int startOperand = bytecode.m_argv.offset();
            int numOperands = bytecode.m_argc;
            ArrayAllocationProfile& profile = bytecode.metadata(codeBlock).m_arrayAllocationProfile;
            for (int operandIdx = startOperand; operandIdx > startOperand - numOperands; --operandIdx)
                addVarArgChild(get(VirtualRegister(operandIdx)));
            unsigned vectorLengthHint = std::max<unsigned>(profile.vectorLengthHintConcurrently(), numOperands);
            IndexingType indexingType = profile.selectIndexingTypeConcurrently();

            // If it is an empty array and there is larger vectorLengthHint, it is very likely that this array will be extended later and just initially starting with an empty array.
            // Let's use non CoW array in this case.
            if (!numOperands && vectorLengthHint && isCopyOnWrite(indexingType)) {
                switch (indexingType) {
                case CopyOnWriteArrayWithInt32:
                    indexingType = ArrayWithInt32;
                    break;
                case CopyOnWriteArrayWithDouble:
                    indexingType = ArrayWithDouble;
                    break;
                case CopyOnWriteArrayWithContiguous:
                    indexingType = ArrayWithContiguous;
                    break;
                }
            }
            set(bytecode.m_dst, addToGraph(Node::VarArg, NewArray, OpInfo(indexingType), OpInfo(vectorLengthHint)));
            NEXT_OPCODE(op_new_array);
        }

        case op_new_array_with_spread: {
            auto bytecode = currentInstruction->as<OpNewArrayWithSpread>();
            int startOperand = bytecode.m_argv.offset();
            int numOperands = bytecode.m_argc;
            const BitVector& bitVector = m_inlineStackTop->m_profiledBlock->unlinkedCodeBlock()->bitVector(bytecode.m_bitVector);
            for (int operandIdx = startOperand; operandIdx > startOperand - numOperands; --operandIdx)
                addVarArgChild(get(VirtualRegister(operandIdx)));

            BitVector* copy = m_graph.m_bitVectors.add(bitVector);
            ASSERT(*copy == bitVector);

            set(bytecode.m_dst,
                addToGraph(Node::VarArg, NewArrayWithSpread, OpInfo(copy)));
            NEXT_OPCODE(op_new_array_with_spread);
        }

        case op_spread: {
            auto bytecode = currentInstruction->as<OpSpread>();
            set(bytecode.m_dst,
                addToGraph(Spread, get(bytecode.m_argument)));
            NEXT_OPCODE(op_spread);
        }
            
        case op_new_array_with_size: {
            auto bytecode = currentInstruction->as<OpNewArrayWithSize>();
            ArrayAllocationProfile& profile = bytecode.metadata(codeBlock).m_arrayAllocationProfile;
            set(bytecode.m_dst, addToGraph(NewArrayWithSize, OpInfo(profile.selectIndexingTypeConcurrently()), OpInfo(profile.vectorLengthHintConcurrently()), get(bytecode.m_length)));
            NEXT_OPCODE(op_new_array_with_size);
        }

        case op_new_array_with_species: {
            auto bytecode = currentInstruction->as<OpNewArrayWithSpecies>();
            SpeculatedType prediction = getPrediction();
            auto& metadata = bytecode.metadata(codeBlock);
            ArrayAllocationProfile& profile = metadata.m_arrayAllocationProfile;
            ArrayMode arrayMode = getArrayMode(metadata.m_arrayProfile, Array::Read);
            NewArrayWithSpeciesData data { };
            data.arrayMode = arrayMode.asWord();
            data.indexingMode = profile.selectIndexingTypeConcurrently();
            data.vectorLengthHint = profile.vectorLengthHintConcurrently();
            set(bytecode.m_dst, addToGraph(NewArrayWithSpecies, OpInfo(data.asQuadWord), OpInfo(prediction), Edge(get(bytecode.m_length)), Edge(get(bytecode.m_array), KnownCellUse)));
            NEXT_OPCODE(op_new_array_with_species);
        }

        case op_new_array_buffer: {
            auto bytecode = currentInstruction->as<OpNewArrayBuffer>();
            // Unfortunately, we can't allocate a new JSCellButterfly if the profile tells us new information because we
            // cannot allocate from compilation threads.
            FrozenValue* frozen = get(VirtualRegister(bytecode.m_immutableButterfly))->constant();
            WTF::dependentLoadLoadFence();

            JSCellButterfly* immutableButterfly = frozen->cast<JSCellButterfly*>();
            NewArrayBufferData data { };
            unsigned vectorLengthHint = immutableButterfly->toButterfly()->vectorLength();

            // If it is an empty array and there is larger vectorLengthHint, it is very likely that this array will be extended later and just initially starting with an empty array.
            // Let's use non CoW array in this case.
            if (!immutableButterfly->length() && vectorLengthHint) {
                IndexingType indexingType = immutableButterfly->indexingType();
                switch (indexingType) {
                case CopyOnWriteArrayWithInt32:
                    indexingType = ArrayWithInt32;
                    break;
                case CopyOnWriteArrayWithDouble:
                    indexingType = ArrayWithDouble;
                    break;
                case CopyOnWriteArrayWithContiguous:
                    indexingType = ArrayWithContiguous;
                    break;
                default:
                    RELEASE_ASSERT_NOT_REACHED_WITH_MESSAGE("immutableButterfly indexing type should be CoW");
                    break;
                }
                set(bytecode.m_dst, addToGraph(Node::VarArg, NewArray, OpInfo(indexingType), OpInfo(vectorLengthHint)));
                NEXT_OPCODE(op_new_array_buffer);
            }

            data.indexingMode = immutableButterfly->indexingMode();
            data.vectorLengthHint = vectorLengthHint;
            set(VirtualRegister(bytecode.m_dst), addToGraph(NewArrayBuffer, OpInfo(frozen), OpInfo(data.asQuadWord)));
            NEXT_OPCODE(op_new_array_buffer);
        }
            
        case op_new_reg_exp: {
            auto bytecode = currentInstruction->as<OpNewRegExp>();
            ASSERT(bytecode.m_regexp.isConstant());
            FrozenValue* frozenRegExp = m_graph.freezeStrong(m_inlineStackTop->m_codeBlock->getConstant(bytecode.m_regexp));
            set(bytecode.m_dst, addToGraph(NewRegExp, OpInfo(frozenRegExp), jsConstant(jsNumber(0))));
            NEXT_OPCODE(op_new_reg_exp);
        }

        case op_new_reg_exp_shared: {
            auto bytecode = currentInstruction->as<OpNewRegExpShared>();
            ASSERT(bytecode.m_regexp.isConstant());
            CodeBlock* codeBlock = m_inlineStackTop->m_codeBlock;
            JSGlobalObject* globalObject = codeBlock->globalObjectFor(currentCodeOrigin());
            JSCell* sharedObject = nullptr;
            if (Options::useSharedRegExpLiteralObjects() && !m_graph.m_plan.isUnlinked() && RegExpObject::canShareLiteralAsReceiver(globalObject, bytecode.m_forTest)) {
                ConcurrentJSLocker locker(m_inlineStackTop->m_profiledBlock->m_lock);
                sharedObject = bytecode.metadata(codeBlock).m_cachedObject.get();
                if (sharedObject && !uncheckedDowncast<RegExpObject>(sharedObject)->isSharedLiteralInInitialState(globalObject->regExpStructure(), uncheckedDowncast<RegExp>(codeBlock->getConstant(bytecode.m_regexp))))
                    sharedObject = nullptr;
            }
            if (sharedObject) {
                // The lower tiers already made this site's object, and the code block keeps it. It stands for a new one each time for as long
                // as the receiver of this call cannot reach anything but the original builtins.
                m_graph.watchpoints().addLazily(globalObject->regExpPrimordialPropertiesWatchpointSet());
                if (bytecode.m_forTest)
                    m_graph.watchpoints().addLazily(globalObject->regExpPrototypeTestWatchpointSet());
                set(bytecode.m_dst, weakJSConstant(sharedObject));
                NEXT_OPCODE(op_new_reg_exp_shared);
            }
            FrozenValue* frozenRegExp = m_graph.freezeStrong(codeBlock->getConstant(bytecode.m_regexp));
            set(bytecode.m_dst, addToGraph(NewRegExp, OpInfo(frozenRegExp), jsConstant(jsNumber(0))));
            NEXT_OPCODE(op_new_reg_exp_shared);
        }

        case op_create_rest: {
            auto bytecode = currentInstruction->as<OpCreateRest>();
            noticeArgumentsUse();
            set(bytecode.m_dst, addToGraph(CreateRest, OpInfo(bytecode.m_numParametersToSkip)));
            NEXT_OPCODE(op_create_rest);
        }
            
        // === Bitwise operations ===

        case op_bitnot: {
            auto bytecode = currentInstruction->as<OpBitnot>();
            Node* op1 = get(bytecode.m_operand);
            if (op1->hasNumberOrAnyIntResult())
                set(bytecode.m_dst, makeSafe(addToGraph(ArithBitNot, op1)));
            else
                set(bytecode.m_dst, makeSafe(addToGraph(ValueBitNot, op1)));
            NEXT_OPCODE(op_bitnot);
        }

        case op_bitand: {
            auto bytecode = currentInstruction->as<OpBitand>();
            Node* op1 = get(bytecode.m_lhs);
            Node* op2 = get(bytecode.m_rhs);
            if (op1->hasNumberOrAnyIntResult() && op2->hasNumberOrAnyIntResult())
                set(bytecode.m_dst, makeSafe(addToGraph(ArithBitAnd, op1, op2)));
            else
                set(bytecode.m_dst, makeSafe(addToGraph(ValueBitAnd, op1, op2)));
            NEXT_OPCODE(op_bitand);
        }

        case op_bitor: {
            auto bytecode = currentInstruction->as<OpBitor>();
            Node* op1 = get(bytecode.m_lhs);
            Node* op2 = get(bytecode.m_rhs);
            if (op1->hasNumberOrAnyIntResult() && op2->hasNumberOrAnyIntResult())
                set(bytecode.m_dst, makeSafe(addToGraph(ArithBitOr, op1, op2)));
            else
                set(bytecode.m_dst, makeSafe(addToGraph(ValueBitOr, op1, op2)));
            NEXT_OPCODE(op_bitor);
        }

        case op_bitxor: {
            auto bytecode = currentInstruction->as<OpBitxor>();
            Node* op1 = get(bytecode.m_lhs);
            Node* op2 = get(bytecode.m_rhs);
            if (op1->hasNumberOrAnyIntResult() && op2->hasNumberOrAnyIntResult())
                set(bytecode.m_dst, makeSafe(addToGraph(ArithBitXor, op1, op2)));
            else
                set(bytecode.m_dst, makeSafe(addToGraph(ValueBitXor, op1, op2)));
            NEXT_OPCODE(op_bitxor);
        }

        case op_rshift: {
            auto bytecode = currentInstruction->as<OpRshift>();
            Node* op1 = get(bytecode.m_lhs);
            Node* op2 = get(bytecode.m_rhs);
            if (op1->hasNumberOrAnyIntResult() && op2->hasNumberOrAnyIntResult())
                set(bytecode.m_dst, makeSafe(addToGraph(ArithBitRShift, op1, op2)));
            else
                set(bytecode.m_dst, makeSafe(addToGraph(ValueBitRShift, op1, op2)));
            NEXT_OPCODE(op_rshift);
        }

        case op_lshift: {
            auto bytecode = currentInstruction->as<OpLshift>();
            Node* op1 = get(bytecode.m_lhs);
            Node* op2 = get(bytecode.m_rhs);
            if (op1->hasNumberOrAnyIntResult() && op2->hasNumberOrAnyIntResult())
                set(bytecode.m_dst, makeSafe(addToGraph(ArithBitLShift, op1, op2)));
            else
                set(bytecode.m_dst, makeSafe(addToGraph(ValueBitLShift, op1, op2)));
            NEXT_OPCODE(op_lshift);
        }

        case op_urshift: {
            auto bytecode = currentInstruction->as<OpUrshift>();
            Node* op1 = get(bytecode.m_lhs);
            Node* op2 = get(bytecode.m_rhs);
            if (op1->hasNumberOrAnyIntResult() && op2->hasNumberOrAnyIntResult())
                set(bytecode.m_dst, makeSafe(addToGraph(ArithBitURShift, op1, op2)));
            else
                set(bytecode.m_dst, makeSafe(addToGraph(ValueBitURShift, op1, op2)));
            NEXT_OPCODE(op_urshift);
        }
            
        case op_unsigned: {
            auto bytecode = currentInstruction->as<OpUnsigned>();
            set(bytecode.m_dst, makeSafe(addToGraph(UInt32ToNumber, get(bytecode.m_operand))));
            NEXT_OPCODE(op_unsigned);
        }

        // === Increment/Decrement opcodes ===

        case op_inc: {
            auto bytecode = currentInstruction->as<OpInc>();
            Node* op = get(bytecode.m_srcDst);
            // FIXME: we can replace the Inc by either ArithAdd with m_constantOne or ArithAdd with the equivalent BigInt in many cases.
            // For now we only do so in DFGFixupPhase.
            // We could probably do it earlier in some cases, but it is not clearly worth the trouble.
            set(bytecode.m_srcDst, makeSafe(addToGraph(Inc, op)));
            NEXT_OPCODE(op_inc);
        }

        case op_dec: {
            auto bytecode = currentInstruction->as<OpDec>();
            Node* op = get(bytecode.m_srcDst);
            // FIXME: we can replace the Inc by either ArithSub with m_constantOne or ArithSub with the equivalent BigInt in many cases.
            // For now we only do so in DFGFixupPhase.
            // We could probably do it earlier in some cases, but it is not clearly worth the trouble.
            set(bytecode.m_srcDst, makeSafe(addToGraph(Dec, op)));
            NEXT_OPCODE(op_dec);
        }

        // === Arithmetic operations ===

        case op_add: {
            auto bytecode = currentInstruction->as<OpAdd>();
            Node* op1 = get(bytecode.m_lhs);
            Node* op2 = get(bytecode.m_rhs);
            if (op1->hasNumberResult() && op2->hasNumberResult())
                set(bytecode.m_dst, makeSafe(addToGraph(ArithAdd, op1, op2)));
            else
                set(bytecode.m_dst, makeSafe(addToGraph(ValueAdd, op1, op2)));
            NEXT_OPCODE(op_add);
        }

        case op_sub: {
            auto bytecode = currentInstruction->as<OpSub>();
            Node* op1 = get(bytecode.m_lhs);
            Node* op2 = get(bytecode.m_rhs);
            if (op1->hasNumberResult() && op2->hasNumberResult())
                set(bytecode.m_dst, makeSafe(addToGraph(ArithSub, op1, op2)));
            else
                set(bytecode.m_dst, makeSafe(addToGraph(ValueSub, op1, op2)));
            NEXT_OPCODE(op_sub);
        }

        case op_negate: {
            auto bytecode = currentInstruction->as<OpNegate>();
            Node* op1 = get(bytecode.m_operand);
            if (op1->hasNumberResult())
                set(bytecode.m_dst, makeSafe(addToGraph(ArithNegate, op1)));
            else
                set(bytecode.m_dst, makeSafe(addToGraph(ValueNegate, op1)));
            NEXT_OPCODE(op_negate);
        }

        case op_mul: {
            // Multiply requires that the inputs are not truncated, unfortunately.
            auto bytecode = currentInstruction->as<OpMul>();
            Node* op1 = get(bytecode.m_lhs);
            Node* op2 = get(bytecode.m_rhs);
            if (op1->hasNumberResult() && op2->hasNumberResult())
                set(bytecode.m_dst, makeSafe(addToGraph(ArithMul, op1, op2)));
            else
                set(bytecode.m_dst, makeSafe(addToGraph(ValueMul, op1, op2)));
            NEXT_OPCODE(op_mul);
        }

        case op_mod: {
            auto bytecode = currentInstruction->as<OpMod>();
            Node* op1 = get(bytecode.m_lhs);
            Node* op2 = get(bytecode.m_rhs);
            if (op1->hasNumberResult() && op2->hasNumberResult())
                set(bytecode.m_dst, makeSafe(addToGraph(ArithMod, op1, op2)));
            else
                set(bytecode.m_dst, makeSafe(addToGraph(ValueMod, op1, op2)));
            NEXT_OPCODE(op_mod);
        }

        case op_pow: {
            auto bytecode = currentInstruction->as<OpPow>();
            Node* op1 = get(bytecode.m_lhs);
            Node* op2 = get(bytecode.m_rhs);
            if (op1->hasNumberOrAnyIntResult() && op2->hasNumberOrAnyIntResult())
                set(bytecode.m_dst, addToGraph(ArithPow, op1, op2));
            else
                set(bytecode.m_dst, addToGraph(ValuePow, op1, op2));
            NEXT_OPCODE(op_pow);
        }

        case op_div: {
            auto bytecode = currentInstruction->as<OpDiv>();
            Node* op1 = get(bytecode.m_lhs);
            Node* op2 = get(bytecode.m_rhs);
            if (op1->hasNumberResult() && op2->hasNumberResult())
                set(bytecode.m_dst, makeDivSafe(addToGraph(ArithDiv, op1, op2)));
            else
                set(bytecode.m_dst, makeDivSafe(addToGraph(ValueDiv, op1, op2)));
            NEXT_OPCODE(op_div);
        }

        // === Misc operations ===

        case op_debug: {
            // This is a nop in the DFG/FTL because when we set a breakpoint in the debugger,
            // we will jettison all optimized CodeBlocks that contains the breakpoint.
            addToGraph(Check); // We add a nop here so that basic block linking doesn't break.
            NEXT_OPCODE(op_debug);
        }

        case op_mov: {
            auto bytecode = currentInstruction->as<OpMov>();
            Node* op = get(bytecode.m_src);
            set(bytecode.m_dst, op);
            NEXT_OPCODE(op_mov);
        }

        case op_check_tdz: {
            auto bytecode = currentInstruction->as<OpCheckTdz>();
            addToGraph(CheckNotEmpty, get(bytecode.m_targetVirtualRegister));
            NEXT_OPCODE(op_check_tdz);
        }

        case op_identity_with_profile: {
            auto bytecode = currentInstruction->as<OpIdentityWithProfile>();
            Node* srcDst = get(bytecode.m_srcDst);
            SpeculatedType speculation = static_cast<SpeculatedType>(bytecode.m_topProfile) << 32 | static_cast<SpeculatedType>(bytecode.m_bottomProfile);
            set(bytecode.m_srcDst, addToGraph(IdentityWithProfile, OpInfo(speculation), srcDst));
            NEXT_OPCODE(op_identity_with_profile);
        }

        case op_instanceof: {
            auto bytecode = currentInstruction->as<OpInstanceof>();

            // If a jtrue / jfalse on the result follows, each arm branches by itself instead of
            // joining at a boolean Phi, so an arm whose result is or folds to a constant keeps it.
            auto fusedBranch = findFusedBranch(bytecode.m_dst, nextOpcodeIndex(), limit);

            BytecodeIndex startIndex = m_currentIndex;
            BytecodeIndex itermediateIndex = m_currentIndex;
            BasicBlock* constructorIsObjectBlock = allocateUntargetableBlock();
            BasicBlock* constructorIsNotObjectBlock = allocateUntargetableBlock();
            BasicBlock* valueIsObjectBlock = allocateUntargetableBlock();
            BasicBlock* valueIsNotObjectBlock = allocateUntargetableBlock();
            BasicBlock* isCustomBlock = allocateUntargetableBlock();
            BasicBlock* isNotCustomBlock = allocateUntargetableBlock();
            BasicBlock* continuation = fusedBranch ? nullptr : allocateUntargetableBlock();

            auto finishArm = [&] {
                m_currentIndex = nextOpcodeIndex();
                m_exitOK = true;
                processSetLocalQueue();

                if (!fusedBranch) {
                    addToGraph(Jump, OpInfo(continuation));
                    return;
                }
                addFusedBranch(*fusedBranch, get(bytecode.m_dst));
            };

            // 1. Get hasInstance
            // 1.1 Check whether the constructor is an object.
            BranchData* branchData = m_graph.m_branchData.add();
            branchData->taken = BranchTarget(constructorIsObjectBlock);
            branchData->notTaken = BranchTarget(constructorIsNotObjectBlock);
            addToGraph(Branch, OpInfo(branchData), addToGraph(IsObject, get(bytecode.m_constructor)));

            {
                m_currentBlock = constructorIsNotObjectBlock;
                clearCaches();
                keepUsesOfCurrentInstructionAlive(currentInstruction, m_currentIndex.checkpoint());

                LazyJSValue errorString = LazyJSValue::newString(m_graph, "Right hand side of instanceof is not an object"_s);
                OpInfo info = OpInfo(m_graph.m_lazyJSValues.add(errorString));
                Node* errorMessage = addToGraph(LazyJSConstant, info);
                addToGraph(ThrowStaticError, OpInfo(ErrorType::TypeError), errorMessage);
                flushForTerminal();
            }

            {
                m_currentBlock = constructorIsObjectBlock;
                clearCaches();
                keepUsesOfCurrentInstructionAlive(currentInstruction, m_currentIndex.checkpoint());

                // 1.2 Get hasInstance from the constructor.
                GetByStatus getByStatus = GetByStatus::computeFor(
                    m_inlineStackTop->m_profiledBlock,
                    m_inlineStackTop->m_baselineMap, m_icContextStack,
                    currentCodeOrigin());

                SpeculatedType prediction = getPrediction();
                auto* hasInstanceImpl = m_vm->propertyNames->hasInstanceSymbol.impl();
                unsigned identifierNumber = m_graph.identifiers().ensure(hasInstanceImpl);

                handleGetById(bytecode.m_hasInstanceOrPrototype, prediction, get(bytecode.m_constructor), CacheableIdentifier::createFromImmortalIdentifier(hasInstanceImpl), identifierNumber, getByStatus, AccessType::GetById, nextCheckpoint());
                itermediateIndex = progressToNextCheckpoint();

                // 2. Get Prototype
                // 2.1 Check whether the constructor has a custom hasInstance.
                BranchData* branchData = m_graph.m_branchData.add();
                branchData->taken = BranchTarget(isCustomBlock);
                branchData->notTaken = BranchTarget(isNotCustomBlock);
                JSFunction* defaultHasInstanceSymbolFunction = m_inlineStackTop->m_codeBlock->globalObjectFor(currentCodeOrigin())->functionProtoHasInstanceSymbolFunction();
                Node* overridesHasInstance = addToGraph(OverridesHasInstance, OpInfo(m_graph.freeze(defaultHasInstanceSymbolFunction)), get(bytecode.m_constructor), get(bytecode.m_hasInstanceOrPrototype));
                addToGraph(Branch, OpInfo(branchData), overridesHasInstance);
            }

            {
                m_currentBlock = isCustomBlock;
                clearCaches();
                keepUsesOfCurrentInstructionAlive(currentInstruction, m_currentIndex.checkpoint());

                set(bytecode.m_dst, addToGraph(InstanceOfCustom, get(bytecode.m_value), get(bytecode.m_constructor), get(bytecode.m_hasInstanceOrPrototype)));

                finishArm();
            }

            m_currentIndex = itermediateIndex;

            {
                m_currentBlock = isNotCustomBlock;
                clearCaches();
                keepUsesOfCurrentInstructionAlive(currentInstruction, m_currentIndex.checkpoint());

                // 2.2 Check whether the value is an object.
                BranchData* branchData = m_graph.m_branchData.add();
                branchData->taken = BranchTarget(valueIsObjectBlock);
                branchData->notTaken = BranchTarget(valueIsNotObjectBlock);
                addToGraph(Branch, OpInfo(branchData), addToGraph(IsObject, get(bytecode.m_value)));
            }

            {
                m_currentBlock = valueIsNotObjectBlock;
                clearCaches();
                keepUsesOfCurrentInstructionAlive(currentInstruction, m_currentIndex.checkpoint());

                set(bytecode.m_dst, jsConstant(jsBoolean(false)));

                finishArm();
            }

            m_currentIndex = itermediateIndex;

            {
                m_currentBlock = valueIsObjectBlock;
                clearCaches();
                keepUsesOfCurrentInstructionAlive(currentInstruction, m_currentIndex.checkpoint());

                // 2.3 Get prototype from the constructor.
                GetByStatus getByStatus = GetByStatus::computeFor(
                    m_inlineStackTop->m_profiledBlock,
                    m_inlineStackTop->m_baselineMap, m_icContextStack,
                    currentCodeOrigin());

                SpeculatedType prediction = getPrediction();
                auto* prototypeImpl = m_vm->propertyNames->prototype.impl();
                unsigned identifierNumber = m_graph.identifiers().ensure(prototypeImpl);

                handleGetById(bytecode.m_hasInstanceOrPrototype, prediction, get(bytecode.m_constructor), CacheableIdentifier::createFromImmortalIdentifier(prototypeImpl), identifierNumber, getByStatus, AccessType::GetById, nextCheckpoint());
                progressToNextCheckpoint();

                // 3. Do value instanceof prototype.
                InstanceOfStatus status = InstanceOfStatus::computeFor(m_inlineStackTop->m_profiledBlock, m_inlineStackTop->m_baselineMap, m_currentIndex);

                Node* value = get(bytecode.m_value);
                Node* prototype = get(bytecode.m_hasInstanceOrPrototype);

                ([&]() ALWAYS_INLINE_LAMBDA {
                    // Only inline it if it's Simple with a commonPrototype; bottom/top or variable
                    // prototypes both get handled by the IC. This makes sense for bottom (unprofiled)
                    // instanceof ICs because the profit of this optimization is fairly low. So, in the
                    // absence of any information, it's better to avoid making this be the cause of a
                    // recompilation.
                    JSObject* commonPrototype = status.commonPrototype();
                    if (commonPrototype && Options::useAccessInlining()) {
                        addToGraph(CheckIsConstant, OpInfo(m_graph.freeze(commonPrototype)), prototype);

                        bool allOK = true;
                        MatchStructureData* data = m_graph.m_matchStructureData.add();
                        for (const InstanceOfVariant& variant : status.variants()) {
                            if (!check(variant.conditionSet())) {
                                allOK = false;
                                break;
                            }
                            for (Structure* structure : variant.structureSet()) {
                                MatchStructureVariant matchVariant;
                                matchVariant.structure = m_graph.registerStructure(structure);
                                matchVariant.result = variant.isHit();

                                data->variants.append(WTF::move(matchVariant));
                            }
                        }

                        if (allOK) {
                            Node* match = addToGraph(MatchStructure, OpInfo(data), value);
                            set(bytecode.m_dst, match);
                            return;
                        }
                    }

                    NodeType op = status.isMegamorphic() ? InstanceOfMegamorphic : InstanceOf;
                    if (m_inlineStackTop->m_exitProfile.hasExitSite(m_currentIndex, BadType))
                        op = InstanceOf;
                    set(bytecode.m_dst, addToGraph(op, value, prototype));
                })();

                finishArm();
            }

            if (fusedBranch) {
                m_currentIndex = BytecodeIndex(fusedBranch->fallThrough);
                m_exitOK = false;
                return;
            }

            m_currentIndex = startIndex;
            m_currentBlock = continuation;
            clearCaches();

            NEXT_OPCODE(op_instanceof);
        }

        case op_is_empty: {
            auto bytecode = currentInstruction->as<OpIsEmpty>();
            Node* value = get(bytecode.m_operand);
            set(bytecode.m_dst, addToGraph(IsEmpty, value));
            NEXT_OPCODE(op_is_empty);
        }
        case op_typeof_is_undefined: {
            auto bytecode = currentInstruction->as<OpTypeofIsUndefined>();
            Node* value = get(bytecode.m_operand);
            set(bytecode.m_dst, addToGraph(TypeOfIsUndefined, value));
            NEXT_OPCODE(op_is_undefined);
        }
        case op_typeof_is_object: {
            auto bytecode = currentInstruction->as<OpTypeofIsObject>();
            Node* value = get(bytecode.m_operand);
            set(bytecode.m_dst, addToGraph(TypeOfIsObject, value));
            NEXT_OPCODE(op_typeof_is_object);
        }
        case op_typeof_is_function: {
            auto bytecode = currentInstruction->as<OpTypeofIsFunction>();
            Node* value = get(bytecode.m_operand);
            set(bytecode.m_dst, addToGraph(TypeOfIsFunction, value));
            NEXT_OPCODE(op_typeof_is_function);
        }
        case op_is_undefined_or_null: {
            auto bytecode = currentInstruction->as<OpIsUndefinedOrNull>();
            Node* value = get(bytecode.m_operand);
            set(bytecode.m_dst, addToGraph(IsUndefinedOrNull, value));
            NEXT_OPCODE(op_is_undefined_or_null);
        }

        case op_is_boolean: {
            auto bytecode = currentInstruction->as<OpIsBoolean>();
            Node* value = get(bytecode.m_operand);
            set(bytecode.m_dst, addToGraph(IsBoolean, value));
            NEXT_OPCODE(op_is_boolean);
        }

        case op_is_number: {
            auto bytecode = currentInstruction->as<OpIsNumber>();
            Node* value = get(bytecode.m_operand);
            set(bytecode.m_dst, addToGraph(IsNumber, value));
            NEXT_OPCODE(op_is_number);
        }

        case op_is_cell_with_type: {
            auto bytecode = currentInstruction->as<OpIsCellWithType>();
            Node* value = get(bytecode.m_operand);
            set(bytecode.m_dst, addToGraph(IsCellWithType, OpInfo(JSTypeRange { bytecode.m_type, bytecode.m_type }), value));
            NEXT_OPCODE(op_is_cell_with_type);
        }

        case op_has_structure_with_flags: {
            auto bytecode = currentInstruction->as<OpHasStructureWithFlags>();
            Node* object = get(bytecode.m_operand);
            set(bytecode.m_dst, addToGraph(HasStructureWithFlags, OpInfo(bytecode.m_flags), object));
            NEXT_OPCODE(op_has_structure_with_flags);
        }

        case op_is_object: {
            auto bytecode = currentInstruction->as<OpIsObject>();
            Node* value = get(bytecode.m_operand);
            set(bytecode.m_dst, addToGraph(IsObject, value));
            NEXT_OPCODE(op_is_object);
        }

        case op_is_callable: {
            auto bytecode = currentInstruction->as<OpIsCallable>();
            Node* value = get(bytecode.m_operand);
            set(bytecode.m_dst, addToGraph(IsCallable, value));
            NEXT_OPCODE(op_is_callable);
        }

        case op_is_constructor: {
            auto bytecode = currentInstruction->as<OpIsConstructor>();
            Node* value = get(bytecode.m_operand);
            set(bytecode.m_dst, addToGraph(IsConstructor, value));
            NEXT_OPCODE(op_is_constructor);
        }

        case op_not: {
            auto bytecode = currentInstruction->as<OpNot>();
            Node* value = get(bytecode.m_operand);
            set(bytecode.m_dst, addToGraph(LogicalNot, value));
            NEXT_OPCODE(op_not);
        }
            
        case op_to_primitive: {
            auto bytecode = currentInstruction->as<OpToPrimitive>();
            Node* value = get(bytecode.m_src);
            set(bytecode.m_dst, addToGraph(ToPrimitive, value));
            NEXT_OPCODE(op_to_primitive);
        }

        case op_to_property_key: {
            auto bytecode = currentInstruction->as<OpToPropertyKey>();
            Node* value = get(bytecode.m_src);
            set(bytecode.m_dst, addToGraph(ToPropertyKey, value));
            NEXT_OPCODE(op_to_property_key);
        }

        case op_to_property_key_or_number: {
            auto bytecode = currentInstruction->as<OpToPropertyKeyOrNumber>();
            Node* value = get(bytecode.m_src);
            set(bytecode.m_dst, addToGraph(ToPropertyKeyOrNumber, value));
            NEXT_OPCODE(op_to_property_key_or_number);
        }

        case op_strcat: {
            auto bytecode = currentInstruction->as<OpStrcat>();
            int startOperand = bytecode.m_src.offset();
            int numOperands = bytecode.m_count;
            const unsigned maxArguments = 3;
            Node* operands[AdjacencyList::Size] = { };
            unsigned indexInOperands = 0;
            for (int operandIdx = 0; operandIdx < numOperands; ++operandIdx) {
                if (indexInOperands == maxArguments) {
                    operands[0] = addToGraph(StrCat, operands[0], operands[1], operands[2]);
                    for (unsigned i = 1; i < AdjacencyList::Size; ++i)
                        operands[i] = nullptr;
                    indexInOperands = 1;
                }
                
                ASSERT(indexInOperands < AdjacencyList::Size);
                ASSERT(indexInOperands < maxArguments);
                operands[indexInOperands++] = get(VirtualRegister(startOperand - operandIdx));
            }
            set(bytecode.m_dst, addToGraph(StrCat, operands[0], operands[1], operands[2]));
            NEXT_OPCODE(op_strcat);
        }

        case op_less: {
            auto bytecode = currentInstruction->as<OpLess>();
            Node* op1 = get(bytecode.m_lhs);
            Node* op2 = get(bytecode.m_rhs);
            set(bytecode.m_dst, addToGraph(CompareLess, op1, op2));
            NEXT_OPCODE(op_less);
        }

        case op_lesseq: {
            auto bytecode = currentInstruction->as<OpLesseq>();
            Node* op1 = get(bytecode.m_lhs);
            Node* op2 = get(bytecode.m_rhs);
            set(bytecode.m_dst, addToGraph(CompareLessEq, op1, op2));
            NEXT_OPCODE(op_lesseq);
        }

        case op_greater: {
            auto bytecode = currentInstruction->as<OpGreater>();
            Node* op1 = get(bytecode.m_lhs);
            Node* op2 = get(bytecode.m_rhs);
            set(bytecode.m_dst, addToGraph(CompareGreater, op1, op2));
            NEXT_OPCODE(op_greater);
        }

        case op_greatereq: {
            auto bytecode = currentInstruction->as<OpGreatereq>();
            Node* op1 = get(bytecode.m_lhs);
            Node* op2 = get(bytecode.m_rhs);
            set(bytecode.m_dst, addToGraph(CompareGreaterEq, op1, op2));
            NEXT_OPCODE(op_greatereq);
        }

        case op_below: {
            auto bytecode = currentInstruction->as<OpBelow>();
            Node* op1 = get(bytecode.m_lhs);
            Node* op2 = get(bytecode.m_rhs);
            set(bytecode.m_dst, addToGraph(CompareBelow, op1, op2));
            NEXT_OPCODE(op_below);
        }

        case op_beloweq: {
            auto bytecode = currentInstruction->as<OpBeloweq>();
            Node* op1 = get(bytecode.m_lhs);
            Node* op2 = get(bytecode.m_rhs);
            set(bytecode.m_dst, addToGraph(CompareBelowEq, op1, op2));
            NEXT_OPCODE(op_beloweq);
        }

        case op_eq: {
            auto bytecode = currentInstruction->as<OpEq>();
            Node* op1 = get(bytecode.m_lhs);
            Node* op2 = get(bytecode.m_rhs);
            set(bytecode.m_dst, addToGraph(CompareEq, op1, op2));
            NEXT_OPCODE(op_eq);
        }

        case op_eq_null: {
            auto bytecode = currentInstruction->as<OpEqNull>();
            Node* value = get(bytecode.m_operand);
            Node* nullConstant = addToGraph(JSConstant, OpInfo(m_constantNull));
            set(bytecode.m_dst, addToGraph(CompareEq, value, nullConstant));
            NEXT_OPCODE(op_eq_null);
        }

        case op_stricteq: {
            auto bytecode = currentInstruction->as<OpStricteq>();
            Node* op1 = get(bytecode.m_lhs);
            Node* op2 = get(bytecode.m_rhs);
            set(bytecode.m_dst, addToGraph(CompareStrictEq, op1, op2));
            NEXT_OPCODE(op_stricteq);
        }

        case op_neq: {
            auto bytecode = currentInstruction->as<OpNeq>();
            Node* op1 = get(bytecode.m_lhs);
            Node* op2 = get(bytecode.m_rhs);
            set(bytecode.m_dst, addToGraph(LogicalNot, addToGraph(CompareEq, op1, op2)));
            NEXT_OPCODE(op_neq);
        }

        case op_neq_null: {
            auto bytecode = currentInstruction->as<OpNeqNull>();
            Node* value = get(bytecode.m_operand);
            Node* nullConstant = addToGraph(JSConstant, OpInfo(m_constantNull));
            set(bytecode.m_dst, addToGraph(LogicalNot, addToGraph(CompareEq, value, nullConstant)));
            NEXT_OPCODE(op_neq_null);
        }

        case op_nstricteq: {
            auto bytecode = currentInstruction->as<OpNstricteq>();
            Node* op1 = get(bytecode.m_lhs);
            Node* op2 = get(bytecode.m_rhs);
            Node* invertedResult;
            invertedResult = addToGraph(CompareStrictEq, op1, op2);
            set(bytecode.m_dst, addToGraph(LogicalNot, invertedResult));
            NEXT_OPCODE(op_nstricteq);
        }

        // === Property access operations ===

        case op_get_by_val: {
            auto bytecode = currentInstruction->as<OpGetByVal>();
            SpeculatedType prediction = getPredictionWithoutOSRExit();

            Node* base = get(bytecode.m_base);
            Node* property = get(bytecode.m_property);
            GetByStatus getByStatus = GetByStatus::computeFor(m_inlineStackTop->m_profiledBlock, m_inlineStackTop->m_baselineMap, m_icContextStack, currentCodeOrigin());
            unsigned identifierNumber = 0;
            CacheableIdentifier identifier;

            if (auto* string = property->dynamicCastConstant<JSString*>()) {
                auto* impl = string->tryGetValueImpl();
                if (impl && impl->isAtom() && !parseIndex(*const_cast<StringImpl*>(impl))) {
                    auto* uid = static_cast<UniquedStringImpl*>(impl);
                    identifierNumber = m_graph.identifiers().ensure(uid);
                    m_graph.freezeStrong(string);
                    getByStatus.filterById(uid);
                }
            }

            if (!m_inlineStackTop->m_exitProfile.hasExitSite(m_currentIndex, BadIdent)
                && !m_inlineStackTop->m_exitProfile.hasExitSite(m_currentIndex, BadStringType)
                && !m_inlineStackTop->m_exitProfile.hasExitSite(m_currentIndex, BadType)
                && !m_inlineStackTop->m_exitProfile.hasExitSite(m_currentIndex, BadConstantValue)) {

                // FIXME: In the future, we should be able to do something like MultiGetByOffset in a multi identifier mode.
                // That way, we could both switch on multiple structures and multiple identifiers (or int 32 properties).
                // https://bugs.webkit.org/show_bug.cgi?id=204216
                identifier = getByStatus.singleIdentifier();
                if (identifier) {
                    UniquedStringImpl* uid = identifier.uid();
                    identifierNumber = m_graph.identifiers().ensure(identifier.uid());
                    if (identifier.isCell()) {
                        FrozenValue* frozen = m_graph.freezeStrong(identifier.cell());
                        if (identifier.isSymbolCell())
                            addToGraph(CheckIsConstant, OpInfo(frozen), property);
                        else
                            addToGraph(CheckIdent, OpInfo(uid), property);
                    } else
                        addToGraph(CheckIdent, OpInfo(uid), property);
                    handleGetById(bytecode.m_dst, prediction, base, identifier, identifierNumber, getByStatus, AccessType::GetById, nextOpcodeIndex());
                    NEXT_OPCODE(op_get_by_val);
                }
            }

            if (getByStatus.isProxyObject()) {
                if (handleIndexedProxyObjectLoad(bytecode.m_dst, prediction, base, property, getByStatus, nextOpcodeIndex())) {
                    NEXT_OPCODE(op_get_by_val);
                }
            }
            ArrayMode arrayMode = getArrayMode(bytecode.metadata(codeBlock).m_arrayProfile, Array::Read);
            // FIXME: We could consider making this not vararg, since it only uses three child
            // slots.
            // https://bugs.webkit.org/show_bug.cgi?id=184192
            addVarArgChild(base);
            addVarArgChild(property);
            addVarArgChild(nullptr); // Leave room for property storage.
            Node* getByVal = addToGraph(Node::VarArg, getByStatus.isMegamorphic() ? GetByValMegamorphic : GetByVal, OpInfo(arrayMode.asWord()), OpInfo(prediction));
            m_exitOK = false; // GetByVal must be treated as if it clobbers exit state, since FixupPhase may make it generic.
            set(bytecode.m_dst, getByVal);
            if (!getByStatus.isMegamorphic() && getByStatus.observedPropertyInlineCacheSlowPath())
                m_graph.m_slowGetByVal.add(getByVal);

            NEXT_OPCODE(op_get_by_val);
        }

        case op_get_by_val_with_this: {
            auto bytecode = currentInstruction->as<OpGetByValWithThis>();
            SpeculatedType prediction = getPrediction();

            Node* base = get(bytecode.m_base);
            Node* thisValue = get(bytecode.m_thisValue);
            Node* property = get(bytecode.m_property);

            GetByStatus getByStatus = GetByStatus::computeFor(m_inlineStackTop->m_profiledBlock, m_inlineStackTop->m_baselineMap, m_icContextStack, currentCodeOrigin());
            Node* getByValWithThis = addToGraph(getByStatus.isMegamorphic() ? GetByValWithThisMegamorphic : GetByValWithThis, OpInfo(), OpInfo(prediction), base, thisValue, property);
            set(bytecode.m_dst, getByValWithThis);

            NEXT_OPCODE(op_get_by_val_with_this);
        }

        case op_put_by_val_direct:
            handlePutByVal(currentInstruction->as<OpPutByValDirect>(), nextOpcodeIndex());
            NEXT_OPCODE(op_put_by_val_direct);

        case op_put_by_val: {
            handlePutByVal(currentInstruction->as<OpPutByVal>(), nextOpcodeIndex());
            NEXT_OPCODE(op_put_by_val);
        }

        case op_put_by_val_with_this: {
            auto bytecode = currentInstruction->as<OpPutByValWithThis>();
            Node* base = get(bytecode.m_base);
            Node* thisValue = get(bytecode.m_thisValue);
            Node* property = get(bytecode.m_property);
            Node* value = get(bytecode.m_value);

            addVarArgChild(base);
            addVarArgChild(thisValue);
            addVarArgChild(property);
            addVarArgChild(value);
            addToGraph(Node::VarArg, PutByValWithThis, OpInfo(bytecode.m_ecmaMode), OpInfo(0));

            NEXT_OPCODE(op_put_by_val_with_this);
        }

        case op_check_private_brand: {
            auto bytecode = currentInstruction->as<OpCheckPrivateBrand>();
            Node* base = get(bytecode.m_base);
            Node* brand = get(bytecode.m_brand);
            bool compiledAsCheckStructure = false;

            if (!m_inlineStackTop->m_exitProfile.hasExitSite(m_currentIndex, BadIdent)
                && !m_inlineStackTop->m_exitProfile.hasExitSite(m_currentIndex, BadType)
                && !m_inlineStackTop->m_exitProfile.hasExitSite(m_currentIndex, BadConstantValue)) {

                CheckPrivateBrandStatus checkStatus = CheckPrivateBrandStatus::computeFor(
                    m_inlineStackTop->m_profiledBlock,
                    m_inlineStackTop->m_baselineMap, m_icContextStack,
                    currentCodeOrigin());

                if (CacheableIdentifier identifier = checkStatus.singleIdentifier()) {
                    m_graph.identifiers().ensure(identifier.uid());
                    ASSERT(identifier.isSymbol());
                    FrozenValue* frozen = m_graph.freezeStrong(identifier.cell());
                    addToGraph(CheckIsConstant, OpInfo(frozen), brand);

                    if (checkStatus.isSimple() && checkStatus.variants().size() && Options::useAccessInlining()) {
                        ASSERT(checkStatus.variants().size() == 1); // If we have single identifier, we should have only 1 variant.
                        CheckPrivateBrandVariant variant = checkStatus.variants()[0];

                        addToGraph(FilterCheckPrivateBrandStatus, OpInfo(m_graph.m_plan.recordedStatuses().addCheckPrivateBrandStatus(currentCodeOrigin(), checkStatus)), base);
                        addToGraph(CheckStructure, OpInfo(m_graph.addStructureSet(variant.structureSet())), base);

                        compiledAsCheckStructure = true;
                    }
                }
            }

            if (!compiledAsCheckStructure)
                addToGraph(CheckPrivateBrand, base, brand);

            NEXT_OPCODE(op_check_private_brand);
        }

        case op_set_private_brand: {
            auto bytecode = currentInstruction->as<OpSetPrivateBrand>();
            Node* base = get(bytecode.m_base);
            Node* brand = get(bytecode.m_brand);
            bool inlinedSetPrivateBrand = false;

            if (!m_inlineStackTop->m_exitProfile.hasExitSite(m_currentIndex, BadIdent)
                && !m_inlineStackTop->m_exitProfile.hasExitSite(m_currentIndex, BadType)
                && !m_inlineStackTop->m_exitProfile.hasExitSite(m_currentIndex, BadConstantValue)) {

                SetPrivateBrandStatus setStatus = SetPrivateBrandStatus::computeFor(
                    m_inlineStackTop->m_profiledBlock,
                    m_inlineStackTop->m_baselineMap, m_icContextStack,
                    currentCodeOrigin());

                if (CacheableIdentifier identifier = setStatus.singleIdentifier()) {
                    ASSERT(identifier.isSymbol());
                    FrozenValue* frozen = m_graph.freezeStrong(identifier.cell());
                    addToGraph(CheckIsConstant, OpInfo(frozen), brand);


                    // FIXME: We should include a MultiSetPrivateBrand to handle polymorphic cases
                    // https://bugs.webkit.org/show_bug.cgi?id=221570
                    if (setStatus.isSimple() && setStatus.variants().size() == 1 && Options::useAccessInlining()) {
                        SetPrivateBrandVariant variant = setStatus.variants()[0];

                        addToGraph(FilterSetPrivateBrandStatus, OpInfo(m_graph.m_plan.recordedStatuses().addSetPrivateBrandStatus(currentCodeOrigin(), setStatus)), base);
                        addToGraph(CheckStructure, OpInfo(m_graph.addStructureSet(variant.oldStructure())), base);
                        ASSERT(variant.oldStructure()->transitionWatchpointSetHasBeenInvalidated());
                        ASSERT(variant.newStructure());

                        Transition* transition = m_graph.m_transitions.add(
                            m_graph.registerStructure(variant.oldStructure()), m_graph.registerStructure(variant.newStructure()));

                        addToGraph(PutStructure, OpInfo(transition), base);

                        inlinedSetPrivateBrand = true;
                    }
                }
            }

            if (!inlinedSetPrivateBrand)
                addToGraph(SetPrivateBrand, base, brand);

            NEXT_OPCODE(op_set_private_brand);
        }

        case op_put_private_name: {
            auto bytecode = currentInstruction->as<OpPutPrivateName>();
            Node* base = get(bytecode.m_base);
            Node* property = get(bytecode.m_property);
            Node* value = get(bytecode.m_value);
            bool compiledAsPutPrivateNameById = false;

            PutByStatus status = PutByStatus::computeFor(m_inlineStackTop->m_profiledBlock, m_inlineStackTop->m_baselineMap, m_icContextStack, currentCodeOrigin());

            if (!m_inlineStackTop->m_exitProfile.hasExitSite(m_currentIndex, BadIdent)
                && !m_inlineStackTop->m_exitProfile.hasExitSite(m_currentIndex, BadType)
                && !m_inlineStackTop->m_exitProfile.hasExitSite(m_currentIndex, BadConstantValue)) {
                if (CacheableIdentifier identifier = status.singleIdentifier()) {
                    UniquedStringImpl* uid = identifier.uid();
                    unsigned identifierNumber = m_graph.identifiers().ensure(uid);
                    if (identifier.isCell()) {
                        FrozenValue* frozen = m_graph.freezeStrong(identifier.cell());
                        if (identifier.isSymbolCell())
                            addToGraph(CheckIsConstant, OpInfo(frozen), property);
                        else
                            addToGraph(CheckIdent, OpInfo(uid), property);
                    } else
                        addToGraph(CheckIdent, OpInfo(uid), property);

                    handlePutPrivateNameById(base, identifier, identifierNumber, value, status, bytecode.m_putKind);
                    compiledAsPutPrivateNameById = true;
                } else if (status.takesSlowPath()) {
                    // Even though status is taking a slow path, it is possible that this node still has constant identifier and using PutById is always better in that case.
                    UniquedStringImpl* uid = nullptr;
                    JSCell* propertyCell = nullptr;
                    if (auto* symbol = property->dynamicCastConstant<Symbol*>()) {
                        uid = &symbol->uid();
                        propertyCell = symbol;
                        FrozenValue* frozen = m_graph.freezeStrong(symbol);
                        addToGraph(CheckIsConstant, OpInfo(frozen), property);
                    } else if (auto* string = property->dynamicCastConstant<JSString*>()) {
                        auto* impl = string->tryGetValueImpl();
                        if (impl && impl->isAtom() && !parseIndex(*const_cast<StringImpl*>(impl))) {
                            uid = std::bit_cast<UniquedStringImpl*>(impl);
                            propertyCell = string;
                            m_graph.freezeStrong(string);
                            addToGraph(CheckIdent, OpInfo(uid), property);
                        }
                    }

                    if (uid) {
                        unsigned identifierNumber = m_graph.identifiers().ensure(uid);
                        handlePutPrivateNameById(base, CacheableIdentifier::createFromCell(propertyCell), identifierNumber, value, status, bytecode.m_putKind);
                        compiledAsPutPrivateNameById = true;
                    }
                }
            }

            if (!compiledAsPutPrivateNameById) {
                Node* putPrivateName = addToGraph(PutPrivateName, OpInfo(), OpInfo(bytecode.m_putKind), base, property, value);
                if (status.observedPropertyInlineCacheSlowPath())
                    m_graph.m_slowPutByVal.add(putPrivateName);
            }

            NEXT_OPCODE(op_put_private_name);
        }

        case op_define_data_property: {
            auto bytecode = currentInstruction->as<OpDefineDataProperty>();
            Node* base = get(bytecode.m_base);
            Node* property = get(bytecode.m_property);
            Node* value = get(bytecode.m_value);
            Node* attributes = get(bytecode.m_attributes);

            addVarArgChild(base);
            addVarArgChild(property);
            addVarArgChild(value);
            addVarArgChild(attributes);
            addToGraph(Node::VarArg, DefineDataProperty, OpInfo(0), OpInfo(0));

            NEXT_OPCODE(op_define_data_property);
        }

        case op_define_accessor_property: {
            auto bytecode = currentInstruction->as<OpDefineAccessorProperty>();
            Node* base = get(bytecode.m_base);
            Node* property = get(bytecode.m_property);
            Node* getter = get(bytecode.m_getter);
            Node* setter = get(bytecode.m_setter);
            Node* attributes = get(bytecode.m_attributes);

            addVarArgChild(base);
            addVarArgChild(property);
            addVarArgChild(getter);
            addVarArgChild(setter);
            addVarArgChild(attributes);
            addToGraph(Node::VarArg, DefineAccessorProperty, OpInfo(0), OpInfo(0));

            NEXT_OPCODE(op_define_accessor_property);
        }

        case op_get_by_id_direct: {
            auto bytecode = currentInstruction->as<OpGetByIdDirect>();
            unsigned identifierNumber = m_inlineStackTop->m_identifierRemap[bytecode.m_property];
            UniquedStringImpl* uid = m_graph.identifiers()[identifierNumber];
            auto identifier = CacheableIdentifier::createFromIdentifierOwnedByCodeBlock(m_inlineStackTop->m_profiledBlock, uid);
            parseGetById<OpGetByIdDirect>(currentInstruction, identifierNumber, identifier);
            NEXT_OPCODE(op_get_by_id_direct);
        }
        case op_get_by_id: {
            auto bytecode = currentInstruction->as<OpGetById>();
            unsigned identifierNumber = m_inlineStackTop->m_identifierRemap[bytecode.m_property];
            UniquedStringImpl* uid = m_graph.identifiers()[identifierNumber];
            auto identifier = CacheableIdentifier::createFromIdentifierOwnedByCodeBlock(m_inlineStackTop->m_profiledBlock, uid);
            parseGetById<OpGetById>(currentInstruction, identifierNumber, identifier);
            NEXT_OPCODE(op_get_by_id);
        }
        case op_get_length: {
            unsigned identifierNumber = m_graph.identifiers().ensure(m_vm->propertyNames->length.impl());
            UniquedStringImpl* uid = m_graph.identifiers()[identifierNumber];
            auto identifier = CacheableIdentifier::createFromImmortalIdentifier(uid);
            parseGetById<OpGetLength>(currentInstruction, identifierNumber, identifier);
            NEXT_OPCODE(op_get_length);
        }
        case op_get_by_id_with_this: {
            SpeculatedType prediction = getPrediction();

            auto bytecode = currentInstruction->as<OpGetByIdWithThis>();
            Node* base = get(bytecode.m_base);
            Node* thisValue = get(bytecode.m_thisValue);
            unsigned identifierNumber = m_inlineStackTop->m_identifierRemap[bytecode.m_property];
            UniquedStringImpl* uid = m_graph.identifiers()[identifierNumber];

            GetByStatus getByStatus = GetByStatus::computeFor(m_inlineStackTop->m_profiledBlock, m_inlineStackTop->m_baselineMap, m_icContextStack, currentCodeOrigin());

            auto* data = m_graph.m_getByIdData.add(GetByIdData { CacheableIdentifier::createFromIdentifierOwnedByCodeBlock(m_inlineStackTop->m_profiledBlock, uid), CacheType::GetByIdSelf });
            set(bytecode.m_dst, addToGraph(getByStatus.isMegamorphic() && canUseMegamorphicGetById(*m_vm, uid) ? GetByIdWithThisMegamorphic : GetByIdWithThis, OpInfo(data), OpInfo(prediction), base, thisValue));

            NEXT_OPCODE(op_get_by_id_with_this);
        }

        case op_get_prototype_of: {
            auto bytecode = currentInstruction->as<OpGetPrototypeOf>();
            set(bytecode.m_dst, addToGraph(GetPrototypeOf, OpInfo(0), OpInfo(getPrediction()), get(bytecode.m_value)));
            NEXT_OPCODE(op_get_prototype_of);
        }

        case op_put_by_id: {
            auto bytecode = currentInstruction->as<OpPutById>();
            Node* value = get(bytecode.m_value);
            Node* base = get(bytecode.m_base);
            unsigned identifierNumber = m_inlineStackTop->m_identifierRemap[bytecode.m_property];
            UniquedStringImpl* uid = m_graph.identifiers()[identifierNumber];
            bool direct = bytecode.m_flags.isDirect();

            PutByStatus putByStatus = PutByStatus::computeFor(
                m_inlineStackTop->m_profiledBlock,
                m_inlineStackTop->m_baselineMap, m_icContextStack,
                currentCodeOrigin());

            handlePutById(base, CacheableIdentifier::createFromIdentifierOwnedByCodeBlock(m_inlineStackTop->m_profiledBlock, uid), identifierNumber, value, putByStatus, direct, nextOpcodeIndex(), bytecode.m_flags.ecmaMode());
            NEXT_OPCODE(op_put_by_id);
        }

        case op_put_by_id_with_this: {
            auto bytecode = currentInstruction->as<OpPutByIdWithThis>();
            Node* base = get(bytecode.m_base);
            Node* thisValue = get(bytecode.m_thisValue);
            Node* value = get(bytecode.m_value);
            unsigned identifierNumber = m_inlineStackTop->m_identifierRemap[bytecode.m_property];
            UniquedStringImpl* uid = m_graph.identifiers()[identifierNumber];
            addToGraph(PutByIdWithThis, OpInfo(CacheableIdentifier::createFromIdentifierOwnedByCodeBlock(m_inlineStackTop->m_profiledBlock, uid)), OpInfo(bytecode.m_ecmaMode), base, thisValue, value);
            NEXT_OPCODE(op_put_by_id_with_this);
        }

        case op_put_getter_by_id:
            handlePutAccessorById(PutGetterById, currentInstruction->as<OpPutGetterById>());
            NEXT_OPCODE(op_put_getter_by_id);
        case op_put_setter_by_id: {
            handlePutAccessorById(PutSetterById, currentInstruction->as<OpPutSetterById>());
            NEXT_OPCODE(op_put_setter_by_id);
        }

        case op_put_getter_setter_by_id: {
            auto bytecode = currentInstruction->as<OpPutGetterSetterById>();
            Node* base = get(bytecode.m_base);
            unsigned identifierNumber = m_inlineStackTop->m_identifierRemap[bytecode.m_property];
            Node* getter = get(bytecode.m_getter);
            Node* setter = get(bytecode.m_setter);
            addToGraph(PutGetterSetterById, OpInfo(identifierNumber), OpInfo(bytecode.m_attributes), base, getter, setter);
            NEXT_OPCODE(op_put_getter_setter_by_id);
        }

        case op_put_getter_by_val:
            handlePutAccessorByVal(PutGetterByVal, currentInstruction->as<OpPutGetterByVal>());
            NEXT_OPCODE(op_put_getter_by_val);
        case op_put_setter_by_val: {
            handlePutAccessorByVal(PutSetterByVal, currentInstruction->as<OpPutSetterByVal>());
            NEXT_OPCODE(op_put_setter_by_val);
        }

        case op_get_private_name: {
            auto bytecode = currentInstruction->as<OpGetPrivateName>();
            SpeculatedType prediction = getPredictionWithoutOSRExit();
            Node* base = get(bytecode.m_base);
            Node* property = get(bytecode.m_property);
            bool compileSingleIdentifier = false;

            GetByStatus getByStatus = GetByStatus::computeFor(m_inlineStackTop->m_profiledBlock, m_inlineStackTop->m_baselineMap, m_icContextStack, currentCodeOrigin());

            CacheableIdentifier identifier;
            unsigned identifierNumber = 0;
            if (!m_inlineStackTop->m_exitProfile.hasExitSite(m_currentIndex, BadIdent)
                && !m_inlineStackTop->m_exitProfile.hasExitSite(m_currentIndex, BadType)
                && !m_inlineStackTop->m_exitProfile.hasExitSite(m_currentIndex, BadConstantValue)) {

                identifier = getByStatus.singleIdentifier();
                if (identifier) {
                    identifierNumber = m_graph.identifiers().ensure(identifier.uid());
                    ASSERT(identifier.isSymbolCell());
                    FrozenValue* frozen = m_graph.freezeStrong(identifier.cell());
                    addToGraph(CheckIsConstant, OpInfo(frozen), property);
                    compileSingleIdentifier = true;
                }
            }

            if (compileSingleIdentifier)
                handleGetPrivateNameById(bytecode.m_dst, prediction, base, identifier, identifierNumber, getByStatus);
            else {
                Node* node = addToGraph(GetPrivateName, OpInfo(), OpInfo(prediction), base, property);
                m_exitOK = false;
                set(bytecode.m_dst, node);
            }
            NEXT_OPCODE(op_get_private_name);
        }

        case op_del_by_id: {
            auto bytecode = currentInstruction->as<OpDelById>();
            Node* base = get(bytecode.m_base);
            unsigned identifierNumber = m_inlineStackTop->m_identifierRemap[bytecode.m_property];
            DeleteByStatus deleteByStatus = DeleteByStatus::computeFor(
                m_inlineStackTop->m_profiledBlock,
                m_inlineStackTop->m_baselineMap, m_icContextStack,
                currentCodeOrigin());
            UniquedStringImpl* uid = m_graph.identifiers()[identifierNumber];
            auto identifier = CacheableIdentifier::createFromIdentifierOwnedByCodeBlock(m_inlineStackTop->m_profiledBlock, uid);
            handleDeleteById(bytecode.m_dst, base, identifier, identifierNumber, deleteByStatus, bytecode.m_ecmaMode);
            NEXT_OPCODE(op_del_by_id);
        }

        case op_del_by_val: {
            auto bytecode = currentInstruction->as<OpDelByVal>();
            Node* base = get(bytecode.m_base);
            Node* property = get(bytecode.m_property);
            bool shouldCompileAsDeleteById = false;

            if (!m_inlineStackTop->m_exitProfile.hasExitSite(m_currentIndex, BadIdent)
                && !m_inlineStackTop->m_exitProfile.hasExitSite(m_currentIndex, BadStringType)
                && !m_inlineStackTop->m_exitProfile.hasExitSite(m_currentIndex, BadType)
                && !m_inlineStackTop->m_exitProfile.hasExitSite(m_currentIndex, BadConstantValue)) {

                DeleteByStatus deleteByStatus = DeleteByStatus::computeFor(
                    m_inlineStackTop->m_profiledBlock,
                    m_inlineStackTop->m_baselineMap, m_icContextStack,
                    currentCodeOrigin());

                if (CacheableIdentifier identifier = deleteByStatus.singleIdentifier()) {
                    UniquedStringImpl* uid = identifier.uid();
                    unsigned identifierNumber = m_graph.identifiers().ensure(identifier.uid());
                    if (identifier.isCell()) {
                        FrozenValue* frozen = m_graph.freezeStrong(identifier.cell());
                        if (identifier.isSymbolCell())
                            addToGraph(CheckIsConstant, OpInfo(frozen), property);
                        else
                            addToGraph(CheckIdent, OpInfo(uid), property);
                    } else
                        addToGraph(CheckIdent, OpInfo(uid), property);

                    handleDeleteById(bytecode.m_dst, base, identifier, identifierNumber, deleteByStatus, bytecode.m_ecmaMode);
                    shouldCompileAsDeleteById = true;
                }
            }

            if (!shouldCompileAsDeleteById)
                set(bytecode.m_dst, addToGraph(DeleteByVal, OpInfo(bytecode.m_ecmaMode), base, property));
            NEXT_OPCODE(op_del_by_val);
        }

        case op_profile_type: {
            auto bytecode = currentInstruction->as<OpProfileType>();
            auto& metadata = bytecode.metadata(codeBlock);
            Node* valueToProfile = get(bytecode.m_targetVirtualRegister);
            addToGraph(ProfileType, OpInfo(metadata.m_typeLocation), valueToProfile);
            NEXT_OPCODE(op_profile_type);
        }

        case op_profile_control_flow: {
            auto bytecode = currentInstruction->as<OpProfileControlFlow>();
            BasicBlockLocation* basicBlockLocation = bytecode.metadata(codeBlock).m_basicBlockLocation;
            addToGraph(ProfileControlFlow, OpInfo(basicBlockLocation));
            NEXT_OPCODE(op_profile_control_flow);
        }

        // === Block terminators. ===

        case op_jmp: {
            ASSERT(!m_currentBlock->terminal());
            auto bytecode = currentInstruction->as<OpJmp>();
            int relativeOffset = jumpTarget(bytecode.m_targetLabel);
            addToGraph(Jump, OpInfo(m_currentIndex.offset() + relativeOffset));
            if (relativeOffset <= 0)
                flushForTerminal();
            LAST_OPCODE(op_jmp);
        }

        case op_jtrue: {
            auto bytecode = currentInstruction->as<OpJtrue>();
            unsigned relativeOffset = jumpTarget(bytecode.m_targetLabel);
            Node* condition = get(bytecode.m_condition);
            addToGraph(Branch, OpInfo(branchData(m_currentIndex.offset() + relativeOffset, m_currentIndex.offset() + currentInstruction->size())), condition);
            LAST_OPCODE(op_jtrue);
        }

        case op_jfalse: {
            auto bytecode = currentInstruction->as<OpJfalse>();
            unsigned relativeOffset = jumpTarget(bytecode.m_targetLabel);
            Node* condition = get(bytecode.m_condition);
            addToGraph(Branch, OpInfo(branchData(m_currentIndex.offset() + currentInstruction->size(), m_currentIndex.offset() + relativeOffset)), condition);
            LAST_OPCODE(op_jfalse);
        }

        case op_jeq_null: {
            auto bytecode = currentInstruction->as<OpJeqNull>();
            unsigned relativeOffset = jumpTarget(bytecode.m_targetLabel);
            Node* value = get(bytecode.m_value);
            Node* nullConstant = addToGraph(JSConstant, OpInfo(m_constantNull));
            Node* condition = addToGraph(CompareEq, value, nullConstant);
            addToGraph(Branch, OpInfo(branchData(m_currentIndex.offset() + relativeOffset, m_currentIndex.offset() + currentInstruction->size())), condition);
            LAST_OPCODE(op_jeq_null);
        }

        case op_jneq_null: {
            auto bytecode = currentInstruction->as<OpJneqNull>();
            unsigned relativeOffset = jumpTarget(bytecode.m_targetLabel);
            Node* value = get(bytecode.m_value);
            Node* nullConstant = addToGraph(JSConstant, OpInfo(m_constantNull));
            Node* condition = addToGraph(CompareEq, value, nullConstant);
            addToGraph(Branch, OpInfo(branchData(m_currentIndex.offset() + currentInstruction->size(), m_currentIndex.offset() + relativeOffset)), condition);
            LAST_OPCODE(op_jneq_null);
        }

        case op_jundefined_or_null: {
            auto bytecode = currentInstruction->as<OpJundefinedOrNull>();
            unsigned relativeOffset = jumpTarget(bytecode.m_targetLabel);
            Node* value = get(bytecode.m_value);
            Node* condition = addToGraph(IsUndefinedOrNull, value);
            addToGraph(Branch, OpInfo(branchData(m_currentIndex.offset() + relativeOffset, m_currentIndex.offset() + currentInstruction->size())), condition);
            LAST_OPCODE(op_jundefined_or_null);
        }

        case op_jnundefined_or_null: {
            auto bytecode = currentInstruction->as<OpJnundefinedOrNull>();
            unsigned relativeOffset = jumpTarget(bytecode.m_targetLabel);
            Node* value = get(bytecode.m_value);
            Node* condition = addToGraph(IsUndefinedOrNull, value);
            addToGraph(Branch, OpInfo(branchData(m_currentIndex.offset() + currentInstruction->size(), m_currentIndex.offset() + relativeOffset)), condition);
            LAST_OPCODE(op_jnundefined_or_null);
        }

        case op_jless: {
            auto bytecode = currentInstruction->as<OpJless>();
            unsigned relativeOffset = jumpTarget(bytecode.m_targetLabel);
            Node* op1 = get(bytecode.m_lhs);
            Node* op2 = get(bytecode.m_rhs);
            Node* condition = addToGraph(CompareLess, op1, op2);
            addToGraph(Branch, OpInfo(branchData(m_currentIndex.offset() + relativeOffset, m_currentIndex.offset() + currentInstruction->size())), condition);
            LAST_OPCODE(op_jless);
        }

        case op_jlesseq: {
            auto bytecode = currentInstruction->as<OpJlesseq>();
            unsigned relativeOffset = jumpTarget(bytecode.m_targetLabel);
            Node* op1 = get(bytecode.m_lhs);
            Node* op2 = get(bytecode.m_rhs);
            Node* condition = addToGraph(CompareLessEq, op1, op2);
            addToGraph(Branch, OpInfo(branchData(m_currentIndex.offset() + relativeOffset, m_currentIndex.offset() + currentInstruction->size())), condition);
            LAST_OPCODE(op_jlesseq);
        }

        case op_jgreater: {
            auto bytecode = currentInstruction->as<OpJgreater>();
            unsigned relativeOffset = jumpTarget(bytecode.m_targetLabel);
            Node* op1 = get(bytecode.m_lhs);
            Node* op2 = get(bytecode.m_rhs);
            Node* condition = addToGraph(CompareGreater, op1, op2);
            addToGraph(Branch, OpInfo(branchData(m_currentIndex.offset() + relativeOffset, m_currentIndex.offset() + currentInstruction->size())), condition);
            LAST_OPCODE(op_jgreater);
        }

        case op_jgreatereq: {
            auto bytecode = currentInstruction->as<OpJgreatereq>();
            unsigned relativeOffset = jumpTarget(bytecode.m_targetLabel);
            Node* op1 = get(bytecode.m_lhs);
            Node* op2 = get(bytecode.m_rhs);
            Node* condition = addToGraph(CompareGreaterEq, op1, op2);
            addToGraph(Branch, OpInfo(branchData(m_currentIndex.offset() + relativeOffset, m_currentIndex.offset() + currentInstruction->size())), condition);
            LAST_OPCODE(op_jgreatereq);
        }

        case op_jeq: {
            auto bytecode = currentInstruction->as<OpJeq>();
            unsigned relativeOffset = jumpTarget(bytecode.m_targetLabel);
            Node* op1 = get(bytecode.m_lhs);
            Node* op2 = get(bytecode.m_rhs);
            Node* condition = addToGraph(CompareEq, op1, op2);
            addToGraph(Branch, OpInfo(branchData(m_currentIndex.offset() + relativeOffset, m_currentIndex.offset() + currentInstruction->size())), condition);
            LAST_OPCODE(op_jeq);
        }

        case op_jstricteq: {
            auto bytecode = currentInstruction->as<OpJstricteq>();
            unsigned relativeOffset = jumpTarget(bytecode.m_targetLabel);
            Node* op1 = get(bytecode.m_lhs);
            Node* op2 = get(bytecode.m_rhs);
            Node* condition = addToGraph(CompareStrictEq, op1, op2);
            addToGraph(Branch, OpInfo(branchData(m_currentIndex.offset() + relativeOffset, m_currentIndex.offset() + currentInstruction->size())), condition);
            LAST_OPCODE(op_jstricteq);
        }

        case op_jnless: {
            auto bytecode = currentInstruction->as<OpJnless>();
            unsigned relativeOffset = jumpTarget(bytecode.m_targetLabel);
            Node* op1 = get(bytecode.m_lhs);
            Node* op2 = get(bytecode.m_rhs);
            Node* condition = addToGraph(CompareLess, op1, op2);
            addToGraph(Branch, OpInfo(branchData(m_currentIndex.offset() + currentInstruction->size(), m_currentIndex.offset() + relativeOffset)), condition);
            LAST_OPCODE(op_jnless);
        }

        case op_jnlesseq: {
            auto bytecode = currentInstruction->as<OpJnlesseq>();
            unsigned relativeOffset = jumpTarget(bytecode.m_targetLabel);
            Node* op1 = get(bytecode.m_lhs);
            Node* op2 = get(bytecode.m_rhs);
            Node* condition = addToGraph(CompareLessEq, op1, op2);
            addToGraph(Branch, OpInfo(branchData(m_currentIndex.offset() + currentInstruction->size(), m_currentIndex.offset() + relativeOffset)), condition);
            LAST_OPCODE(op_jnlesseq);
        }

        case op_jngreater: {
            auto bytecode = currentInstruction->as<OpJngreater>();
            unsigned relativeOffset = jumpTarget(bytecode.m_targetLabel);
            Node* op1 = get(bytecode.m_lhs);
            Node* op2 = get(bytecode.m_rhs);
            Node* condition = addToGraph(CompareGreater, op1, op2);
            addToGraph(Branch, OpInfo(branchData(m_currentIndex.offset() + currentInstruction->size(), m_currentIndex.offset() + relativeOffset)), condition);
            LAST_OPCODE(op_jngreater);
        }

        case op_jngreatereq: {
            auto bytecode = currentInstruction->as<OpJngreatereq>();
            unsigned relativeOffset = jumpTarget(bytecode.m_targetLabel);
            Node* op1 = get(bytecode.m_lhs);
            Node* op2 = get(bytecode.m_rhs);
            Node* condition = addToGraph(CompareGreaterEq, op1, op2);
            addToGraph(Branch, OpInfo(branchData(m_currentIndex.offset() + currentInstruction->size(), m_currentIndex.offset() + relativeOffset)), condition);
            LAST_OPCODE(op_jngreatereq);
        }

        case op_jneq: {
            auto bytecode = currentInstruction->as<OpJneq>();
            unsigned relativeOffset = jumpTarget(bytecode.m_targetLabel);
            Node* op1 = get(bytecode.m_lhs);
            Node* op2 = get(bytecode.m_rhs);
            Node* condition = addToGraph(CompareEq, op1, op2);
            addToGraph(Branch, OpInfo(branchData(m_currentIndex.offset() + currentInstruction->size(), m_currentIndex.offset() + relativeOffset)), condition);
            LAST_OPCODE(op_jneq);
        }

        case op_jnstricteq: {
            auto bytecode = currentInstruction->as<OpJnstricteq>();
            unsigned relativeOffset = jumpTarget(bytecode.m_targetLabel);
            Node* op1 = get(bytecode.m_lhs);
            Node* op2 = get(bytecode.m_rhs);
            Node* condition = addToGraph(CompareStrictEq, op1, op2);
            addToGraph(Branch, OpInfo(branchData(m_currentIndex.offset() + currentInstruction->size(), m_currentIndex.offset() + relativeOffset)), condition);
            LAST_OPCODE(op_jnstricteq);
        }

        case op_jbelow: {
            auto bytecode = currentInstruction->as<OpJbelow>();
            unsigned relativeOffset = jumpTarget(bytecode.m_targetLabel);
            Node* op1 = get(bytecode.m_lhs);
            Node* op2 = get(bytecode.m_rhs);
            Node* condition = addToGraph(CompareBelow, op1, op2);
            addToGraph(Branch, OpInfo(branchData(m_currentIndex.offset() + relativeOffset, m_currentIndex.offset() + currentInstruction->size())), condition);
            LAST_OPCODE(op_jbelow);
        }

        case op_jbeloweq: {
            auto bytecode = currentInstruction->as<OpJbeloweq>();
            unsigned relativeOffset = jumpTarget(bytecode.m_targetLabel);
            Node* op1 = get(bytecode.m_lhs);
            Node* op2 = get(bytecode.m_rhs);
            Node* condition = addToGraph(CompareBelowEq, op1, op2);
            addToGraph(Branch, OpInfo(branchData(m_currentIndex.offset() + relativeOffset, m_currentIndex.offset() + currentInstruction->size())), condition);
            LAST_OPCODE(op_jbeloweq);
        }

        case op_switch_imm: {
            auto bytecode = currentInstruction->as<OpSwitchImm>();
            SwitchData& data = *m_graph.m_switchData.add();
            data.kind = SwitchImm;
            data.switchTableIndex = m_inlineStackTop->m_switchRemap[bytecode.m_tableIndex];
            const UnlinkedSimpleJumpTable& unlinkedTable = m_graph.unlinkedSwitchJumpTable(data.switchTableIndex);
            data.fallThrough.setBytecodeIndex(m_currentIndex.offset() + unlinkedTable.defaultOffset());

            if (unlinkedTable.isList()) {
                data.clearSwitchTableIndex();
                for (unsigned i = 0; i < unlinkedTable.m_branchOffsets.size(); i += 2) {
                    int32_t value = unlinkedTable.m_branchOffsets[i];
                    unsigned target = m_currentIndex.offset() + unlinkedTable.m_branchOffsets[i + 1];
                    if (target == data.fallThrough.bytecodeIndex())
                        continue;
                    data.cases.append(SwitchCase::withBytecodeIndex(m_graph.freeze(jsNumber(value)), target));
                }
            } else {
                for (unsigned i = 0; i < unlinkedTable.m_branchOffsets.size(); ++i) {
                    if (!unlinkedTable.m_branchOffsets[i])
                        continue;
                    unsigned target = m_currentIndex.offset() + unlinkedTable.m_branchOffsets[i];
                    if (target == data.fallThrough.bytecodeIndex())
                        continue;
                    data.cases.append(SwitchCase::withBytecodeIndex(m_graph.freeze(jsNumber(static_cast<int32_t>(unlinkedTable.m_min + i))), target));
                }
            }
            addToGraph(Switch, OpInfo(&data), get(bytecode.m_scrutinee));
            flushIfTerminal(data);
            LAST_OPCODE(op_switch_imm);
        }
            
        case op_switch_char: {
            auto bytecode = currentInstruction->as<OpSwitchChar>();
            SwitchData& data = *m_graph.m_switchData.add();
            data.kind = SwitchChar;
            data.switchTableIndex = m_inlineStackTop->m_switchRemap[bytecode.m_tableIndex];
            const UnlinkedSimpleJumpTable& unlinkedTable = m_graph.unlinkedSwitchJumpTable(data.switchTableIndex);
            data.fallThrough.setBytecodeIndex(m_currentIndex.offset() + unlinkedTable.defaultOffset());

            if (unlinkedTable.isList()) {
                data.clearSwitchTableIndex();
                for (unsigned i = 0; i < unlinkedTable.m_branchOffsets.size(); i += 2) {
                    int32_t value = unlinkedTable.m_branchOffsets[i];
                    unsigned target = m_currentIndex.offset() + unlinkedTable.m_branchOffsets[i + 1];
                    if (target == data.fallThrough.bytecodeIndex())
                        continue;
                    data.cases.append(SwitchCase::withBytecodeIndex(LazyJSValue::singleCharacterString(value), target));
                }
            } else {
                for (unsigned i = 0; i < unlinkedTable.m_branchOffsets.size(); ++i) {
                    if (!unlinkedTable.m_branchOffsets[i])
                        continue;
                    unsigned target = m_currentIndex.offset() + unlinkedTable.m_branchOffsets[i];
                    if (target == data.fallThrough.bytecodeIndex())
                        continue;
                    data.cases.append(SwitchCase::withBytecodeIndex(LazyJSValue::singleCharacterString(unlinkedTable.m_min + i), target));
                }
            }
            addToGraph(Switch, OpInfo(&data), get(bytecode.m_scrutinee));
            flushIfTerminal(data);
            LAST_OPCODE(op_switch_char);
        }

        case op_switch_string: {
            auto bytecode = currentInstruction->as<OpSwitchString>();
            SwitchData& data = *m_graph.m_switchData.add();
            data.kind = SwitchString;
            data.switchTableIndex = m_inlineStackTop->m_stringSwitchRemap[bytecode.m_tableIndex];
            const UnlinkedStringJumpTable& unlinkedTable = m_graph.unlinkedStringSwitchJumpTable(data.switchTableIndex);
            data.fallThrough.setBytecodeIndex(m_currentIndex.offset() + unlinkedTable.defaultOffset());
            for (const auto& entry : unlinkedTable.m_offsetTable) {
                unsigned target = m_currentIndex.offset() + entry.value.m_branchOffset;
                if (target == data.fallThrough.bytecodeIndex())
                    continue;
                ASSERT(entry.key.get()->isAtom());
                data.cases.append(
                    SwitchCase::withBytecodeIndex(LazyJSValue::knownStringImpl(static_cast<AtomStringImpl*>(entry.key.get())), target));
            }

            bool foundCharCase = !data.cases.isEmpty();
            for (auto& myCase : data.cases) {
                StringImpl* string = myCase.value.stringImpl();
                foundCharCase &= string->length() == 1;
            }
            if (foundCharCase) {
                data.kind = SwitchChar;
                data.clearSwitchTableIndex();
                for (auto& myCase : data.cases) {
                    StringImpl* string = myCase.value.stringImpl();
                    myCase.value = LazyJSValue::singleCharacterString(string->at(0));
                }
            }
            addToGraph(Switch, OpInfo(&data), get(bytecode.m_scrutinee));
            flushIfTerminal(data);
            LAST_OPCODE(op_switch_string);
        }

        case op_ret: {
            auto bytecode = currentInstruction->as<OpRet>();
            ASSERT(!m_currentBlock->terminal());
            // We have to get the return here even if we know the caller won't use it because the GetLocal may
            // be the only thing keeping m_value alive for OSR.
            auto returnValue = get(bytecode.m_value);

            if (!inlineCallFrame()) {
                // Simple case: we are just producing a return
                addToGraph(Return, returnValue);
                flushForReturn();
                LAST_OPCODE(op_ret);
            }

            flushForReturn();
            if (m_inlineStackTop->m_returnValue.isValid())
                setDirect(m_inlineStackTop->m_returnValue, returnValue, ImmediateSetWithFlush);

            if (!m_inlineStackTop->m_continuationBlock && m_currentIndex.offset() + currentInstruction->size() != m_inlineStackTop->m_codeBlock->instructions().size()) {
                // This is an early return from an inlined function and we do not have a continuation block, so we must allocate one.
                // It is untargetable, because we do not know the appropriate index.
                // If this block turns out to be a jump target, parseCodeBlock will fix its bytecodeIndex before putting it in m_blockLinkingTargets
                m_inlineStackTop->m_continuationBlock = allocateUntargetableBlock();
            }

            if (m_inlineStackTop->m_continuationBlock)
                addJumpTo(m_inlineStackTop->m_continuationBlock);
            else {
                // We are returning from an inlined function, and do not need to jump anywhere, so we just keep the current block
                m_inlineStackTop->m_continuationBlock = m_currentBlock;
            }
            LAST_OPCODE_LINKED(op_ret);
        }

        case op_throw:
            addToGraph(Throw, get(currentInstruction->as<OpThrow>().m_value));
            flushForTerminal();
            LAST_OPCODE(op_throw);
            
        case op_throw_static_error: {
            auto bytecode = currentInstruction->as<OpThrowStaticError>();
            addToGraph(ThrowStaticError, OpInfo(bytecode.m_errorType), get(bytecode.m_message));
            flushForTerminal();
            LAST_OPCODE(op_throw_static_error);
        }

        case op_catch: {
            auto bytecode = currentInstruction->as<OpCatch>();
            m_graph.m_hasExceptionHandlers = true;

            if (inlineCallFrame()) {
                // We can't do OSR entry into an inlined frame.
                NEXT_OPCODE(op_catch);
            }

            if (m_graph.m_plan.mode() == JITCompilationMode::FTLForOSREntry) {
                NEXT_OPCODE(op_catch);
            }

            RELEASE_ASSERT(!m_currentBlock->size() || (m_graph.compilation() && m_currentBlock->size() == 1 && m_currentBlock->at(0)->op() == CountExecution));

            ValueProfileAndVirtualRegisterBuffer* buffer = bytecode.metadata(codeBlock).m_buffer;

            if (!buffer) {
                NEXT_OPCODE(op_catch); // This catch has yet to execute. Note: this load can be racy with the main thread.
            }

            Vector<SpeculatedType> argumentPredictions(m_numArguments);
            Vector<SpeculatedType> localPredictions;
            HashSet<unsigned> seenArguments;
            bool everyOperandIsSampled = true;

            {
                buffer->forEach([&](ValueProfileAndVirtualRegister& profile) {
                    VirtualRegister operand(profile.m_operand);
                    SpeculatedType prediction = profile.computeUpdatedPrediction();
                    everyOperandIsSampled &= prediction != SpecNone;
                    if (operand.isLocal())
                        localPredictions.append(prediction);
                    else {
                        RELEASE_ASSERT(operand.isArgument());
                        RELEASE_ASSERT(static_cast<uint32_t>(operand.toArgument()) < argumentPredictions.size());
                        if (validationEnabled())
                            seenArguments.add(operand.toArgument());
                        argumentPredictions[operand.toArgument()] = prediction;
                    }
                });

                if (validationEnabled()) {
                    for (unsigned argument = 0; argument < m_numArguments; ++argument)
                        RELEASE_ASSERT(seenArguments.contains(argument));
                }
            }

            if (!everyOperandIsSampled) {
                // A buffer exists before its first sample: Options::useLazyCatchLiveness() creates it at a tier-up check, and the
                // mutator may still be filling it. The DFG takes SpecNone for code that never ran and converts the value unchecked.
                NEXT_OPCODE(op_catch);
            }

            // We're now committed to compiling this as an entrypoint.
            m_currentBlock->isCatchEntrypoint = true;
            m_graph.m_roots.append(m_currentBlock);

            // We're not allowed to exit here since we would not properly recover values.
            // We first need to bootstrap the catch entrypoint state.
            m_exitOK = false; 

            unsigned numberOfLocals = 0;
            auto localsToSet = WTF::compactMap(buffer->span(), [&](auto&& profile) -> std::optional<std::pair<VirtualRegister, Node*>> {
                VirtualRegister operand(profile.m_operand);
                if (operand.isArgument())
                    return std::nullopt;
                ASSERT(operand.isLocal());
                Node* value = addToGraph(ExtractCatchLocal, OpInfo(numberOfLocals), OpInfo(localPredictions[numberOfLocals]));
                ++numberOfLocals;
                addToGraph(MovHint, OpInfo(operand), value);
                return std::make_pair(operand, value);
            });
            if (numberOfLocals)
                addToGraph(ClearCatchLocals);

            if (!m_graph.m_maxLocalsForCatchOSREntry)
                m_graph.m_maxLocalsForCatchOSREntry = 0;
            m_graph.m_maxLocalsForCatchOSREntry = std::max(numberOfLocals, *m_graph.m_maxLocalsForCatchOSREntry);

            // We could not exit before this point in the program because we would not know how to do value
            // recovery for live locals. The above IR sets up the necessary state so we can recover values
            // during OSR exit. 
            //
            // The nodes that follow here all exit to the following bytecode instruction, not
            // the op_catch. Exiting to op_catch is reserved for when an exception is thrown.
            // The SetArgumentDefinitely nodes that follow below may exit because we may hoist type checks
            // to them. The SetLocal nodes that follow below may exit because we may choose
            // a flush format that speculates on the type of the local.
            emitExitOK();

            {
                auto addResult = m_graph.m_rootToArguments.add(m_currentBlock, ArgumentsVector());
                RELEASE_ASSERT(addResult.isNewEntry);
                ArgumentsVector& entrypointArguments = addResult.iterator->value;
                entrypointArguments.resize(m_numArguments);

                BytecodeIndex exitBytecodeIndex = BytecodeIndex(m_currentIndex.offset() + currentInstruction->size());

                for (unsigned argument = 0; argument < argumentPredictions.size(); ++argument) {
                    VariableAccessData* variable = newVariableAccessData(virtualRegisterForArgumentIncludingThis(argument));
                    variable->predict(argumentPredictions[argument]);

                    variable->mergeStructureCheckHoistingFailed(
                        m_inlineStackTop->m_exitProfile.hasExitSite(exitBytecodeIndex, BadCache));
                    variable->mergeCheckArrayHoistingFailed(
                        m_inlineStackTop->m_exitProfile.hasExitSite(exitBytecodeIndex, BadIndexingType));

                    Node* setArgument = addToGraph(SetArgumentDefinitely, OpInfo(variable));
                    setArgument->origin.forExit = CodeOrigin(exitBytecodeIndex, setArgument->origin.forExit.inlineCallFrame());
                    m_currentBlock->variablesAtTail.setArgumentFirstTime(argument, setArgument);
                    entrypointArguments[argument] = setArgument;
                }
            }

            for (const std::pair<VirtualRegister, Node*>& pair : localsToSet) {
                DelayedSetLocal delayed { currentCodeOrigin(), pair.first, pair.second, ImmediateNakedSet };
                m_setLocalQueue.append(delayed);
            }

            NEXT_OPCODE(op_catch);
        }

        case op_call:
            handleCall<OpCall>(currentInstruction, Call, CallMode::Regular, nextOpcodeIndex(), nullptr);
            ASSERT_WITH_MESSAGE(m_currentInstruction == currentInstruction, "handleCall, which may have inlined the callee, trashed m_currentInstruction");
            NEXT_OPCODE(op_call);

        case op_tail_call: {
            flushForReturn();
            Terminality terminality = handleCall<OpTailCall>(currentInstruction, TailCall, CallMode::Tail, nextOpcodeIndex(), nullptr);
            ASSERT_WITH_MESSAGE(m_currentInstruction == currentInstruction, "handleCall, which may have inlined the callee, trashed m_currentInstruction");
            // If the call is terminal then we should not parse any further bytecodes as the TailCall will exit the function.
            // If the call is not terminal, however, then we want the subsequent op_ret/op_jmp to update metadata and clean
            // things up.
            if (terminality == NonTerminal)
                NEXT_OPCODE(op_tail_call);
            else
                LAST_OPCODE_LINKED(op_tail_call);
            // We use LAST_OPCODE_LINKED instead of LAST_OPCODE because if the tail call was optimized, it may now be a jump to a bytecode index in a different InlineStackEntry.
        }

        case op_construct:
            handleCall<OpConstruct>(currentInstruction, Construct, CallMode::Construct, nextOpcodeIndex(), nullptr);
            ASSERT_WITH_MESSAGE(m_currentInstruction == currentInstruction, "handleCall, which may have inlined the callee, trashed m_currentInstruction");
            NEXT_OPCODE(op_construct);

        case op_super_construct: {
            auto bytecode = currentInstruction->as<OpSuperConstruct>();
            Node* callee = get(VirtualRegister(-bytecode.m_argv + CallFrameSlot::thisArgument));
            JSCell* function = callee->dynamicCastConstant<JSFunction*>();
            if (!function) {
                JSCell* cachedFunction = bytecode.metadata(codeBlock).m_cachedCallee.unvalidatedGet();
                if (cachedFunction && cachedFunction != JSCell::seenMultipleCalleeObjects() && !m_inlineStackTop->m_exitProfile.hasExitSite(m_currentIndex, BadConstantValue)) {
                    FrozenValue* frozen = m_graph.freeze(cachedFunction);
                    addToGraph(CheckIsConstant, OpInfo(frozen), callee);
                    function = cachedFunction;
                }
            }

            handleCall<OpSuperConstruct>(currentInstruction, Construct, CallMode::Construct, nextOpcodeIndex(), weakJSConstant(function));
            ASSERT_WITH_MESSAGE(m_currentInstruction == currentInstruction, "handleCall, which may have inlined the callee, trashed m_currentInstruction");
            NEXT_OPCODE(op_super_construct);
        }

        case op_call_varargs: {
            handleVarargsCall<OpCallVarargs>(currentInstruction, CallVarargs, CallMode::Regular);
            ASSERT_WITH_MESSAGE(m_currentInstruction == currentInstruction, "handleVarargsCall, which may have inlined the callee, trashed m_currentInstruction");
            NEXT_OPCODE(op_call_varargs);
        }

        case op_call_varargs_with_spread: {
            handleCallVarargsWithSpread(currentInstruction);
            ASSERT_WITH_MESSAGE(m_currentInstruction == currentInstruction, "handleCallVarargsWithSpread, which may have inlined the callee, trashed m_currentInstruction");
            NEXT_OPCODE(op_call_varargs_with_spread);
        }

        case op_tail_call_varargs: {
            flushForReturn();
            Terminality terminality = handleVarargsCall<OpTailCallVarargs>(currentInstruction, TailCallVarargs, CallMode::Tail);
            ASSERT_WITH_MESSAGE(m_currentInstruction == currentInstruction, "handleVarargsCall, which may have inlined the callee, trashed m_currentInstruction");
            // If the call is terminal then we should not parse any further bytecodes as the TailCall will exit the function.
            // If the call is not terminal, however, then we want the subsequent op_ret/op_jmp to update metadata and clean
            // things up.
            if (terminality == NonTerminal)
                NEXT_OPCODE(op_tail_call_varargs);
            else
                LAST_OPCODE(op_tail_call_varargs);
        }

        case op_construct_varargs: {
            handleVarargsCall<OpConstructVarargs>(currentInstruction, ConstructVarargs, CallMode::Construct);
            ASSERT_WITH_MESSAGE(m_currentInstruction == currentInstruction, "handleVarargsCall, which may have inlined the callee, trashed m_currentInstruction");
            NEXT_OPCODE(op_construct_varargs);
        }

        case op_super_construct_varargs: {
            auto bytecode = currentInstruction->as<OpSuperConstructVarargs>();
            Node* callee = get(bytecode.m_thisValue);
            JSCell* function = callee->dynamicCastConstant<JSFunction*>();
            if (!function) {
                JSCell* cachedFunction = bytecode.metadata(codeBlock).m_cachedCallee.unvalidatedGet();
                if (cachedFunction && cachedFunction != JSCell::seenMultipleCalleeObjects() && !m_inlineStackTop->m_exitProfile.hasExitSite(m_currentIndex, BadConstantValue)) {
                    FrozenValue* frozen = m_graph.freeze(cachedFunction);
                    addToGraph(CheckIsConstant, OpInfo(frozen), callee);
                    function = cachedFunction;
                }
            }
            handleVarargsCall<OpSuperConstructVarargs>(currentInstruction, ConstructVarargs, CallMode::Construct);
            ASSERT_WITH_MESSAGE(m_currentInstruction == currentInstruction, "handleVarargsCall, which may have inlined the callee, trashed m_currentInstruction");
            NEXT_OPCODE(op_super_construct_varargs);
        }

        case op_call_direct_eval: {
            auto bytecode = currentInstruction->as<OpCallDirectEval>();
            int registerOffset = -bytecode.m_argv;
            addCall(bytecode.m_dst, CallDirectEval, OpInfo(bytecode.m_lexicallyScopedFeatures), get(bytecode.m_callee), bytecode.m_argc, registerOffset, getPrediction(), get(bytecode.m_thisValue), get(bytecode.m_scope));
            NEXT_OPCODE(op_call_direct_eval);
        }

        case op_call_ignore_result:
            handleCall<OpCallIgnoreResult>(currentInstruction, Call, CallMode::Regular, nextOpcodeIndex(), nullptr);
            ASSERT_WITH_MESSAGE(m_currentInstruction == currentInstruction, "handleCall, which may have inlined the callee, trashed m_currentInstruction");
            NEXT_OPCODE(op_call_ignore_result);

        case op_iterator_open: {
            handleIteratorOpen(currentInstruction, nextOpcodeIndex());
            NEXT_OPCODE(op_iterator_open);
        }

        case op_iterator_next: {
            auto fusedBranch = findFusedBranch(currentInstruction->as<OpIteratorNext>().m_done, nextOpcodeIndex(), limit);
            handleIteratorNext(currentInstruction, nextOpcodeIndex(), fusedBranch);
            if (fusedBranch) {
                m_currentIndex = BytecodeIndex(fusedBranch->fallThrough);
                m_exitOK = false;
                return;
            }
            NEXT_OPCODE(op_iterator_next);
        }

        case op_iterator_close_check: {
            auto bytecode = currentInstruction->as<OpIteratorCloseCheck>();
            auto& metadata = bytecode.metadata(codeBlock);
            JSGlobalObject* globalObject = m_inlineStackTop->m_codeBlock->globalObjectFor(currentCodeOrigin());
            Node* iterator = get(bytecode.m_iterator);
            addToGraph(Phantom, get(bytecode.m_next));
            addToGraph(Phantom, get(bytecode.m_iterable));

            Node* hasNothingToClose = nullptr;
            auto addSentinel = [&](IterationMode mode, InlineWatchpointSet& watchpointSet, JSSentinel* sentinel) {
                if (!(metadata.m_seenModes & mode) || !watchpointSet.isStillValid())
                    return;
                m_graph.watchpoints().addLazily(watchpointSet);
                Node* isSentinel = addToGraph(CompareEqPtr, OpInfo(m_graph.freeze(sentinel)), iterator);
                hasNothingToClose = hasNothingToClose ? addToGraph(ArithBitOr, hasNothingToClose, isSentinel) : isSentinel;
            };
            addSentinel(IterationMode::FastArray, globalObject->arrayIteratorProtocolWatchpointSet(), m_vm->fastArraySentinel());
            addSentinel(IterationMode::FastString, globalObject->stringIteratorProtocolWatchpointSet(), m_vm->fastStringSentinel());

            if (hasNothingToClose) {
                emitExitOK();

                BasicBlock* nothingToCloseBlock = allocateUntargetableBlock();
                BasicBlock* closeBlock = allocateUntargetableBlock();
                BranchData* branchData = m_graph.m_branchData.add();
                branchData->taken = BranchTarget(nothingToCloseBlock);
                branchData->notTaken = BranchTarget(closeBlock);
                addToGraph(Branch, OpInfo(branchData), hasNothingToClose);

                m_currentBlock = nothingToCloseBlock;
                clearCaches();
                addJumpTo(m_currentIndex.offset() + jumpTarget(bytecode.m_targetLabel));

                m_currentBlock = closeBlock;
                clearCaches();
                keepUsesOfCurrentInstructionAlive(currentInstruction, m_currentIndex.checkpoint());
            }

            addToGraph(Check, Edge(get(bytecode.m_iterator), ObjectUse));
            NEXT_OPCODE(op_iterator_close_check);
        }

        case op_jeq_ptr: {
            auto bytecode = currentInstruction->as<OpJeqPtr>();
            JSValue constant = m_inlineStackTop->m_codeBlock->getConstant(bytecode.m_specialPointer);
            FrozenValue* frozenPointer = m_graph.freezeStrong(constant);
            ASSERT(frozenPointer->cell() == constant);
            unsigned relativeOffset = jumpTarget(bytecode.m_targetLabel);
            Node* child = get(bytecode.m_value);
            Node* condition = addToGraph(CompareEqPtr, OpInfo(frozenPointer), child);
            addToGraph(Branch, OpInfo(branchData(m_currentIndex.offset() + relativeOffset, m_currentIndex.offset() + currentInstruction->size())), condition);
            LAST_OPCODE(op_jeq_ptr);
        }

        case op_jneq_ptr: {
            auto bytecode = currentInstruction->as<OpJneqPtr>();
            FrozenValue* frozenPointer = m_graph.freezeStrong(m_inlineStackTop->m_codeBlock->getConstant(bytecode.m_specialPointer));
            unsigned relativeOffset = jumpTarget(bytecode.m_targetLabel);
            Node* child = get(bytecode.m_value);
            if (bytecode.metadata(codeBlock).m_hasJumped) {
                Node* condition = addToGraph(CompareEqPtr, OpInfo(frozenPointer), child);
                addToGraph(Branch, OpInfo(branchData(m_currentIndex.offset() + currentInstruction->size(), m_currentIndex.offset() + relativeOffset)), condition);
                LAST_OPCODE(op_jneq_ptr);
            }

            // We need to phantom any local that is live on the taken block but not live on the not-taken block. i.e. `set of locals
            // live at head of taken` - `set of locals live at head of not-taken`. Otherwise, there are no "uses" to preserve the
            // those locals for OSR after this point. Since computing this precisely is somewhat non-trivial, we instead Phantom
            // everything live at the head of the taken block.
            auto addFlushDirect = [&] (InlineCallFrame* inlineCallFrame, Operand operand) {
                // We don't need to flush anything here since that should be handled by the terminal of the not-taken block.
                UNUSED_PARAM(inlineCallFrame);
                ASSERT_UNUSED(operand, unmapOperand(inlineCallFrame, operand).isArgument() || operand == m_graph.m_codeBlock->scopeRegister());
            };
            auto addPhantomLocalDirect = [&] (InlineCallFrame*, Operand operand) { phantomLocalDirect(operand); };
            // The addPhantomLocalDirect part of flushForTerminal happens to be exactly what we want so let's just call that.
            flushForTerminalImpl(CodeOrigin(BytecodeIndex(m_currentIndex.offset() + relativeOffset), inlineCallFrame()), addFlushDirect, addPhantomLocalDirect);

            addToGraph(CheckIsConstant, OpInfo(frozenPointer), child);
            NEXT_OPCODE(op_jneq_ptr);
        }

        case op_resolve_scope: {
            auto bytecode = currentInstruction->as<OpResolveScope>();
            auto& metadata = bytecode.metadata(codeBlock);

            ResolveType resolveType;
            unsigned depth;
            JSScope* constantScope = nullptr;
            unsigned moduleImportSlot = 0;
            SymbolTable* symbolTable = nullptr;
            {
                ConcurrentJSLocker locker(m_inlineStackTop->m_profiledBlock->m_lock);
                resolveType = metadata.m_resolveType;
                depth = metadata.m_localScopeDepth;
                switch (resolveType) {
                case GlobalProperty:
                case GlobalVar:
                case GlobalPropertyWithVarInjectionChecks:
                case GlobalVarWithVarInjectionChecks:
                case GlobalLexicalVar:
                case GlobalLexicalVarWithVarInjectionChecks:
                    constantScope = metadata.m_constantScope.get();
                    break;
                case ModuleVar:
                    moduleImportSlot = metadata.m_moduleImportSlot;
                    if (auto* moduleProgramExecutable = dynamicDowncast<ModuleProgramExecutable>(m_inlineStackTop->executable()->topLevelExecutable()))
                        symbolTable = moduleProgramExecutable->moduleEnvironmentSymbolTable();
                    break;
                case ResolvedClosureVar:
                case ClosureVar:
                case ClosureVarWithVarInjectionChecks:
                    symbolTable = metadata.m_symbolTable.get();
                    break;
                default:
                    break;
                }
            }

            if (needsDynamicLookup(resolveType, op_resolve_scope)) {
                unsigned identifierNumber = m_inlineStackTop->m_identifierRemap[bytecode.m_var];
                set(bytecode.m_dst, addToGraph(ResolveScope, OpInfo(identifierNumber), get(bytecode.m_scope)));
                NEXT_OPCODE(op_resolve_scope);
            }

            // get_from_scope and put_to_scope depend on this watchpoint forcing OSR exit, so they don't add their own watchpoints.
            if (needsVarInjectionChecks(resolveType))
                m_graph.watchpoints().addLazily(m_inlineStackTop->m_codeBlock->globalObject()->varInjectionWatchpointSet());

            if (resolveType == GlobalProperty || resolveType == GlobalPropertyWithVarInjectionChecks) {
                JSGlobalObject* globalObject = m_inlineStackTop->m_codeBlock->globalObject();
                unsigned identifierNumber = m_inlineStackTop->m_identifierRemap[bytecode.m_var];
                if (!m_graph.watchGlobalProperty(globalObject, identifierNumber))
                    addToGraph(ForceOSRExit);
            }

            switch (resolveType) {
            case GlobalProperty:
            case GlobalVar:
            case GlobalPropertyWithVarInjectionChecks:
            case GlobalVarWithVarInjectionChecks:
            case GlobalLexicalVar:
            case GlobalLexicalVarWithVarInjectionChecks: {
                RELEASE_ASSERT(constantScope);
                RELEASE_ASSERT(constantScope == JSScope::constantScopeForCodeBlock(resolveType, m_inlineStackTop->m_codeBlock));
                set(bytecode.m_dst, weakJSConstant(constantScope));
                addToGraph(Phantom, get(bytecode.m_scope));
                break;
            }
            case ModuleVar: {
                // The exporting environment is the importing module environment's import
                // slot `depth` scopes up. With one importing environment (its symbol
                // table's singleton) the filled slot is a constant; otherwise it is a
                // closure-variable-like load that Graph::tryGetConstantClosureVar can still
                // fold once the scope is known. An empty slot exits to the baseline slow
                // path, which fills it.
                Node* localBase = get(bytecode.m_scope);
                addToGraph(Phantom, localBase);
                if (symbolTable) {
                    if (JSScope* scope = symbolTable->singleton().inferredValue()) {
                        if (JSModuleEnvironment* exporter = uncheckedDowncast<JSModuleEnvironment>(scope)->importSlot(moduleImportSlot - JSModuleEnvironment::importSlotScopeOffset(symbolTable, 0).offset()).get()) {
                            m_graph.watchpoints().addLazily(m_graph, symbolTable);
                            set(bytecode.m_dst, weakJSConstant(exporter));
                            break;
                        }
                    }
                }
                for (unsigned n = depth; n--;)
                    localBase = addToGraph(SkipScope, localBase);
                Node* exporter = addToGraph(GetClosureVar, OpInfo(moduleImportSlot), OpInfo(SpecObjectOther), localBase);
                // Empty (not filled yet: exit and let the baseline slow path fill it) or the exporting
                // JSModuleEnvironment; get_from_scope's KnownCellUse of this scope relies on nothing else being stored there.
                addToGraph(CheckNotEmpty, exporter);
                set(bytecode.m_dst, exporter);
                break;
            }
            case ResolvedClosureVar:
            case ClosureVar:
            case ClosureVarWithVarInjectionChecks: {
                Node* localBase = get(bytecode.m_scope);
                addToGraph(Phantom, localBase); // OSR exit cannot handle resolve_scope on a DCE'd scope.
                
                // We have various forms of constant folding here. This is necessary to avoid
                // spurious recompiles in dead-but-foldable code.

                if (symbolTable) {
                    if (JSScope* scope = symbolTable->singleton().inferredValue()) {
                        m_graph.watchpoints().addLazily(m_graph, symbolTable);
                        set(bytecode.m_dst, weakJSConstant(scope));
                        break;
                    }
                }
                if (JSScope* scope = localBase->dynamicCastConstant<JSScope*>()) {
                    for (unsigned n = depth; n--;)
                        scope = scope->next();
                    set(bytecode.m_dst, weakJSConstant(scope));
                    break;
                }
                for (unsigned n = depth; n--;)
                    localBase = addToGraph(SkipScope, localBase);
                set(bytecode.m_dst, localBase);
                break;
            }
            case UnresolvedProperty:
            case UnresolvedPropertyWithVarInjectionChecks: {
                addToGraph(Phantom, get(bytecode.m_scope));
                addToGraph(ForceOSRExit);
                set(bytecode.m_dst, addToGraph(JSConstant, OpInfo(m_constantNull)));
                break;
            }
            case LazyClosureVar:
            case ResolvedLazyClosureVar:
            case Dynamic:
                RELEASE_ASSERT_NOT_REACHED();
                break;
            }
            NEXT_OPCODE(op_resolve_scope);
        }
        case op_resolve_scope_for_hoisting_func_decl_in_eval: {
            auto bytecode = currentInstruction->as<OpResolveScopeForHoistingFuncDeclInEval>();
            unsigned identifierNumber = m_inlineStackTop->m_identifierRemap[bytecode.m_property];
            set(bytecode.m_dst, addToGraph(ResolveScopeForHoistingFuncDeclInEval, OpInfo(identifierNumber), get(bytecode.m_scope)));

            NEXT_OPCODE(op_resolve_scope_for_hoisting_func_decl_in_eval);
        }

        case op_get_from_scope: {
            auto bytecode = currentInstruction->as<OpGetFromScope>();
            auto& metadata = bytecode.metadata(codeBlock);
            unsigned identifierNumber = m_inlineStackTop->m_identifierRemap[bytecode.m_var];
            UniquedStringImpl* uid = m_graph.identifiers()[identifierNumber];

            ResolveType resolveType;
            GetPutInfo getPutInfo(0);
            Structure* structure = nullptr;
            InlineWatchpointSet* watchpoints = nullptr;
            uintptr_t operand;
            {
                ConcurrentJSLocker locker(m_inlineStackTop->m_profiledBlock->m_lock);
                getPutInfo = metadata.m_getPutInfo;
                resolveType = getPutInfo.resolveType();
                if (resolveType == GlobalProperty || resolveType == GlobalPropertyWithVarInjectionChecks)
                    structure = metadata.m_structureID.get();
                operand = metadata.m_operand;
            }

            // The metadata of op_get_from_scope does not keep the variable's watchpoint set; the entry in the scope's symbol table has it.
            if (resolveType == GlobalVar || resolveType == GlobalVarWithVarInjectionChecks || resolveType == GlobalLexicalVar || resolveType == GlobalLexicalVarWithVarInjectionChecks) {
                JSGlobalObject* globalObject = m_inlineStackTop->m_codeBlock->globalObject();
                SymbolTable* symbolTable = (resolveType == GlobalVar || resolveType == GlobalVarWithVarInjectionChecks) ? globalObject->symbolTable() : globalObject->globalLexicalEnvironment()->symbolTable();
                ConcurrentJSLocker locker(symbolTable->m_lock);
                auto iter = symbolTable->find(locker, uid);
                if (iter != symbolTable->end(locker))
                    watchpoints = iter->value.watchpointSet();
            }

            if (needsDynamicLookup(resolveType, op_get_from_scope)) {
                uint64_t opInfo1 = makeDynamicVarOpInfo(identifierNumber, getPutInfo.operand());
                SpeculatedType prediction = getPrediction();
                set(bytecode.m_dst,
                    addToGraph(GetDynamicVar, OpInfo(opInfo1), OpInfo(prediction), get(bytecode.m_scope)));
                NEXT_OPCODE(op_get_from_scope);
            }

            JSGlobalObject* globalObject = m_inlineStackTop->m_codeBlock->globalObject();

            switch (resolveType) {
            case GlobalProperty:
            case GlobalPropertyWithVarInjectionChecks: {
                if (!m_graph.watchGlobalProperty(globalObject, identifierNumber))
                    addToGraph(ForceOSRExit);

                SpeculatedType prediction = getPrediction();

                CacheableIdentifier identifier = CacheableIdentifier::createFromIdentifierOwnedByCodeBlock(m_inlineStackTop->m_profiledBlock, uid);

                // op_get_from_scope for a global property should walk the
                // proto chain of the global object searching for the desired property
                GetByStatus::LookupMode lookupMode = GetByStatus::LookupMode::Normal;
                GetByStatus status = GetByStatus::computeFor(m_inlineStackTop->m_profiledBlock, m_currentIndex, globalObject, structure, identifier, lookupMode);

                if (status.state() != GetByStatus::Simple
                    || status.numVariants() != 1
                    || status[0].structureSet().size() != 1) {
                    auto* data = m_graph.m_getByIdData.add(GetByIdData { identifier, CacheType::GetByIdSelf });
#if USE(BUN_JSC_ADDITIONS)
                    data->m_throwsIfAbsent = getPutInfo.resolveMode() == ThrowIfNotFound;
#endif
                    set(bytecode.m_dst, addToGraph(GetByIdFlush, OpInfo(data), OpInfo(prediction), get(bytecode.m_scope)));
                    break;
                }

                Node* base = weakJSConstant(globalObject);
                Node* result = load(prediction, base, base, identifierNumber, status[0]);
                addToGraph(Phantom, get(bytecode.m_scope));
                set(bytecode.m_dst, result);
                break;
            }
            case GlobalVar:
            case GlobalVarWithVarInjectionChecks:
            case GlobalLexicalVar:
            case GlobalLexicalVarWithVarInjectionChecks: {
                addToGraph(Phantom, get(bytecode.m_scope));
                if (watchpoints && watchpoints->state() == IsWatched) {
                    // This has a fun concurrency story. There is the possibility of a race in two
                    // directions:
                    //
                    // We see that the set IsWatched, but in the meantime it gets invalidated: this is
                    // fine because if we saw that it IsWatched then we add a watchpoint. If it gets
                    // invalidated, then this compilation is invalidated. Note that in the meantime we
                    // may load an absurd value from the global object. It's fine to load an absurd
                    // value if the compilation is invalidated anyway.
                    //
                    // We see that the set IsWatched, but the value isn't yet initialized: this isn't
                    // possible because of the ordering of operations.
                    //
                    // Here's how we order operations:
                    //
                    // Main thread stores to the global object: always store a value first, and only
                    // after that do we touch the watchpoint set. There is a fence in the touch, that
                    // ensures that the store to the global object always happens before the touch on the
                    // set.
                    //
                    // Compilation thread: always first load the state of the watchpoint set, and then
                    // load the value. The fence below ensures that the load of the state happens before
                    // our load of the value.
                    //
                    // Finalizing compilation: this happens on the main thread and synchronously checks
                    // validity of all watchpoint sets.
                    //
                    // We will only perform optimizations if the load of the state yields IsWatched. That
                    // means that at least one store would have happened to initialize the original value
                    // of the variable (that is, the value we'd like to constant fold to). There may be
                    // other stores that happen after that, but those stores will invalidate the
                    // watchpoint set and also the compilation.
                    WTF::loadLoadFence();
                    
                    // Note that we need to use the operand, which is a direct pointer at the global,
                    // rather than looking up the global by doing variableAt(offset). That's because the
                    // internal data structures of JSSegmentedVariableObject are not thread-safe even
                    // though accessing the global itself is. The segmentation involves a vector spine
                    // that resizes with malloc/free, so if new globals unrelated to the one we are
                    // reading are added, we might access freed memory if we do variableAt().
                    WriteBarrier<Unknown>* pointer = std::bit_cast<WriteBarrier<Unknown>*>(operand);
                    JSValue value = pointer->get();
                    if (value) {
                        m_graph.watchpoints().addLazily(*watchpoints);
                        set(bytecode.m_dst, weakJSConstant(value));
                        break;
                    }
                }
                
                SpeculatedType prediction = getPrediction();
                NodeType nodeType;
                if (resolveType == GlobalVar || resolveType == GlobalVarWithVarInjectionChecks)
                    nodeType = GetGlobalVar;
                else
                    nodeType = GetGlobalLexicalVariable;
                Node* value = addToGraph(nodeType, OpInfo(operand), OpInfo(prediction));
                if (resolveType == GlobalLexicalVar || resolveType == GlobalLexicalVarWithVarInjectionChecks)
                    addToGraph(CheckNotEmpty, value);
                set(bytecode.m_dst, value);
                break;
            }
            case ResolvedClosureVar:
            case ClosureVar:
            case ClosureVarWithVarInjectionChecks: {
                Node* scopeNode = get(bytecode.m_scope);
                
                // Ideally we wouldn't have to do this Phantom. But:
                //
                // For the constant case: we must do it because otherwise we would have no way of knowing
                // that the scope is live at OSR here.
                //
                // For the non-constant case: GetClosureVar could be DCE'd, but baseline's implementation
                // won't be able to handle an Undefined scope.
                addToGraph(Phantom, scopeNode);
                
                // Constant folding in the bytecode parser is important for performance. This may not
                // have executed yet. If it hasn't, then we won't have a prediction. Lacking a
                // prediction, we'd otherwise think that it has to exit. Then when it did execute, we
                // would recompile. But if we can fold it here, we avoid the exit.
                if (JSValue value = m_graph.tryGetConstantClosureVar(scopeNode, ScopeOffset(operand))) {
                    set(bytecode.m_dst, weakJSConstant(value));
                    break;
                }

                SpeculatedType prediction = SpecNone;
                if (bytecode.m_getPutInfo.resolveType() == ResolvedClosureVar)
                    prediction = resolvedClosureVarPrediction(getPredictionWithoutOSRExit());
                else
                    prediction = getPrediction();
                set(bytecode.m_dst, addToGraph(GetClosureVar, OpInfo(operand), OpInfo(prediction), scopeNode));
                break;
            }
            case LazyClosureVar: {
                Node* scopeNode = get(bytecode.m_scope);
                addToGraph(Phantom, scopeNode); // As for ClosureVar.

                if (JSValue value = m_graph.tryGetConstantClosureVar(scopeNode, ScopeOffset(operand))) {
                    set(bytecode.m_dst, weakJSConstant(value));
                    break;
                }

                // A slot of a given environment never goes back to being empty once it has held a value.
                SpeculatedType prediction;
                if (Options::predictFunctionForUnprofiledLazyClosureVarForTesting()) [[unlikely]] {
                    prediction = getPredictionWithoutOSRExit();
                    if (prediction == SpecNone)
                        prediction = SpecFunction;
                } else
                    prediction = getPrediction();
                NodeType op = GetLazyClosureVar;
                if (auto* environment = scopeNode->dynamicCastConstant<JSLexicalEnvironment*>()) {
                    if (environment->isValidScopeOffset(ScopeOffset(operand)) && environment->variableAt(ScopeOffset(operand)).get())
                        op = GetClosureVar;
                }
                set(bytecode.m_dst, addToGraph(op, OpInfo(operand), OpInfo(prediction), scopeNode));
                break;
            }
            case UnresolvedProperty:
            case UnresolvedPropertyWithVarInjectionChecks:
            case ModuleVar:
            case ResolvedLazyClosureVar:
            case Dynamic:
                RELEASE_ASSERT_NOT_REACHED();
                break;
            }
            NEXT_OPCODE(op_get_from_scope);
        }

        case op_put_to_scope: {
            auto bytecode = currentInstruction->as<OpPutToScope>();
            auto& metadata = bytecode.metadata(codeBlock);
            unsigned identifierNumber = bytecode.m_var;
            if (identifierNumber != UINT_MAX)
                identifierNumber = m_inlineStackTop->m_identifierRemap[identifierNumber];
            UniquedStringImpl* uid;
            if (identifierNumber != UINT_MAX)
                uid = m_graph.identifiers()[identifierNumber];
            else
                uid = nullptr;
            
            ResolveType resolveType;
            GetPutInfo getPutInfo(0);
            Structure* structure = nullptr;
            InlineWatchpointSet* watchpoints = nullptr;
            uintptr_t operand;
            {
                ConcurrentJSLocker locker(m_inlineStackTop->m_profiledBlock->m_lock);
                getPutInfo = metadata.m_getPutInfo;
                resolveType = getPutInfo.resolveType();
                if (resolveType == GlobalVar || resolveType == GlobalVarWithVarInjectionChecks || resolveType == ResolvedClosureVar || resolveType == GlobalLexicalVar || resolveType == GlobalLexicalVarWithVarInjectionChecks)
                    watchpoints = metadata.m_watchpointSet;
                else if (resolveType == GlobalProperty || resolveType == GlobalPropertyWithVarInjectionChecks)
                    structure = metadata.m_structureID.get();
                operand = metadata.m_operand;
            }

            JSGlobalObject* globalObject = m_inlineStackTop->m_codeBlock->globalObject();

            if (needsDynamicLookup(resolveType, op_put_to_scope)) {
                ASSERT(identifierNumber != UINT_MAX);
                uint64_t opInfo1 = makeDynamicVarOpInfo(identifierNumber, getPutInfo.operand());
                addToGraph(PutDynamicVar, OpInfo(opInfo1), OpInfo(getPutInfo.ecmaMode()), get(bytecode.m_scope), get(bytecode.m_value));
                NEXT_OPCODE(op_put_to_scope);
            }

            switch (resolveType) {
            case GlobalProperty:
            case GlobalPropertyWithVarInjectionChecks: {
                if (!m_graph.watchGlobalProperty(globalObject, identifierNumber))
                    addToGraph(ForceOSRExit);

                PutByStatus status;
                if (uid)
                    status = PutByStatus::computeFor(m_inlineStackTop->m_profiledBlock, m_currentIndex, globalObject, structure, CacheableIdentifier::createFromIdentifierOwnedByCodeBlock(m_inlineStackTop->m_profiledBlock, uid), false, PrivateFieldPutKind::none());
                else
                    status = PutByStatus(PutByStatus::LikelyTakesSlowPath);
                if (status.numVariants() != 1
                    || status[0].kind() != PutByVariant::Replace
                    || status[0].structure().size() != 1) {
#if USE(BUN_JSC_ADDITIONS)
                    // A store by id adds a property that is gone. This store throws a ReferenceError then.
                    if (uid && getPutInfo.resolveMode() == ThrowIfNotFound) {
                        addToGraph(PutDynamicVar, OpInfo(makeDynamicVarOpInfo(identifierNumber, getPutInfo.operand())), OpInfo(getPutInfo.ecmaMode()), get(bytecode.m_scope), get(bytecode.m_value));
                        break;
                    }
#endif
                    addToGraph(PutById, OpInfo(CacheableIdentifier::createFromIdentifierOwnedByCodeBlock(m_inlineStackTop->m_profiledBlock, uid)), OpInfo(bytecode.m_getPutInfo.ecmaMode()), get(bytecode.m_scope), get(bytecode.m_value));
                    break;
                }
                Node* base = weakJSConstant(globalObject);
                replace(base, identifierNumber, status[0], get(bytecode.m_value));
                // Keep scope alive until after put.
                addToGraph(Phantom, get(bytecode.m_scope));
                break;
            }
            case GlobalLexicalVar:
            case GlobalLexicalVarWithVarInjectionChecks:
            case GlobalVar:
            case GlobalVarWithVarInjectionChecks: {
                if (!isInitialization(getPutInfo.initializationMode()) && (resolveType == GlobalLexicalVar || resolveType == GlobalLexicalVarWithVarInjectionChecks)) {
                    SpeculatedType prediction = SpecEmpty;
                    Node* value = addToGraph(GetGlobalLexicalVariable, OpInfo(operand), OpInfo(prediction));
                    addToGraph(CheckNotEmpty, value);
                }
                if (resolveType == GlobalVar || resolveType == GlobalVarWithVarInjectionChecks)
                    m_graph.watchpoints().addLazily(globalObject->varReadOnlyWatchpointSet());

                JSSegmentedVariableObject* scopeObject = uncheckedDowncast<JSSegmentedVariableObject>(JSScope::constantScopeForCodeBlock(resolveType, m_inlineStackTop->m_codeBlock));
                Node* valueNode = get(bytecode.m_value);
                addToGraph(PutGlobalVariable, OpInfo(operand), weakJSConstant(scopeObject), valueNode);
                if (watchpoints && watchpoints->state() != IsInvalidated) {
                    // Must happen after the store. See comment for GetGlobalVar.
                    addToGraph(NotifyWrite, OpInfo(watchpoints));
                }
                // Keep scope alive until after put.
                addToGraph(Phantom, get(bytecode.m_scope));
                break;
            }
            case ResolvedClosureVar:
            case ClosureVar:
            case ClosureVarWithVarInjectionChecks: {
                Node* scopeNode = get(bytecode.m_scope);
                Node* valueNode = get(bytecode.m_value);

                addToGraph(PutClosureVar, OpInfo(operand), scopeNode, valueNode);

                if (watchpoints && watchpoints->state() != IsInvalidated) {
                    // Must happen after the store. See comment for GetGlobalVar.
                    addToGraph(NotifyWrite, OpInfo(watchpoints));
                }

                // Keep scope alive until after put.
                addToGraph(Phantom, scopeNode);
                break;
            }

            case ModuleVar:
                // Need not to keep "scope" and "value" register values here by Phantom because
                // they are not used in LLInt / baseline op_put_to_scope with ModuleVar.
                addToGraph(ForceOSRExit);
                break;

            case Dynamic:
            case LazyClosureVar:
            case ResolvedLazyClosureVar:
            case UnresolvedProperty:
            case UnresolvedPropertyWithVarInjectionChecks:
                RELEASE_ASSERT_NOT_REACHED();
                break;
            }
            NEXT_OPCODE(op_put_to_scope);
        }

        case op_loop_hint: {
            // Baseline->DFG OSR jumps between loop hints. The DFG assumes that Baseline->DFG
            // OSR can only happen at basic block boundaries. Assert that these two statements
            // are compatible.
            RELEASE_ASSERT(m_currentIndex == blockBegin);
            
            // We never do OSR into an inlined code block. That could not happen, since OSR
            // looks up the code block that is the replacement for the baseline JIT code
            // block. Hence, machine code block = true code block = not inline code block.
            if (!m_inlineStackTop->m_caller)
                m_currentBlock->isOSRTarget = true;

            addToGraph(LoopHint);
            NEXT_OPCODE(op_loop_hint);
        }
        
        case op_check_traps: {
            handleCheckTraps();
            NEXT_OPCODE(op_check_traps);
        }

        case op_nop: {
            addToGraph(Check); // We add a nop here so that basic block linking doesn't break.
            NEXT_OPCODE(op_nop);
        }

        case op_super_sampler_begin: {
            addToGraph(SuperSamplerBegin);
            NEXT_OPCODE(op_super_sampler_begin);
        }

        case op_super_sampler_end: {
            addToGraph(SuperSamplerEnd);
            NEXT_OPCODE(op_super_sampler_end);
        }

        case op_create_lexical_environment: {
            auto bytecode = currentInstruction->as<OpCreateLexicalEnvironment>();
            ASSERT(bytecode.m_symbolTable.isConstant() && bytecode.m_initialValue.isConstant());
            FrozenValue* symbolTable = m_graph.freezeStrong(m_inlineStackTop->m_codeBlock->getConstant(bytecode.m_symbolTable));
            FrozenValue* initialValue = m_graph.freezeStrong(m_inlineStackTop->m_codeBlock->getConstant(bytecode.m_initialValue));
            Node* scope = get(bytecode.m_scope);
            Node* lexicalEnvironment = addToGraph(CreateActivation, OpInfo(symbolTable), OpInfo(initialValue), scope);
            set(bytecode.m_dst, lexicalEnvironment);
            NEXT_OPCODE(op_create_lexical_environment);
        }

        case op_save_generator_locals: {
            auto bytecode = currentInstruction->as<OpSaveGeneratorLocals>();
            Node* frameNode = get(bytecode.m_frame);
            NodeType putOp = codeBlock->codeType() == ModuleCode ? PutClosureVar : PutInternalField;
            forEachLiveGeneratorLocal(codeBlock, bytecode, [&](VirtualRegister local, unsigned slot) {
                addToGraph(putOp, OpInfo(slot), frameNode, get(local));
                emitExitOK();
            });
            forEachClearedGeneratorSlot(codeBlock, bytecode, [&](unsigned slot) {
                addToGraph(putOp, OpInfo(slot), frameNode, jsConstant(jsUndefined()));
                emitExitOK();
            });
            addToGraph(Phantom, frameNode);
            NEXT_OPCODE(op_save_generator_locals);
        }

        case op_restore_generator_locals: {
            auto bytecode = currentInstruction->as<OpRestoreGeneratorLocals>();
            Node* frameNode = get(bytecode.m_frame);
            addToGraph(Phantom, frameNode);
            NodeType getOp = codeBlock->codeType() == ModuleCode ? GetClosureVar : GetInternalField;
            unsigned valueProfile = bytecode.m_valueProfile;
            forEachLiveGeneratorLocal(codeBlock, bytecode, [&](VirtualRegister local, unsigned slot) {
                SpeculatedType prediction = m_inlineStackTop->m_profiledBlock->valueProfileForOffset(valueProfile++).computeUpdatedPrediction();
                prediction = resolvedClosureVarPrediction(fuzzPrediction(m_inlineStackTop->m_profiledBlock, currentCodeOrigin(), prediction));
                set(local, addToGraph(getOp, OpInfo(slot), OpInfo(prediction), frameNode), ImmediateSetWithFlush);
                emitExitOK();
            });
            NEXT_OPCODE(op_restore_generator_locals);
        }

        case op_push_with_scope: {
            auto bytecode = currentInstruction->as<OpPushWithScope>();
            Node* currentScope = get(bytecode.m_currentScope);
            Node* object = get(bytecode.m_newScope);
            set(bytecode.m_dst, addToGraph(PushWithScope, currentScope, object));
            NEXT_OPCODE(op_push_with_scope);
        }

        case op_get_parent_scope: {
            auto bytecode = currentInstruction->as<OpGetParentScope>();
            Node* currentScope = get(bytecode.m_scope);
            Node* newScope = addToGraph(SkipScope, currentScope);
            set(bytecode.m_dst, newScope);
            addToGraph(Phantom, currentScope);
            NEXT_OPCODE(op_get_parent_scope);
        }

        case op_get_scope: {
            // Help the later stages a bit by doing some small constant folding here. Note that this
            // only helps for the first basic block. It's extremely important not to constant fold
            // loads from the scope register later, as that would prevent the DFG from tracking the
            // bytecode-level liveness of the scope register.
            auto bytecode = currentInstruction->as<OpGetScope>();
            handleGetScope(bytecode.m_dst);
            NEXT_OPCODE(op_get_scope);
        }

        case op_argument_count: {
            auto bytecode = currentInstruction->as<OpArgumentCount>();
            Node* sub = addToGraph(ArithSub, OpInfo(Arith::Unchecked), OpInfo(SpecInt32Only), getArgumentCount(), addToGraph(JSConstant, OpInfo(m_constantOne)));
            set(bytecode.m_dst, sub);
            NEXT_OPCODE(op_argument_count);
        }

        case op_create_direct_arguments: {
            auto bytecode = currentInstruction->as<OpCreateDirectArguments>();
            noticeArgumentsUse();
            Node* createArguments = addToGraph(CreateDirectArguments);
            set(bytecode.m_dst, createArguments);
            NEXT_OPCODE(op_create_direct_arguments);
        }
            
        case op_create_scoped_arguments: {
            auto bytecode = currentInstruction->as<OpCreateScopedArguments>();
            noticeArgumentsUse();
            Node* createArguments = addToGraph(CreateScopedArguments, get(bytecode.m_scope));
            set(bytecode.m_dst, createArguments);
            NEXT_OPCODE(op_create_scoped_arguments);
        }

        case op_create_cloned_arguments: {
            auto bytecode = currentInstruction->as<OpCreateClonedArguments>();
            noticeArgumentsUse();
            Node* createArguments = addToGraph(CreateClonedArguments);
            set(bytecode.m_dst, createArguments);
            NEXT_OPCODE(op_create_cloned_arguments);
        }

        case op_get_from_arguments: {
            auto bytecode = currentInstruction->as<OpGetFromArguments>();
            set(bytecode.m_dst,
                addToGraph(
                    GetFromArguments,
                    OpInfo(bytecode.m_index),
                    OpInfo(getPrediction()),
                    get(bytecode.m_arguments)));
            NEXT_OPCODE(op_get_from_arguments);
        }
            
        case op_put_to_arguments: {
            auto bytecode = currentInstruction->as<OpPutToArguments>();
            addToGraph(
                PutToArguments,
                OpInfo(bytecode.m_index),
                get(bytecode.m_arguments),
                get(bytecode.m_value));
            NEXT_OPCODE(op_put_to_arguments);
        }

        case op_get_argument: {
            auto bytecode = currentInstruction->as<OpGetArgument>();
            InlineCallFrame* inlineCallFrame = this->inlineCallFrame();
            Node* argument;
            int32_t argumentIndexIncludingThis = bytecode.m_index;
            if (inlineCallFrame && !inlineCallFrame->isVarargs()) {
                int32_t argumentCountIncludingThisWithFixup = inlineCallFrame->m_argumentsWithFixup.size();
                if (argumentIndexIncludingThis < argumentCountIncludingThisWithFixup)
                    argument = get(virtualRegisterForArgumentIncludingThis(argumentIndexIncludingThis));
                else
                    argument = addToGraph(JSConstant, OpInfo(m_constantUndefined));
            } else
                argument = addToGraph(GetArgument, OpInfo(argumentIndexIncludingThis), OpInfo(getPrediction()));
            set(bytecode.m_dst, argument);
            NEXT_OPCODE(op_get_argument);
        }
        case op_new_async_generator_func:
            handleNewFunc(NewAsyncGeneratorFunction, currentInstruction->as<OpNewAsyncGeneratorFunc>());
            NEXT_OPCODE(op_new_async_generator_func);
        case op_new_func:
            handleNewFunc(NewFunction, currentInstruction->as<OpNewFunc>());
            NEXT_OPCODE(op_new_func);
        case op_new_generator_func:
            handleNewFunc(NewGeneratorFunction, currentInstruction->as<OpNewGeneratorFunc>());
            NEXT_OPCODE(op_new_generator_func);
        case op_new_async_func:
            handleNewFunc(NewAsyncFunction, currentInstruction->as<OpNewAsyncFunc>());
            NEXT_OPCODE(op_new_async_func);

        case op_new_func_exp:
            handleNewFuncExp(NewFunction, currentInstruction->as<OpNewFuncExp>());
            NEXT_OPCODE(op_new_func_exp);
        case op_new_generator_func_exp:
            handleNewFuncExp(NewGeneratorFunction, currentInstruction->as<OpNewGeneratorFuncExp>());
            NEXT_OPCODE(op_new_generator_func_exp);
        case op_new_async_generator_func_exp:
            handleNewFuncExp(NewAsyncGeneratorFunction, currentInstruction->as<OpNewAsyncGeneratorFuncExp>());
            NEXT_OPCODE(op_new_async_generator_func_exp);
        case op_new_async_func_exp:
            handleNewFuncExp(NewAsyncFunction, currentInstruction->as<OpNewAsyncFuncExp>());
            NEXT_OPCODE(op_new_async_func_exp);

        case op_set_function_name: {
            auto bytecode = currentInstruction->as<OpSetFunctionName>();
            Node* func = get(bytecode.m_function);
            Node* name = get(bytecode.m_name);
            addToGraph(SetFunctionName, func, name);
            NEXT_OPCODE(op_set_function_name);
        }

        case op_async_iterator_open: {
            handleAsyncIteratorOpen(currentInstruction, nextOpcodeIndex());
            NEXT_OPCODE(op_async_iterator_open);
        }

        case op_async_iterator_next: {
            handleAsyncIteratorNext(currentInstruction, nextOpcodeIndex());
            NEXT_OPCODE(op_async_iterator_next);
        }

        case op_typeof: {
            auto bytecode = currentInstruction->as<OpTypeof>();
            set(bytecode.m_dst, addToGraph(TypeOf, get(bytecode.m_value)));
            NEXT_OPCODE(op_typeof);
        }

        case op_to_number: {
            auto bytecode = currentInstruction->as<OpToNumber>();
            Node* value = get(bytecode.m_operand);
            set(bytecode.m_dst, makeSafe(addToGraph(ToNumber, OpInfo(0), OpInfo(), value)));
            NEXT_OPCODE(op_to_number);
        }

        case op_to_numeric: {
            auto bytecode = currentInstruction->as<OpToNumeric>();
            Node* value = get(bytecode.m_operand);
            set(bytecode.m_dst, makeSafe(addToGraph(ToNumeric, OpInfo(0), OpInfo(), value)));
            NEXT_OPCODE(op_to_numeric);
        }

        case op_to_string: {
            auto bytecode = currentInstruction->as<OpToString>();
            Node* value = get(bytecode.m_operand);
            set(bytecode.m_dst, addToGraph(ToString, value));
            NEXT_OPCODE(op_to_string);
        }

        case op_to_object: {
            auto bytecode = currentInstruction->as<OpToObject>();
            SpeculatedType prediction = getPrediction();
            Node* value = get(bytecode.m_operand);
            unsigned identifierNumber = m_inlineStackTop->m_identifierRemap[bytecode.m_message];
            set(bytecode.m_dst, addToGraph(ToObject, OpInfo(identifierNumber), OpInfo(prediction), value));
            NEXT_OPCODE(op_to_object);
        }

        case op_in_by_val: {
            auto bytecode = currentInstruction->as<OpInByVal>();
            Node* base = get(bytecode.m_base);
            Node* property = get(bytecode.m_property);
            bool compiledAsInById = false;

            InByStatus status = InByStatus::computeFor(
                m_inlineStackTop->m_profiledBlock, m_inlineStackTop->m_baselineMap,
                m_icContextStack, currentCodeOrigin());
            if (!m_inlineStackTop->m_exitProfile.hasExitSite(m_currentIndex, BadIdent)
                && !m_inlineStackTop->m_exitProfile.hasExitSite(m_currentIndex, BadStringType)
                && !m_inlineStackTop->m_exitProfile.hasExitSite(m_currentIndex, BadType)
                && !m_inlineStackTop->m_exitProfile.hasExitSite(m_currentIndex, BadConstantValue)) {
                if (CacheableIdentifier identifier = status.singleIdentifier()) {
                    UniquedStringImpl* uid = identifier.uid();
                    m_graph.identifiers().ensure(uid);
                    if (identifier.isCell()) {
                        FrozenValue* frozen = m_graph.freezeStrong(identifier.cell());
                        if (identifier.isSymbolCell())
                            addToGraph(CheckIsConstant, OpInfo(frozen), property);
                        else
                            addToGraph(CheckIdent, OpInfo(uid), property);
                    } else
                        addToGraph(CheckIdent, OpInfo(uid), property);

                    handleInById(bytecode.m_dst, base, identifier, status, nextOpcodeIndex());
                    compiledAsInById = true;
                }
            }

            if (!compiledAsInById) {
                if (status.isProxyObject()) {
                    if (handleIndexedProxyObjectIn(bytecode.m_dst, base, property, status, nextOpcodeIndex())) {
                        NEXT_OPCODE(op_in_by_val);
                    }
                }
                ArrayMode arrayMode = getArrayMode(bytecode.metadata(codeBlock).m_arrayProfile, Array::Read);
                set(bytecode.m_dst, addToGraph(status.isMegamorphic() ? InByValMegamorphic : InByVal, OpInfo(arrayMode.asWord()), base, property));
            }
            NEXT_OPCODE(op_in_by_val);
        }

        case op_in_by_id: {
            auto bytecode = currentInstruction->as<OpInById>();
            Node* base = get(bytecode.m_base);
            unsigned identifierNumber = m_inlineStackTop->m_identifierRemap[bytecode.m_property];
            UniquedStringImpl* uid = m_graph.identifiers()[identifierNumber];
            InByStatus status = InByStatus::computeFor(
                m_inlineStackTop->m_profiledBlock, m_inlineStackTop->m_baselineMap,
                m_icContextStack, currentCodeOrigin());
            handleInById(bytecode.m_dst, base, CacheableIdentifier::createFromIdentifierOwnedByCodeBlock(m_inlineStackTop->m_profiledBlock, uid), status, nextOpcodeIndex());
            NEXT_OPCODE(op_in_by_id);
        }
        
        case op_has_private_name: {
            auto bytecode = currentInstruction->as<OpHasPrivateName>();
            Node* base = get(bytecode.m_base);
            Node* property = get(bytecode.m_property);
            bool compiledAsMatchStructure = false;

            if (!m_inlineStackTop->m_exitProfile.hasExitSite(m_currentIndex, BadCache)
                && !m_inlineStackTop->m_exitProfile.hasExitSite(m_currentIndex, BadIdent)
                && !m_inlineStackTop->m_exitProfile.hasExitSite(m_currentIndex, BadType)
                && !m_inlineStackTop->m_exitProfile.hasExitSite(m_currentIndex, BadConstantValue)) {

                InByStatus status = InByStatus::computeFor(
                    m_inlineStackTop->m_profiledBlock, m_inlineStackTop->m_baselineMap,
                    m_icContextStack, currentCodeOrigin());

                if (CacheableIdentifier identifier = status.singleIdentifier()) {
                    m_graph.identifiers().ensure(identifier.uid());
                    ASSERT(identifier.isSymbolCell());
                    FrozenValue* frozen = m_graph.freezeStrong(identifier.cell());
                    addToGraph(CheckIsConstant, OpInfo(frozen), property);
                    compiledAsMatchStructure = handleInByAsMatchStructure(bytecode.m_dst, base, status);
                }
            }

            if (!compiledAsMatchStructure)
                set(bytecode.m_dst, addToGraph(HasPrivateName, base, property));
            NEXT_OPCODE(op_has_private_name);
        }

        case op_has_private_brand: {
            auto bytecode = currentInstruction->as<OpHasPrivateBrand>();
            Node* base = get(bytecode.m_base);
            Node* brand = get(bytecode.m_brand);
            bool compiledAsMatchStructure = false;

            if (!m_inlineStackTop->m_exitProfile.hasExitSite(m_currentIndex, BadIdent)
                && !m_inlineStackTop->m_exitProfile.hasExitSite(m_currentIndex, BadType)
                && !m_inlineStackTop->m_exitProfile.hasExitSite(m_currentIndex, BadConstantValue)) {

                InByStatus status = InByStatus::computeFor(
                    m_inlineStackTop->m_profiledBlock, m_inlineStackTop->m_baselineMap,
                    m_icContextStack, currentCodeOrigin());

                if (CacheableIdentifier identifier = status.singleIdentifier()) {
                    m_graph.identifiers().ensure(identifier.uid());
                    ASSERT(identifier.isSymbolCell());
                    FrozenValue* frozen = m_graph.freezeStrong(identifier.cell());
                    addToGraph(CheckIsConstant, OpInfo(frozen), brand);
                    compiledAsMatchStructure = handleInByAsMatchStructure(bytecode.m_dst, base, status);
                }
            }

            if (!compiledAsMatchStructure)
                set(bytecode.m_dst, addToGraph(HasPrivateBrand, base, brand));
            NEXT_OPCODE(op_has_private_brand);
        }

        case op_get_property_enumerator: {
            auto bytecode = currentInstruction->as<OpGetPropertyEnumerator>();
            set(bytecode.m_dst, addToGraph(GetPropertyEnumerator, get(bytecode.m_base)));
            NEXT_OPCODE(op_get_property_enumerator);
        }

        case op_enumerator_next: {
            auto bytecode = currentInstruction->as<OpEnumeratorNext>();
            auto& metadata = bytecode.metadata(codeBlock);
            ArrayMode arrayMode = getArrayMode(metadata.m_arrayProfile, Array::Read);
            Node* base = get(bytecode.m_base);
            Node* index = get(bytecode.m_index);
            Node* enumerator = get(bytecode.m_enumerator);
            Node* mode = get(bytecode.m_mode);

            auto seenModes = OptionSet<JSPropertyNameEnumerator::Flag>::fromRaw(metadata.m_enumeratorMetadata);

            if (!seenModes)
                addToGraph(ForceOSRExit);

            addVarArgChild(base);
            addVarArgChild(index);
            addVarArgChild(mode);
            addVarArgChild(enumerator);
            addVarArgChild(nullptr); // storage for IndexedMode only.
            Node* updatedIndexAndMode = addToGraph(Node::VarArg, EnumeratorNextUpdateIndexAndMode, OpInfo(arrayMode.asWord()), OpInfo(seenModes));

            Node* updatedIndex = addToGraph(ExtractFromTuple, OpInfo(0), updatedIndexAndMode);
            updatedIndex->setResult(NodeResultInt32);
            set(bytecode.m_index, updatedIndex);

            Node* updatedMode = addToGraph(ExtractFromTuple, OpInfo(1), updatedIndexAndMode);
            updatedMode->setResult(NodeResultInt32);
            set(bytecode.m_mode, updatedMode);

            set(bytecode.m_propertyName, addToGraph(EnumeratorNextUpdatePropertyName, OpInfo(), OpInfo(seenModes), updatedIndex, updatedMode, enumerator));

            NEXT_OPCODE(op_enumerator_next);
        }

        case op_enumerator_get_by_val: {
            auto bytecode = currentInstruction->as<OpEnumeratorGetByVal>();
            auto& metadata = bytecode.metadata(codeBlock);
            ArrayMode arrayMode = getArrayMode(metadata.m_arrayProfile, Array::Read);
            SpeculatedType speculation = getPredictionWithoutOSRExit();

            Node* base = get(bytecode.m_base);
            Node* propertyName = get(bytecode.m_propertyName);
            Node* index = get(bytecode.m_index);
            Node* mode = get(bytecode.m_mode);
            Node* enumerator = get(bytecode.m_enumerator);

            auto seenModes = OptionSet<JSPropertyNameEnumerator::Flag>::fromRaw(metadata.m_enumeratorMetadata);
            if (!seenModes)
                addToGraph(ForceOSRExit);

            if (seenModes == JSPropertyNameEnumerator::IndexedMode) {
                Node* badMode = addToGraph(ArithBitAnd, mode, jsConstant(jsNumber(JSPropertyNameEnumerator::GenericMode | JSPropertyNameEnumerator::OwnStructureMode)));

                // We know the ArithBitAnd cannot have effects so it's ok to exit here.
                emitExitOK();

                addToGraph(CheckIsConstant, OpInfo(m_graph.freezeStrong(jsNumber(0))), badMode);

                addVarArgChild(base);
                addVarArgChild(index); // Use index so we'll use the normal indexed optimizations.
                addVarArgChild(nullptr); // For property storage to match GetByVal.
                set(bytecode.m_dst, addToGraph(Node::VarArg, GetByVal, OpInfo(arrayMode.asWord()), OpInfo(speculation)));

                addToGraph(Phantom, propertyName);
                addToGraph(Phantom, enumerator);
                NEXT_OPCODE(op_enumerator_get_by_val);
            }

            GetByStatus getByStatus = GetByStatus::computeFor(m_inlineStackTop->m_profiledBlock, m_inlineStackTop->m_baselineMap, m_icContextStack, currentCodeOrigin());
            if (getByStatus.isMegamorphic()) {
                SpeculatedType prediction = getPrediction();
                addVarArgChild(base);
                addVarArgChild(propertyName);
                addVarArgChild(nullptr); // Leave room for property storage.
                Node* getByVal = addToGraph(Node::VarArg, GetByValMegamorphic, OpInfo(arrayMode.asWord()), OpInfo(prediction));
                m_exitOK = false; // GetByVal must be treated as if it clobbers exit state, since FixupPhase may make it generic.
                set(bytecode.m_dst, getByVal);
                NEXT_OPCODE(op_enumerator_get_by_val);
            }

            if (getByStatus.isProxyObject()) {
                SpeculatedType prediction = getPrediction();
                if (handleIndexedProxyObjectLoad(bytecode.m_dst, prediction, base, propertyName, getByStatus, nextOpcodeIndex())) {
                    NEXT_OPCODE(op_enumerator_get_by_val);
                }
            }

            // FIXME: Checking for a BadConstantValue causes us to always use the Generic variant if we switched from IndexedMode -> IndexedMode + OwnStructureMode even though that might be fine.
            if (seenModes.contains(JSPropertyNameEnumerator::IndexedMode)
                && !seenModes.containsAny({ JSPropertyNameEnumerator::GenericMode, JSPropertyNameEnumerator::HasSeenOwnStructureModeStructureMismatch })
                && !m_inlineStackTop->m_exitProfile.hasExitSite(m_currentIndex, BadConstantValue)) {
                Node* modeTest = addToGraph(SameValue, mode, jsConstant(jsNumber(static_cast<uint8_t>(JSPropertyNameEnumerator::GenericMode))));
                addToGraph(CheckIsConstant, OpInfo(m_graph.freezeStrong(jsBoolean(false))), modeTest);

                addVarArgChild(base);
                addVarArgChild(index); // Use index so we'll use the normal indexed optimizations.
                addVarArgChild(nullptr); // For property storage to match GetByVal.
                addVarArgChild(index);
                addVarArgChild(mode);
                addVarArgChild(enumerator);
                Node* getByVal = addToGraph(Node::VarArg, EnumeratorGetByVal, OpInfo(arrayMode.asWord()), OpInfo(speculation));
                set(bytecode.m_dst, getByVal);
                if (getByStatus.observedPropertyInlineCacheSlowPath())
                    m_graph.m_slowGetByVal.add(getByVal);

                addToGraph(Phantom, propertyName);
                NEXT_OPCODE(op_enumerator_get_by_val);
            }

            addVarArgChild(base);
            addVarArgChild(propertyName);
            addVarArgChild(nullptr); // For property storage to match GetByVal.
            addVarArgChild(index);
            addVarArgChild(mode);
            addVarArgChild(enumerator);
            Node* getByVal = addToGraph(Node::VarArg, EnumeratorGetByVal, OpInfo(arrayMode.asWord()), OpInfo(speculation));
            set(bytecode.m_dst, getByVal);
            if (getByStatus.observedPropertyInlineCacheSlowPath())
                m_graph.m_slowGetByVal.add(getByVal);

            NEXT_OPCODE(op_enumerator_get_by_val);
        }

        case op_enumerator_in_by_val: {
            auto bytecode = currentInstruction->as<OpEnumeratorInByVal>();
            auto& metadata = bytecode.metadata(codeBlock);
            ArrayMode arrayMode = getArrayMode(metadata.m_arrayProfile, Array::Read);

            Node* base = get(bytecode.m_base);
            Node* property = get(bytecode.m_propertyName);

            InByStatus inByStatus = InByStatus::computeFor(m_inlineStackTop->m_profiledBlock, m_inlineStackTop->m_baselineMap, m_icContextStack, currentCodeOrigin());
            if (inByStatus.isMegamorphic()) {
                set(bytecode.m_dst, addToGraph(InByValMegamorphic, OpInfo(arrayMode.asWord()), base, property));
                NEXT_OPCODE(op_enumerator_in_by_val);
            }

            if (inByStatus.isProxyObject()) {
                if (handleIndexedProxyObjectIn(bytecode.m_dst, base, property, inByStatus, nextOpcodeIndex())) {
                    NEXT_OPCODE(op_enumerator_in_by_val);
                }
            }

            addVarArgChild(base);
            addVarArgChild(property);
            addVarArgChild(get(bytecode.m_index));
            addVarArgChild(get(bytecode.m_mode));
            addVarArgChild(get(bytecode.m_enumerator));
            set(bytecode.m_dst, addToGraph(Node::VarArg, EnumeratorInByVal, OpInfo(arrayMode.asWord()), OpInfo(metadata.m_enumeratorMetadata)));

            NEXT_OPCODE(op_enumerator_in_by_val);
        }

        case op_enumerator_has_own_property: {
            auto bytecode = currentInstruction->as<OpEnumeratorHasOwnProperty>();
            auto& metadata = bytecode.metadata(codeBlock);
            ArrayMode arrayMode = getArrayMode(metadata.m_arrayProfile, Array::Read);

            addVarArgChild(get(bytecode.m_base));
            addVarArgChild(get(bytecode.m_propertyName));
            addVarArgChild(get(bytecode.m_index));
            addVarArgChild(get(bytecode.m_mode));
            addVarArgChild(get(bytecode.m_enumerator));
            set(bytecode.m_dst, addToGraph(Node::VarArg, EnumeratorHasOwnProperty, OpInfo(arrayMode.asWord()), OpInfo(metadata.m_enumeratorMetadata)));

            NEXT_OPCODE(op_enumerator_has_own_property);
        }

        case op_enumerator_put_by_val: {
            auto bytecode = currentInstruction->as<OpEnumeratorPutByVal>();
            auto& metadata = bytecode.metadata(codeBlock);
            ArrayMode arrayMode = getArrayMode(metadata.m_arrayProfile, Array::Write);

            Node* base = get(bytecode.m_base);
            Node* propertyName = get(bytecode.m_propertyName);
            Node* value = get(bytecode.m_value);
            Node* index = get(bytecode.m_index);
            Node* mode = get(bytecode.m_mode);
            Node* enumerator = get(bytecode.m_enumerator);

            auto seenModes = OptionSet<JSPropertyNameEnumerator::Flag>::fromRaw(metadata.m_enumeratorMetadata);
            if (!seenModes)
                addToGraph(ForceOSRExit);

            if (seenModes == JSPropertyNameEnumerator::IndexedMode) {
                Node* badMode = addToGraph(ArithBitAnd, mode, jsConstant(jsNumber(JSPropertyNameEnumerator::GenericMode | JSPropertyNameEnumerator::OwnStructureMode)));

                // We know the ArithBitAnd cannot have effects so it's ok to exit here.
                emitExitOK();

                addToGraph(CheckIsConstant, OpInfo(m_graph.freezeStrong(jsNumber(0))), badMode);

                addVarArgChild(base);
                addVarArgChild(index); // Use index so we'll use the normal indexed optimizations.
                addVarArgChild(value);
                addVarArgChild(nullptr); // Leave room for property storage.
                addVarArgChild(nullptr); // Leave room for length.
                addToGraph(Node::VarArg, PutByVal, OpInfo(arrayMode.asWord()), OpInfo(bytecode.m_ecmaMode));

                addToGraph(Phantom, propertyName);
                addToGraph(Phantom, enumerator);
                NEXT_OPCODE(op_enumerator_put_by_val);
            }

            // FIXME: Checking for a BadConstantValue causes us to always use the Generic variant if we switched from IndexedMode -> IndexedMode + OwnStructureMode even though that might be fine.
            PutByStatus putByStatus = PutByStatus::computeFor(m_inlineStackTop->m_profiledBlock, m_inlineStackTop->m_baselineMap, m_icContextStack, currentCodeOrigin());
            if (putByStatus.isMegamorphic()) {
                addVarArgChild(base);
                addVarArgChild(propertyName);
                addVarArgChild(value);
                addVarArgChild(nullptr); // Leave room for property storage.
                addVarArgChild(nullptr); // Leave room for length.
                addToGraph(Node::VarArg, PutByValMegamorphic, OpInfo(arrayMode.asWord()), OpInfo(bytecode.m_ecmaMode));
                m_exitOK = false; // PutByVal and PutByValDirect must be treated as if they clobber exit state, since FixupPhase may make them generic.
                NEXT_OPCODE(op_enumerator_put_by_val);
            }

            if (putByStatus.isProxyObject()) {
                if (handleIndexedProxyObjectStore(base, propertyName, value, bytecode.m_ecmaMode, putByStatus, nextOpcodeIndex())) {
                    NEXT_OPCODE(op_enumerator_put_by_val);
                }
            }

            if (seenModes.contains(JSPropertyNameEnumerator::IndexedMode)
                && !seenModes.containsAny({ JSPropertyNameEnumerator::GenericMode, JSPropertyNameEnumerator::HasSeenOwnStructureModeStructureMismatch })
                && !m_inlineStackTop->m_exitProfile.hasExitSite(m_currentIndex, BadConstantValue)) {
                Node* modeTest = addToGraph(SameValue, mode, jsConstant(jsNumber(static_cast<uint8_t>(JSPropertyNameEnumerator::GenericMode))));
                addToGraph(CheckIsConstant, OpInfo(m_graph.freezeStrong(jsBoolean(false))), modeTest);

                addVarArgChild(base);
                addVarArgChild(index); // Use index so we'll use the normal indexed optimizations.
                addVarArgChild(value);
                addVarArgChild(nullptr); // For property storage to match PutByVal.
                addVarArgChild(index);
                addVarArgChild(mode);
                addVarArgChild(enumerator);
                addToGraph(Node::VarArg, EnumeratorPutByVal, OpInfo(arrayMode.asWord()), OpInfo(bytecode.m_ecmaMode));

                addToGraph(Phantom, propertyName);
                NEXT_OPCODE(op_enumerator_put_by_val);
            }

            addVarArgChild(base);
            addVarArgChild(propertyName);
            addVarArgChild(value);
            addVarArgChild(nullptr); // For property storage to match PutByVal.
            addVarArgChild(index);
            addVarArgChild(mode);
            addVarArgChild(enumerator);
            addToGraph(Node::VarArg, EnumeratorPutByVal, OpInfo(arrayMode.asWord()), OpInfo(bytecode.m_ecmaMode));

            NEXT_OPCODE(op_enumerator_put_by_val);
        }

        case op_get_internal_field: {
            auto bytecode = currentInstruction->as<OpGetInternalField>();
            set(bytecode.m_dst, addToGraph(GetInternalField, OpInfo(bytecode.m_index), OpInfo(getPrediction()), get(bytecode.m_base)));
            NEXT_OPCODE(op_get_internal_field);
        }

        case op_put_internal_field: {
            auto bytecode = currentInstruction->as<OpPutInternalField>();
            addToGraph(PutInternalField, OpInfo(bytecode.m_index), get(bytecode.m_base), get(bytecode.m_value));
            NEXT_OPCODE(op_put_internal_field);
        }
            
        case op_log_shadow_chicken_prologue: {
            auto bytecode = currentInstruction->as<OpLogShadowChickenPrologue>();
            if (!m_inlineStackTop->m_inlineCallFrame)
                addToGraph(LogShadowChickenPrologue, get(bytecode.m_scope));
            NEXT_OPCODE(op_log_shadow_chicken_prologue);
        }

        case op_log_shadow_chicken_tail: {
            auto bytecode = currentInstruction->as<OpLogShadowChickenTail>();
            if (!m_inlineStackTop->m_inlineCallFrame) {
                // FIXME: The right solution for inlining is to elide these whenever the tail call
                // ends up being inlined.
                // https://bugs.webkit.org/show_bug.cgi?id=155686
                addToGraph(LogShadowChickenTail, get(bytecode.m_thisValue), get(bytecode.m_scope));
            }
            NEXT_OPCODE(op_log_shadow_chicken_tail);
        }
            
        case op_unreachable: {
            flushForTerminal();
            addToGraph(Unreachable);
            LAST_OPCODE(op_unreachable);
        }

        default:
            // Parse failed! This should not happen because the capabilities checker
            // should have caught it.
            RELEASE_ASSERT_NOT_REACHED();
            return;
        }
    }
}

void ByteCodeParser::linkBlock(BasicBlock* block, Vector<BasicBlock*>& possibleTargets)
{
    ASSERT(!block->isLinked);
    ASSERT(!block->isEmpty());
    Node* node = block->terminal();
    ASSERT(node->isTerminal());
    
    switch (node->op()) {
    case Jump:
        node->targetBlock() = blockForBytecodeIndex(possibleTargets, BytecodeIndex(node->targetBytecodeOffsetDuringParsing()));
        break;
        
    case Branch: {
        BranchData* data = node->branchData();
        data->taken.block = blockForBytecodeIndex(possibleTargets, BytecodeIndex(data->takenBytecodeIndex()));
        data->notTaken.block = blockForBytecodeIndex(possibleTargets, BytecodeIndex(data->notTakenBytecodeIndex()));
        break;
    }
        
    case Switch: {
        SwitchData* data = node->switchData();
        for (unsigned i = node->switchData()->cases.size(); i--;)
            data->cases[i].target.block = blockForBytecodeIndex(possibleTargets, BytecodeIndex(data->cases[i].target.bytecodeIndex()));
        data->fallThrough.block = blockForBytecodeIndex(possibleTargets, BytecodeIndex(data->fallThrough.bytecodeIndex()));
        break;
    }
        
    default:
        RELEASE_ASSERT_NOT_REACHED();
    }
    
    VERBOSE_LOG("Marking ", RawPointer(block), " as linked (actually did linking)\n");
    block->didLink();
}

void ByteCodeParser::linkBlocks(Vector<BasicBlock*>& unlinkedBlocks, Vector<BasicBlock*>& possibleTargets)
{
    for (size_t i = 0; i < unlinkedBlocks.size(); ++i) {
        VERBOSE_LOG("Attempting to link ", RawPointer(unlinkedBlocks[i]), "\n");
        linkBlock(unlinkedBlocks[i], possibleTargets);
    }
}

unsigned ByteCodeParser::tmpOffsetForInlineeOf(InlineStackEntry* caller)
{
    unsigned callerOffset = caller->m_inlineCallFrame ? caller->m_inlineCallFrame->tmpOffset : 0;
    return callerOffset + caller->m_codeBlock->numTmps() + caller->m_numPrivateTmps;
}

auto ByteCodeParser::allocatePrivateTmps(unsigned slotCount) -> PrivateTmpRange
{
    InlineStackEntry* top = m_inlineStackTop;
    unsigned currentTmpOffset = top->m_inlineCallFrame ? top->m_inlineCallFrame->tmpOffset : 0;
    unsigned relativeBase = top->m_codeBlock->numTmps() + top->m_numPrivateTmps;

    ensureTmps(currentTmpOffset + relativeBase + slotCount);
    top->m_numPrivateTmps += slotCount;

    return { relativeBase, slotCount };
}

ByteCodeParser::InlineStackEntry::InlineStackEntry(
    ByteCodeParser* byteCodeParser,
    CodeBlock* codeBlock,
    CodeBlock* profiledBlock,
    JSFunction* callee, // Null if this is a closure call.
    Operand returnValue,
    VirtualRegister inlineCallFrameStart,
    int argumentCountIncludingThis,
    InlineCallFrame::Kind kind,
    BasicBlock* continuationBlock)
    : m_byteCodeParser(byteCodeParser)
    , m_codeBlock(codeBlock)
    , m_profiledBlock(profiledBlock)
    , m_continuationBlock(continuationBlock)
    , m_returnValue(returnValue)
    , m_caller(byteCodeParser->m_inlineStackTop)
{
    {
        m_exitProfile.initialize(m_profiledBlock->unlinkedCodeBlock());
        m_lazyOperands.initialize(m_profiledBlock->lazyValueProfiles());
        m_specFailValueProfileBuckets = m_profiledBlock->lazyValueProfiles().speculationFailureValueProfileBucketsMap();

        // We do this while holding the lock because we want to encourage PropertyInlineCache's
        // to be potentially added to operations and because the profiled block could be in the
        // middle of LLInt->JIT tier-up in which case we would be adding the info's right now.
        if (m_profiledBlock->hasBaselineJITProfiling()) {
            ConcurrentJSLocker locker(m_profiledBlock->m_lock);
            m_profiledBlock->getICStatusMap(locker, m_baselineMap);
        }
    }
    
    CodeBlock* optimizedBlock = m_profiledBlock->replacement();
    m_optimizedContext.optimizedCodeBlock = optimizedBlock;
    if (Options::usePolyvariantDevirtualization() && optimizedBlock) {
        ConcurrentJSLocker locker(optimizedBlock->m_lock);
        optimizedBlock->getICStatusMap(locker, m_optimizedContext.map);
    }
    byteCodeParser->m_icContextStack.append(&m_optimizedContext);
    
    int argumentCountIncludingThisWithFixup = std::max<int>(argumentCountIncludingThis, codeBlock->numParameters());

    if (m_caller) {
        // Inline case.
        ASSERT(codeBlock != byteCodeParser->m_codeBlock);
        ASSERT(inlineCallFrameStart.isValid());

        m_inlineCallFrame = byteCodeParser->m_graph.m_plan.inlineCallFrames()->add();
        m_optimizedContext.inlineCallFrame = m_inlineCallFrame;

        // The owner is the machine code block, and we already have a barrier on that when the
        // plan finishes.
        m_inlineCallFrame->baselineCodeBlock.setWithoutWriteBarrier(codeBlock->baselineVersion());
        m_inlineCallFrame->setTmpOffset(tmpOffsetForInlineeOf(m_caller));
        m_inlineCallFrame->setStackOffset(inlineCallFrameStart.offset() - CallFrame::headerSizeInRegisters);
        m_inlineCallFrame->argumentCountIncludingThis = argumentCountIncludingThis;
        RELEASE_ASSERT(m_inlineCallFrame->argumentCountIncludingThis == argumentCountIncludingThis);
        if (callee) {
            m_inlineCallFrame->calleeRecovery = ValueRecovery::constant(callee);
            m_inlineCallFrame->isClosureCall = false;
        } else
            m_inlineCallFrame->isClosureCall = true;
        m_inlineCallFrame->directCaller = byteCodeParser->currentCodeOrigin();
        m_inlineCallFrame->m_argumentsWithFixup = FixedVector<ValueRecovery>(argumentCountIncludingThisWithFixup); // Set the number of arguments including this, but don't configure the value recoveries, yet.
        m_inlineCallFrame->kind = kind;
        
        m_identifierRemap.resize(codeBlock->numberOfIdentifiers());
        for (size_t i = 0; i < codeBlock->numberOfIdentifiers(); ++i) {
            UniquedStringImpl* rep = codeBlock->identifier(i).impl();
            unsigned index = byteCodeParser->m_graph.identifiers().ensure(rep);
            m_identifierRemap[i] = index;
        }
    } else {
        // Machine code block case.
        ASSERT(codeBlock == byteCodeParser->m_codeBlock);
        ASSERT(!callee);
        ASSERT(!returnValue.isValid());
        ASSERT(!inlineCallFrameStart.isValid());

        m_inlineCallFrame = nullptr;

        m_identifierRemap.resize(codeBlock->numberOfIdentifiers());
        for (size_t i = 0; i < codeBlock->numberOfIdentifiers(); ++i)
            m_identifierRemap[i] = i;
    }

    m_switchRemap.resize(codeBlock->numberOfUnlinkedSwitchJumpTables());
    byteCodeParser->m_graph.m_switchJumpTables.resize(byteCodeParser->m_graph.m_switchJumpTables.size() + codeBlock->numberOfUnlinkedSwitchJumpTables());
    for (unsigned i = 0; i < codeBlock->numberOfUnlinkedSwitchJumpTables(); ++i) {
        m_switchRemap[i] = byteCodeParser->m_graph.m_unlinkedSwitchJumpTables.size();
        byteCodeParser->m_graph.m_unlinkedSwitchJumpTables.append(&codeBlock->unlinkedSwitchJumpTable(i));
    }

    m_stringSwitchRemap.resize(codeBlock->numberOfUnlinkedStringSwitchJumpTables());
    byteCodeParser->m_graph.m_stringSwitchJumpTables.resize(byteCodeParser->m_graph.m_stringSwitchJumpTables.size() + codeBlock->numberOfUnlinkedStringSwitchJumpTables());
    for (unsigned i = 0; i < codeBlock->numberOfUnlinkedStringSwitchJumpTables(); ++i) {
        m_stringSwitchRemap[i] = byteCodeParser->m_graph.m_unlinkedStringSwitchJumpTables.size();
        byteCodeParser->m_graph.m_unlinkedStringSwitchJumpTables.append(&codeBlock->unlinkedStringSwitchJumpTable(i));
    }
    
    m_argumentPositions.resize(argumentCountIncludingThisWithFixup);
    for (int i = 0; i < argumentCountIncludingThisWithFixup; ++i)
        m_argumentPositions[i] = &byteCodeParser->m_graph.m_argumentPositions.alloc(ArgumentPosition());
    byteCodeParser->m_inlineCallFrameToArgumentPositions.add(m_inlineCallFrame, m_argumentPositions);
    
    byteCodeParser->m_inlineStackTop = this;
}

ByteCodeParser::InlineStackEntry::~InlineStackEntry()
{
    m_byteCodeParser->m_inlineStackTop = m_caller;
    RELEASE_ASSERT(m_byteCodeParser->m_icContextStack.last() == &m_optimizedContext);
    m_byteCodeParser->m_icContextStack.removeLast();
}

void ByteCodeParser::parseCodeBlock()
{
    clearCaches();
    
    CodeBlock* codeBlock = m_inlineStackTop->m_codeBlock;
    
    if (m_graph.compilation()) [[unlikely]] {
        m_graph.compilation()->addProfiledBytecodes(
            *m_vm->m_perBytecodeProfiler, m_inlineStackTop->m_profiledBlock);
    }
    
    if (Options::dumpSourceAtDFGTime()) [[unlikely]] {
        Vector<DeferredSourceDump>& deferredSourceDump = m_graph.m_plan.callback()->ensureDeferredSourceDump();
        if (inlineCallFrame()) {
            DeferredSourceDump dump(codeBlock->baselineVersion(), m_codeBlock, JITType::DFGJIT, inlineCallFrame()->directCaller.bytecodeIndex());
            deferredSourceDump.append(dump);
        } else
            deferredSourceDump.append(DeferredSourceDump(codeBlock->baselineVersion()));
    }

    if (Options::dumpBytecodeAtDFGTime()) [[unlikely]] {
        WTF::dataFile().atomically([&](auto&) {
            dataLog("Parsing ", *codeBlock);
            if (inlineCallFrame()) {
                dataLog(
                    " for inlining at ", CodeBlockWithJITType(m_codeBlock, JITType::DFGJIT),
                    " ", inlineCallFrame()->directCaller);
            }
            dataLogLn();
            codeBlock->baselineVersion()->dumpBytecode();
        });
    }

    Vector<JSInstructionStream::Offset, 32> jumpTargets;
    computePreciseJumpTargets(codeBlock, jumpTargets);
    if (Options::dumpBytecodeAtDFGTime()) [[unlikely]] {
        WTF::dataFile().atomically([&](auto&) {
            dataLog("Jump targets: ");
            CommaPrinter comma;
            for (unsigned i = 0; i < jumpTargets.size(); ++i)
                dataLog(comma, jumpTargets[i]);
            dataLogLn();
        });
    }
    
    for (unsigned jumpTargetIndex = 0; jumpTargetIndex <= jumpTargets.size(); ++jumpTargetIndex) {
        // The maximum bytecode offset to go into the current basicblock is either the next jump target, or the end of the instructions.
        unsigned limit = jumpTargetIndex < jumpTargets.size() ? jumpTargets[jumpTargetIndex] : codeBlock->instructions().size();
        ASSERT(m_currentIndex.offset() < limit);

        // Loop until we reach the current limit (i.e. next jump target).
        do {
            // There may already be a currentBlock in two cases:
            // - we may have just entered the loop for the first time
            // - we may have just returned from an inlined callee that had some early returns and
            //   so allocated a continuation block, and the instruction after the call is a jump target.
            // In both cases, we want to keep using it.
            if (!m_currentBlock) {
                m_currentBlock = allocateTargetableBlock(m_currentIndex);

                // The first block is definitely an OSR target.
                if (m_graph.numBlocks() == 1) {
                    m_currentBlock->isOSRTarget = true;
                    m_graph.m_roots.append(m_currentBlock);
                }
                prepareToParseBlock();
            }

            parseBlock(limit);

            // We should not have gone beyond the limit.
            ASSERT(m_currentIndex.offset() <= limit);

            if (m_currentBlock->isEmpty()) {
                // This case only happens if the last instruction was an inlined call with early returns
                // or polymorphic (creating an empty continuation block),
                // and then we hit the limit before putting anything in the continuation block.
                ASSERT(m_currentIndex.offset() == limit);
                makeBlockTargetable(m_currentBlock, m_currentIndex);
            } else {
                ASSERT(m_currentBlock->terminal() || (m_currentIndex.offset() == codeBlock->instructions().size() && inlineCallFrame()));
                m_currentBlock = nullptr;
            }
        } while (m_currentIndex.offset() < limit);
    }

    // Should have reached the end of the instructions.
    ASSERT(m_currentIndex.offset() == codeBlock->instructions().size());
    
    VERBOSE_LOG("Done parsing ", *codeBlock, " (fell off end)\n");
}

template <typename Bytecode>
void ByteCodeParser::handlePutByVal(Bytecode bytecode, BytecodeIndex osrExitIndex)
{
    CodeBlock* codeBlock = m_inlineStackTop->m_codeBlock;
    Node* base = get(bytecode.m_base);
    Node* property = get(bytecode.m_property);
    Node* value = get(bytecode.m_value);
    bool isDirect = Bytecode::opcodeID == op_put_by_val_direct;

    PutByStatus status = PutByStatus::computeFor(m_inlineStackTop->m_profiledBlock, m_inlineStackTop->m_baselineMap, m_icContextStack, currentCodeOrigin());

    if (!m_inlineStackTop->m_exitProfile.hasExitSite(m_currentIndex, BadIdent)
        && !m_inlineStackTop->m_exitProfile.hasExitSite(m_currentIndex, BadStringType)
        && !m_inlineStackTop->m_exitProfile.hasExitSite(m_currentIndex, BadType)
        && !m_inlineStackTop->m_exitProfile.hasExitSite(m_currentIndex, BadConstantValue)) {
        if (CacheableIdentifier identifier = status.singleIdentifier()) {
            UniquedStringImpl* uid = identifier.uid();
            unsigned identifierNumber = m_graph.identifiers().ensure(uid);
            if (identifier.isCell()) {
                FrozenValue* frozen = m_graph.freezeStrong(identifier.cell());
                if (identifier.isSymbolCell())
                    addToGraph(CheckIsConstant, OpInfo(frozen), property);
                else
                    addToGraph(CheckIdent, OpInfo(uid), property);
            } else
                addToGraph(CheckIdent, OpInfo(uid), property);

            handlePutById(base, identifier, identifierNumber, value, status, isDirect, osrExitIndex, bytecode.m_ecmaMode);
            return;
        }

        if (status.takesSlowPath()) {
            // Even though status is taking a slow path, it is possible that this node still has constant identifier and using PutById is always better in that case.
            UniquedStringImpl* uid = nullptr;
            JSCell* propertyCell = nullptr;
            if (auto* symbol = property->dynamicCastConstant<Symbol*>()) {
                uid = &symbol->uid();
                propertyCell = symbol;
                FrozenValue* frozen = m_graph.freezeStrong(symbol);
                addToGraph(CheckIsConstant, OpInfo(frozen), property);
            } else if (auto* string = property->dynamicCastConstant<JSString*>()) {
                auto* impl = string->tryGetValueImpl();
                if (impl && impl->isAtom() && !parseIndex(*const_cast<StringImpl*>(impl))) {
                    uid = std::bit_cast<UniquedStringImpl*>(impl);
                    propertyCell = string;
                    m_graph.freezeStrong(string);
                    addToGraph(CheckIdent, OpInfo(uid), property);
                }
            }

            if (uid) {
                unsigned identifierNumber = m_graph.identifiers().ensure(uid);
                handlePutById(base, CacheableIdentifier::createFromCell(propertyCell), identifierNumber, value, status, isDirect, osrExitIndex, bytecode.m_ecmaMode);
                return;
            }
        }
    }

    if (status.isProxyObject()) {
        if (handleIndexedProxyObjectStore(base, property, value, bytecode.m_ecmaMode, status, osrExitIndex))
            return;
    }

    ArrayMode arrayMode = getArrayMode(bytecode.metadata(codeBlock).m_arrayProfile, Array::Write);

    addVarArgChild(base);
    addVarArgChild(property);
    addVarArgChild(value);
    addVarArgChild(nullptr); // Leave room for property storage.
    addVarArgChild(nullptr); // Leave room for length.
    Node* putByVal = addToGraph(Node::VarArg, isDirect ? PutByValDirect : status.isMegamorphic() ? PutByValMegamorphic : PutByVal, OpInfo(arrayMode.asWord()), OpInfo(bytecode.m_ecmaMode));
    m_exitOK = false; // PutByVal and PutByValDirect must be treated as if they clobber exit state, since FixupPhase may make them generic.
    if (!status.isMegamorphic() && status.observedPropertyInlineCacheSlowPath())
        m_graph.m_slowPutByVal.add(putByVal);
}

template <typename Bytecode>
void ByteCodeParser::handlePutAccessorById(NodeType op, Bytecode bytecode)
{
    Node* base = get(bytecode.m_base);
    unsigned identifierNumber = m_inlineStackTop->m_identifierRemap[bytecode.m_property];
    Node* accessor = get(bytecode.m_accessor);
    addToGraph(op, OpInfo(identifierNumber), OpInfo(bytecode.m_attributes), base, accessor);
}

template <typename Bytecode>
void ByteCodeParser::handlePutAccessorByVal(NodeType op, Bytecode bytecode)
{
    Node* base = get(bytecode.m_base);
    Node* subscript = get(bytecode.m_property);
    Node* accessor = get(bytecode.m_accessor);
    addToGraph(op, OpInfo(bytecode.m_attributes), base, subscript, accessor);
}

// CodeBlock::prepareLazyStateForConcurrentCompilation() created every FunctionExecutable of a block this thread parses
// (Options::useLazyFunctionExecutables()); one cannot be created here, so a hole is an OSR exit rather than a crash.
bool ByteCodeParser::handleUnmaterializedFunctionExecutable(FunctionExecutable* executable, VirtualRegister dst)
{
    if (executable) [[likely]]
        return false;
    ASSERT_NOT_REACHED_WITH_MESSAGE("compiling a CodeBlock whose FunctionExecutables were not materialized by the mutator");
    addToGraph(ForceOSRExit);
    set(dst, addToGraph(JSConstant, OpInfo(m_constantUndefined)));
    return true;
}

template <typename Bytecode>
void ByteCodeParser::handleNewFunc(NodeType op, Bytecode bytecode)
{
    FunctionExecutable* decl = m_inlineStackTop->m_profiledBlock->functionDeclIfMaterialized(bytecode.m_functionDecl);
    if (handleUnmaterializedFunctionExecutable(decl, bytecode.m_dst)) [[unlikely]]
        return;
    FrozenValue* frozen = m_graph.freezeStrong(decl);
    Node* scope = get(bytecode.m_scope);
    set(bytecode.m_dst, addToGraph(op, OpInfo(frozen), scope));
    // Ideally we wouldn't have to do this Phantom. But:
    //
    // For the constant case: we must do it because otherwise we would have no way of knowing
    // that the scope is live at OSR here.
    //
    // For the non-constant case: NewFunction could be DCE'd, but baseline's implementation
    // won't be able to handle an Undefined scope.
    addToGraph(Phantom, scope);
}

JSFunction* ByteCodeParser::tryGetCachedGeneratorBody(NodeType op, FunctionExecutable* executable, Node* scope)
{
    if (op != NewFunction || !isGeneratorOrAsyncFunctionBodyParseMode(executable->parseMode()))
        return nullptr;
    JSFunction* wrapper = get(VirtualRegister(CallFrameSlot::callee))->dynamicCastConstant<JSFunction*>();
    if (!wrapper)
        return nullptr;
    JSScope* scopeConstant = scope->dynamicCastConstant<JSScope*>();
    if (!scopeConstant)
        return nullptr;
    return wrapper->cachedGeneratorBody(executable, scopeConstant);
}

template <typename Bytecode>
void ByteCodeParser::handleNewFuncExp(NodeType op, Bytecode bytecode)
{
    FunctionExecutable* expr = m_inlineStackTop->m_profiledBlock->functionExprIfMaterialized(bytecode.m_functionDecl);
    if (handleUnmaterializedFunctionExecutable(expr, bytecode.m_dst)) [[unlikely]]
        return;
    Node* scope = get(bytecode.m_scope);
    if (JSFunction* body = tryGetCachedGeneratorBody(op, expr, scope))
        set(bytecode.m_dst, weakJSConstant(body));
    else
        set(bytecode.m_dst, addToGraph(op, OpInfo(m_graph.freezeStrong(expr)), scope));
    // Ideally we wouldn't have to do this Phantom. But:
    //
    // For the constant case: we must do it because otherwise we would have no way of knowing
    // that the scope is live at OSR here.
    //
    // For the non-constant case: NewFunction could be DCE'd, but baseline's implementation
    // won't be able to handle an Undefined scope.
    addToGraph(Phantom, scope);
}

template <typename Bytecode>
void ByteCodeParser::handleCreateInternalFieldObject(const ClassInfo* classInfo, NodeType createOp, NodeType newOp, Bytecode bytecode)
{
    CodeBlock* codeBlock = m_inlineStackTop->m_codeBlock;
    JSGlobalObject* globalObject = m_graph.globalObjectFor(currentNodeOrigin().semantic);
    Node* callee = get(VirtualRegister(bytecode.m_callee));

    JSFunction* function = callee->dynamicCastConstant<JSFunction*>();
    if (!function) {
        JSCell* cachedFunction = bytecode.metadata(codeBlock).m_cachedCallee.unvalidatedGet();
        if (cachedFunction
            && cachedFunction != JSCell::seenMultipleCalleeObjects()
            && !m_inlineStackTop->m_exitProfile.hasExitSite(m_currentIndex, BadConstantValue)) {
            ASSERT(cachedFunction->inherits<JSFunction>());

            FrozenValue* frozen = m_graph.freeze(cachedFunction);
            addToGraph(CheckIsConstant, OpInfo(frozen), callee);

            function = static_cast<JSFunction*>(cachedFunction);
        }
    }

    if (function) {
        if (FunctionRareData* rareData = function->rareData()) {
            if (rareData->allocationProfileWatchpointSet().isStillValid() && globalObject->structureCacheClearedWatchpointSet().isStillValid()) {
                Structure* structure = rareData->internalFunctionAllocationStructure();
                if (structure
                    && structure->classInfoForCells() == classInfo
                    && structure->realm() == globalObject) {
                    m_graph.freeze(rareData);
                    m_graph.watchpoints().addLazily(rareData->allocationProfileWatchpointSet());
                    m_graph.freeze(globalObject);
                    m_graph.watchpoints().addLazily(globalObject->structureCacheClearedWatchpointSet());

                    set(VirtualRegister(bytecode.m_dst), addToGraph(newOp, OpInfo(m_graph.registerStructure(structure)), OpInfo(bytecode.m_numberOfFrameSlots)));
                    // The callee is still live up to this point.
                    addToGraph(Phantom, callee);
                    return;
                }
            }
        }
    }

    set(VirtualRegister(bytecode.m_dst), addToGraph(createOp, OpInfo(bytecode.m_numberOfFrameSlots), callee));
}

// Answers whether the iterator of the current iterator_open is saved to the generator frame, following
// bytecode order rather than control flow.
// Heuristic only, if this is wrong it's only a performance problem not correctness.
bool ByteCodeParser::isIteratorSavedAcrossSuspensions()
{
    CodeBlock* codeBlock = m_inlineStackTop->m_codeBlock;
    if (!isGeneratorOrAsyncFunctionBodyParseMode(codeBlock->unlinkedCodeBlock()->parseMode()))
        return false;

    auto& saved = m_inlineStackTop->m_iteratorOpensSavedAcrossSuspensions;
    if (!saved) {
        saved.emplace();
        // A later loop may reuse a register for its own iterator, so a save belongs to the latest iterator_open of that register.
        HashMap<VirtualRegister, unsigned> latestIteratorOpen;
        auto& instructions = codeBlock->instructions();
        for (auto offset = 0u; offset < instructions.size(); offset = instructions.at(offset).next().offset()) {
            auto instruction = instructions.at(offset);
            if (instruction->is<OpIteratorOpen>())
                latestIteratorOpen.set(instruction->as<OpIteratorOpen>().m_iterator, offset);
            else if (instruction->is<OpAsyncIteratorOpen>())
                latestIteratorOpen.remove(instruction->as<OpAsyncIteratorOpen>().m_iterator);
            else if (instruction->is<OpSaveGeneratorLocals>()) {
                forEachLiveGeneratorLocal(codeBlock, instruction->as<OpSaveGeneratorLocals>(), [&](VirtualRegister local, unsigned) {
                    auto iterator = latestIteratorOpen.find(local);
                    if (iterator != latestIteratorOpen.end())
                        saved->set(iterator->value);
                });
            }
        }
    }
    return saved->get(m_currentIndex.offset());
}

void ByteCodeParser::handleIteratorOpen(const JSInstruction* currentInstruction, BytecodeIndex osrExitIndex)
{
    CodeBlock* codeBlock = m_inlineStackTop->m_codeBlock;
    auto bytecode = currentInstruction->as<OpIteratorOpen>();
    auto& metadata = bytecode.metadata(codeBlock);
    uint32_t seenModes = metadata.m_iterationMetadata.seenModes;

    JSGlobalObject* globalObject = m_inlineStackTop->m_codeBlock->globalObjectFor(currentCodeOrigin());

    if (!globalObject->arrayIteratorProtocolWatchpointSet().isStillValid()) {
        seenModes &= ~static_cast<uint32_t>(IterationMode::FastArray);
        seenModes &= ~static_cast<uint32_t>(IterationMode::FastArrayValues);
        seenModes &= ~static_cast<uint32_t>(IterationMode::FastArrayKeys);
        seenModes &= ~static_cast<uint32_t>(IterationMode::FastArrayEntries);
    }
    if (!globalObject->stringIteratorProtocolWatchpointSet().isStillValid())
        seenModes &= ~static_cast<uint32_t>(IterationMode::FastString);
    if (!globalObject->mapIteratorProtocolWatchpointSet().isStillValid()) {
        seenModes &= ~static_cast<uint32_t>(IterationMode::FastMap);
        seenModes &= ~static_cast<uint32_t>(IterationMode::FastMapKeys);
        seenModes &= ~static_cast<uint32_t>(IterationMode::FastMapValues);
        seenModes &= ~static_cast<uint32_t>(IterationMode::FastMapEntries);
    }
    if (!globalObject->setIteratorProtocolWatchpointSet().isStillValid()) {
        seenModes &= ~static_cast<uint32_t>(IterationMode::FastSet);
        seenModes &= ~static_cast<uint32_t>(IterationMode::FastSetValues);
        seenModes &= ~static_cast<uint32_t>(IterationMode::FastSetEntries);
    }

    unsigned numberOfRemainingModes = std::popcount(seenModes);
    ASSERT(numberOfRemainingModes <= numberOfIterationModes);
    bool generatedCase = false;

    BasicBlock* failedBlock = nullptr;
    auto connectFailedBlock = [&] {
        if (failedBlock) {
            ASSERT(generatedCase);
            m_currentBlock = failedBlock;
            clearCaches();
            keepUsesOfCurrentInstructionAlive(currentInstruction, m_currentIndex.checkpoint());
            failedBlock = nullptr;
        }
    };

    BasicBlock* continuation = allocateUntargetableBlock();

    BytecodeIndex startIndex = m_currentIndex;

    if (seenModes & IterationMode::FastArray) {
        // First set up the watchpoint conditions we need for correctness.
        m_graph.watchpoints().addLazily(globalObject->arrayIteratorProtocolWatchpointSet());

        ASSERT_WITH_MESSAGE(globalObject->arrayProtoValuesFunctionConcurrently(), "The only way we could have seen FastArray is if we saw this function in the LLInt/Baseline so the iterator function should be allocated.");
        FrozenValue* frozenSymbolIteratorFunction = m_graph.freeze(globalObject->arrayProtoValuesFunctionConcurrently());
        numberOfRemainingModes--;

        connectFailedBlock();

        if (!numberOfRemainingModes) {
            addToGraph(CheckIsConstant, OpInfo(frozenSymbolIteratorFunction), get(bytecode.m_symbolIterator));
            addToGraph(Check, Edge(get(bytecode.m_iterable), ArrayUse));
        } else {
            BasicBlock* fastArrayBlock = allocateUntargetableBlock();
            failedBlock = allocateUntargetableBlock();

            Node* isKnownIterFunction = addToGraph(CompareEqPtr, OpInfo(frozenSymbolIteratorFunction), get(bytecode.m_symbolIterator));
            Node* isArray = addToGraph(IsCellWithType, OpInfo(JSTypeRange { ArrayType, ArrayType }), get(bytecode.m_iterable));

            BranchData* branchData = m_graph.m_branchData.add();
            branchData->taken = BranchTarget(fastArrayBlock);
            branchData->notTaken = BranchTarget(failedBlock);

            Node* andResult = addToGraph(ArithBitAnd, isArray, isKnownIterFunction);

            // We know the ArithBitAnd cannot have effects so it's ok to exit here.
            emitExitOK();

            addToGraph(Branch, OpInfo(branchData), andResult);
            flushForTerminal();

            m_currentBlock = fastArrayBlock;
            clearCaches();
            keepUsesOfCurrentInstructionAlive(currentInstruction, m_currentIndex.checkpoint());
        }

        set(bytecode.m_iterator, jsConstant(m_vm->fastArraySentinel()));
        set(bytecode.m_next, jsConstant(jsNumber(0)));

        // Do our set locals. We don't want to exit backwards so move our exit to the next bytecode.
        m_currentIndex = osrExitIndex;
        m_exitOK = true;
        processSetLocalQueue();

        addToGraph(Jump, OpInfo(continuation));
        generatedCase = true;
        m_currentIndex = startIndex;
    }

    auto emitFastArrayIteratorOpen = [&](IterationKind kind, JSSentinel* sentinelCell) {
        m_graph.watchpoints().addLazily(globalObject->arrayIteratorProtocolWatchpointSet());

        ASSERT(globalObject->iteratorProtoSymbolIteratorFunctionConcurrently());
        FrozenValue* frozenSymbolIteratorFunction = m_graph.freeze(globalObject->iteratorProtoSymbolIteratorFunctionConcurrently());
        FrozenValue* frozenKind = m_graph.freeze(jsNumber(static_cast<uint32_t>(kind)));
        numberOfRemainingModes--;

        connectFailedBlock();

        if (!numberOfRemainingModes) {
            Node* iterable = get(bytecode.m_iterable);
            addToGraph(CheckIsConstant, OpInfo(frozenSymbolIteratorFunction), get(bytecode.m_symbolIterator));
            addToGraph(CheckStructure, OpInfo(m_graph.addStructureSet(globalObject->arrayIteratorStructure())), iterable);
            Node* kindNode = addToGraph(GetInternalField, OpInfo(static_cast<uint32_t>(JSArrayIterator::Field::Kind)), OpInfo(SpecInt32Only), iterable);
            addToGraph(CheckIsConstant, OpInfo(frozenKind), kindNode);
            // The sentinel cell is a contract that iteratedObject is a plain JSArray; verify it before
            // stamping the sentinel so iteratorNextTryFast can safely cast.
            Node* iteratedObject = addToGraph(GetInternalField, OpInfo(static_cast<uint32_t>(JSArrayIterator::Field::IteratedObject)), OpInfo(SpecObject), iterable);
            addToGraph(Check, Edge(iteratedObject, ArrayUse));
        } else {
            BasicBlock* fastBlock = allocateUntargetableBlock();
            BasicBlock* kindCheckBlock = allocateUntargetableBlock();
            BasicBlock* iteratedObjectCheckBlock = allocateUntargetableBlock();
            failedBlock = allocateUntargetableBlock();

            Node* isKnownIterFunction = addToGraph(CompareEqPtr, OpInfo(frozenSymbolIteratorFunction), get(bytecode.m_symbolIterator));
            // Unlike FastMap / FastSet, FastArrayValues / Keys / Entries reuses the
            // input iterator (m_iterator = m_iterable) instead of constructing a fresh one. The
            // iterator therefore carries the iterable's realm, so we need our realm's
            // arrayIteratorStructure for the per-realm arrayIteratorProtocolWatchpointSet to apply
            // to the iterator we will actually drive.
            MatchStructureData* matchData = m_graph.m_matchStructureData.add();
            MatchStructureVariant matchVariant;
            matchVariant.structure = m_graph.registerStructure(globalObject->arrayIteratorStructure());
            matchVariant.result = true;
            matchData->variants.append(WTF::move(matchVariant));
            Node* isArrayIter = addToGraph(MatchStructure, OpInfo(matchData), get(bytecode.m_iterable));
            Node* andResult = addToGraph(ArithBitAnd, isArrayIter, isKnownIterFunction);

            BranchData* branchData = m_graph.m_branchData.add();
            branchData->taken = BranchTarget(kindCheckBlock);
            branchData->notTaken = BranchTarget(failedBlock);

            emitExitOK();

            addToGraph(Branch, OpInfo(branchData), andResult);
            flushForTerminal();

            m_currentBlock = kindCheckBlock;
            clearCaches();
            keepUsesOfCurrentInstructionAlive(currentInstruction, m_currentIndex.checkpoint());

            Node* kindNode = addToGraph(GetInternalField, OpInfo(static_cast<uint32_t>(JSArrayIterator::Field::Kind)), OpInfo(SpecInt32Only), get(bytecode.m_iterable));
            Node* expectedKindNode = jsConstant(jsNumber(static_cast<uint32_t>(kind)));
            Node* isKindMatch = addToGraph(CompareStrictEq, kindNode, expectedKindNode);

            BranchData* kindBranchData = m_graph.m_branchData.add();
            kindBranchData->taken = BranchTarget(iteratedObjectCheckBlock);
            kindBranchData->notTaken = BranchTarget(failedBlock);

            emitExitOK();

            addToGraph(Branch, OpInfo(kindBranchData), isKindMatch);
            flushForTerminal();

            m_currentBlock = iteratedObjectCheckBlock;
            clearCaches();
            keepUsesOfCurrentInstructionAlive(currentInstruction, m_currentIndex.checkpoint());

            Node* iteratedObject = addToGraph(GetInternalField, OpInfo(static_cast<uint32_t>(JSArrayIterator::Field::IteratedObject)), OpInfo(SpecObject), get(bytecode.m_iterable));
            Node* isIteratedArray = addToGraph(IsCellWithType, OpInfo(JSTypeRange { ArrayType, ArrayType }), iteratedObject);

            BranchData* arrayBranchData = m_graph.m_branchData.add();
            arrayBranchData->taken = BranchTarget(fastBlock);
            arrayBranchData->notTaken = BranchTarget(failedBlock);

            emitExitOK();

            addToGraph(Branch, OpInfo(arrayBranchData), isIteratedArray);
            flushForTerminal();

            m_currentBlock = fastBlock;
            clearCaches();
            keepUsesOfCurrentInstructionAlive(currentInstruction, m_currentIndex.checkpoint());
        }

        Node* next = jsConstant(sentinelCell);
        set(bytecode.m_iterator, get(bytecode.m_iterable));
        set(bytecode.m_next, next);

        m_currentIndex = osrExitIndex;
        m_exitOK = true;
        processSetLocalQueue();

        addToGraph(Jump, OpInfo(continuation));
        generatedCase = true;
    };

    if (seenModes & IterationMode::FastArrayValues) {
        emitFastArrayIteratorOpen(IterationKind::Values, m_vm->fastArrayValuesSentinel());
        m_currentIndex = startIndex;
    }

    if (seenModes & IterationMode::FastArrayKeys) {
        emitFastArrayIteratorOpen(IterationKind::Keys, m_vm->fastArrayKeysSentinel());
        m_currentIndex = startIndex;
    }

    if (seenModes & IterationMode::FastArrayEntries) {
        emitFastArrayIteratorOpen(IterationKind::Entries, m_vm->fastArrayEntriesSentinel());
        m_currentIndex = startIndex;
    }

    auto emitFastMapIteratorReuseOpen = [&](IterationKind kind, JSSentinel* sentinelCell) {
        m_graph.watchpoints().addLazily(globalObject->mapIteratorProtocolWatchpointSet());

        ASSERT(globalObject->iteratorProtoSymbolIteratorFunctionConcurrently());
        FrozenValue* frozenSymbolIteratorFunction = m_graph.freeze(globalObject->iteratorProtoSymbolIteratorFunctionConcurrently());
        FrozenValue* frozenKind = m_graph.freeze(jsNumber(static_cast<uint32_t>(kind)));
        numberOfRemainingModes--;

        connectFailedBlock();

        if (!numberOfRemainingModes) {
            Node* iterable = get(bytecode.m_iterable);
            addToGraph(CheckIsConstant, OpInfo(frozenSymbolIteratorFunction), get(bytecode.m_symbolIterator));
            addToGraph(CheckStructure, OpInfo(m_graph.addStructureSet(globalObject->mapIteratorStructure())), iterable);
            Node* kindNode = addToGraph(GetInternalField, OpInfo(static_cast<uint32_t>(JSMapIterator::Field::Kind)), OpInfo(SpecInt32Only), iterable);
            addToGraph(CheckIsConstant, OpInfo(frozenKind), kindNode);
        } else {
            BasicBlock* fastBlock = allocateUntargetableBlock();
            BasicBlock* kindCheckBlock = allocateUntargetableBlock();
            failedBlock = allocateUntargetableBlock();

            Node* isKnownIterFunction = addToGraph(CompareEqPtr, OpInfo(frozenSymbolIteratorFunction), get(bytecode.m_symbolIterator));
            MatchStructureData* matchData = m_graph.m_matchStructureData.add();
            MatchStructureVariant matchVariant;
            matchVariant.structure = m_graph.registerStructure(globalObject->mapIteratorStructure());
            matchVariant.result = true;
            matchData->variants.append(WTF::move(matchVariant));
            Node* isMapIter = addToGraph(MatchStructure, OpInfo(matchData), get(bytecode.m_iterable));
            Node* andResult = addToGraph(ArithBitAnd, isMapIter, isKnownIterFunction);

            BranchData* branchData = m_graph.m_branchData.add();
            branchData->taken = BranchTarget(kindCheckBlock);
            branchData->notTaken = BranchTarget(failedBlock);

            emitExitOK();

            addToGraph(Branch, OpInfo(branchData), andResult);
            flushForTerminal();

            m_currentBlock = kindCheckBlock;
            clearCaches();
            keepUsesOfCurrentInstructionAlive(currentInstruction, m_currentIndex.checkpoint());

            Node* kindNode = addToGraph(GetInternalField, OpInfo(static_cast<uint32_t>(JSMapIterator::Field::Kind)), OpInfo(SpecInt32Only), get(bytecode.m_iterable));
            Node* expectedKindNode = jsConstant(jsNumber(static_cast<uint32_t>(kind)));
            Node* isKindMatch = addToGraph(CompareStrictEq, kindNode, expectedKindNode);

            BranchData* kindBranchData = m_graph.m_branchData.add();
            kindBranchData->taken = BranchTarget(fastBlock);
            kindBranchData->notTaken = BranchTarget(failedBlock);

            emitExitOK();

            addToGraph(Branch, OpInfo(kindBranchData), isKindMatch);
            flushForTerminal();

            m_currentBlock = fastBlock;
            clearCaches();
            keepUsesOfCurrentInstructionAlive(currentInstruction, m_currentIndex.checkpoint());
        }

        Node* next = jsConstant(sentinelCell);
        set(bytecode.m_iterator, get(bytecode.m_iterable));
        set(bytecode.m_next, next);

        m_currentIndex = osrExitIndex;
        m_exitOK = true;
        processSetLocalQueue();

        addToGraph(Jump, OpInfo(continuation));
        generatedCase = true;
    };

    auto emitFastSetIteratorReuseOpen = [&](IterationKind kind, JSSentinel* sentinelCell) {
        m_graph.watchpoints().addLazily(globalObject->setIteratorProtocolWatchpointSet());

        ASSERT(globalObject->iteratorProtoSymbolIteratorFunctionConcurrently());
        FrozenValue* frozenSymbolIteratorFunction = m_graph.freeze(globalObject->iteratorProtoSymbolIteratorFunctionConcurrently());
        FrozenValue* frozenKind = m_graph.freeze(jsNumber(static_cast<uint32_t>(kind)));
        numberOfRemainingModes--;

        connectFailedBlock();

        if (!numberOfRemainingModes) {
            Node* iterable = get(bytecode.m_iterable);
            addToGraph(CheckIsConstant, OpInfo(frozenSymbolIteratorFunction), get(bytecode.m_symbolIterator));
            addToGraph(CheckStructure, OpInfo(m_graph.addStructureSet(globalObject->setIteratorStructure())), iterable);
            Node* kindNode = addToGraph(GetInternalField, OpInfo(static_cast<uint32_t>(JSSetIterator::Field::Kind)), OpInfo(SpecInt32Only), iterable);
            addToGraph(CheckIsConstant, OpInfo(frozenKind), kindNode);
        } else {
            BasicBlock* fastBlock = allocateUntargetableBlock();
            BasicBlock* kindCheckBlock = allocateUntargetableBlock();
            failedBlock = allocateUntargetableBlock();

            Node* isKnownIterFunction = addToGraph(CompareEqPtr, OpInfo(frozenSymbolIteratorFunction), get(bytecode.m_symbolIterator));
            MatchStructureData* matchData = m_graph.m_matchStructureData.add();
            MatchStructureVariant matchVariant;
            matchVariant.structure = m_graph.registerStructure(globalObject->setIteratorStructure());
            matchVariant.result = true;
            matchData->variants.append(WTF::move(matchVariant));
            Node* isSetIter = addToGraph(MatchStructure, OpInfo(matchData), get(bytecode.m_iterable));
            Node* andResult = addToGraph(ArithBitAnd, isSetIter, isKnownIterFunction);

            BranchData* branchData = m_graph.m_branchData.add();
            branchData->taken = BranchTarget(kindCheckBlock);
            branchData->notTaken = BranchTarget(failedBlock);

            emitExitOK();

            addToGraph(Branch, OpInfo(branchData), andResult);
            flushForTerminal();

            m_currentBlock = kindCheckBlock;
            clearCaches();
            keepUsesOfCurrentInstructionAlive(currentInstruction, m_currentIndex.checkpoint());

            Node* kindNode = addToGraph(GetInternalField, OpInfo(static_cast<uint32_t>(JSSetIterator::Field::Kind)), OpInfo(SpecInt32Only), get(bytecode.m_iterable));
            Node* expectedKindNode = jsConstant(jsNumber(static_cast<uint32_t>(kind)));
            Node* isKindMatch = addToGraph(CompareStrictEq, kindNode, expectedKindNode);

            BranchData* kindBranchData = m_graph.m_branchData.add();
            kindBranchData->taken = BranchTarget(fastBlock);
            kindBranchData->notTaken = BranchTarget(failedBlock);

            emitExitOK();

            addToGraph(Branch, OpInfo(kindBranchData), isKindMatch);
            flushForTerminal();

            m_currentBlock = fastBlock;
            clearCaches();
            keepUsesOfCurrentInstructionAlive(currentInstruction, m_currentIndex.checkpoint());
        }

        Node* next = jsConstant(sentinelCell);
        set(bytecode.m_iterator, get(bytecode.m_iterable));
        set(bytecode.m_next, next);

        m_currentIndex = osrExitIndex;
        m_exitOK = true;
        processSetLocalQueue();

        addToGraph(Jump, OpInfo(continuation));
        generatedCase = true;
    };

    // Only share the exhausted iterator when it is saved across suspensions; otherwise the merge
    // prevents ObjectAllocationSinking from eliminating the fresh iterator.
    auto emitStorageWithExhaustedIteratorShortcut = [&](JSCell* exhaustedIterator, UseKind useKind, JSSentinel* sentinelCell) -> std::pair<Node*, Node*> {
        Node* iterated = get(bytecode.m_iterable);
        Node* storage = addToGraph(MapStorage, Edge(iterated, useKind));
        if (!bytecode.m_isImmediatelyStepped || m_graph.hasDebuggerEnabled() || !exhaustedIterator || !isIteratorSavedAcrossSuspensions())
            return { iterated, storage };

        BasicBlock* noStorageBlock = allocateUntargetableBlock();
        BasicBlock* hasStorageBlock = allocateUntargetableBlock();
        BranchData* branchData = m_graph.m_branchData.add();
        branchData->taken = BranchTarget(noStorageBlock);
        branchData->notTaken = BranchTarget(hasStorageBlock);
        emitExitOK();
        addToGraph(Branch, OpInfo(branchData), addToGraph(IsEmpty, storage));
        flushForTerminal();

        m_currentBlock = noStorageBlock;
        clearCaches();
        keepUsesOfCurrentInstructionAlive(currentInstruction, m_currentIndex.checkpoint());
        set(bytecode.m_iterator, weakJSConstant(exhaustedIterator));
        set(bytecode.m_next, jsConstant(sentinelCell));
        m_currentIndex = osrExitIndex;
        m_exitOK = true;
        processSetLocalQueue();
        addToGraph(Jump, OpInfo(continuation));
        m_currentIndex = startIndex;

        m_currentBlock = hasStorageBlock;
        clearCaches();
        keepUsesOfCurrentInstructionAlive(currentInstruction, m_currentIndex.checkpoint());
        emitExitOK();
        iterated = get(bytecode.m_iterable);
        return { iterated, addToGraph(MapStorage, Edge(iterated, useKind)) };
    };

    if (seenModes & IterationMode::FastMap) {
        auto& mapIteratorProtocolWatchpointSet = globalObject->mapIteratorProtocolWatchpointSet();
        m_graph.watchpoints().addLazily(mapIteratorProtocolWatchpointSet);

        ASSERT_WITH_MESSAGE(globalObject->mapProtoEntriesFunctionConcurrently(), "The only way we could have seen FastMap is if we saw this function in the LLInt/Baseline so the iterator function should be allocated.");
        FrozenValue* frozenMapEntriesFunction = m_graph.freeze(globalObject->mapProtoEntriesFunctionConcurrently());
        numberOfRemainingModes--;

        connectFailedBlock();

        if (!numberOfRemainingModes) {
            addToGraph(CheckIsConstant, OpInfo(frozenMapEntriesFunction), get(bytecode.m_symbolIterator));
            addToGraph(Check, Edge(get(bytecode.m_iterable), MapObjectUse));
        } else {
            BasicBlock* fastMapBlock = allocateUntargetableBlock();
            failedBlock = allocateUntargetableBlock();

            Node* isKnownIterFunction = addToGraph(CompareEqPtr, OpInfo(frozenMapEntriesFunction), get(bytecode.m_symbolIterator));
            Node* isMap = addToGraph(IsCellWithType, OpInfo(JSTypeRange { JSMapType, JSMapType }), get(bytecode.m_iterable));

            BranchData* branchData = m_graph.m_branchData.add();
            branchData->taken = BranchTarget(fastMapBlock);
            branchData->notTaken = BranchTarget(failedBlock);

            Node* andResult = addToGraph(ArithBitAnd, isMap, isKnownIterFunction);

            emitExitOK();

            addToGraph(Branch, OpInfo(branchData), andResult);
            flushForTerminal();

            m_currentBlock = fastMapBlock;
            clearCaches();
            keepUsesOfCurrentInstructionAlive(currentInstruction, m_currentIndex.checkpoint());
        }

        auto [iterated, storage] = emitStorageWithExhaustedIteratorShortcut(globalObject->exhaustedMapIteratorConcurrently(), MapObjectUse, m_vm->fastMapEntriesSentinel());
        Node* kindNode = jsConstant(jsNumber(static_cast<uint32_t>(IterationKind::Entries)));
        Node* next = jsConstant(m_vm->fastMapEntriesSentinel());
        Node* iterator = addToGraph(NewInternalFieldObject, OpInfo(m_graph.registerStructure(globalObject->mapIteratorStructure())));
        addToGraph(PutInternalField, OpInfo(static_cast<uint32_t>(JSMapIterator::Field::IteratedObject)), iterator, iterated);
        addToGraph(PutInternalField, OpInfo(static_cast<uint32_t>(JSMapIterator::Field::Storage)), iterator, storage);
        addToGraph(PutInternalField, OpInfo(static_cast<uint32_t>(JSMapIterator::Field::Kind)), iterator, kindNode);
        set(bytecode.m_iterator, iterator);

        set(bytecode.m_next, next);

        m_currentIndex = osrExitIndex;
        m_exitOK = true;
        processSetLocalQueue();

        addToGraph(Jump, OpInfo(continuation));
        generatedCase = true;
        m_currentIndex = startIndex;
    }

    if (seenModes & IterationMode::FastMapKeys) {
        emitFastMapIteratorReuseOpen(IterationKind::Keys, m_vm->fastMapKeysSentinel());
        m_currentIndex = startIndex;
    }

    if (seenModes & IterationMode::FastMapValues) {
        emitFastMapIteratorReuseOpen(IterationKind::Values, m_vm->fastMapValuesSentinel());
        m_currentIndex = startIndex;
    }

    if (seenModes & IterationMode::FastMapEntries) {
        emitFastMapIteratorReuseOpen(IterationKind::Entries, m_vm->fastMapEntriesSentinel());
        m_currentIndex = startIndex;
    }

    if (seenModes & IterationMode::FastSet) {
        auto& setIteratorProtocolWatchpointSet = globalObject->setIteratorProtocolWatchpointSet();
        m_graph.watchpoints().addLazily(setIteratorProtocolWatchpointSet);

        ASSERT_WITH_MESSAGE(globalObject->setProtoValuesFunctionConcurrently(), "The only way we could have seen FastSet is if we saw this function in the LLInt/Baseline so the iterator function should be allocated.");
        FrozenValue* frozenSetValuesFunction = m_graph.freeze(globalObject->setProtoValuesFunctionConcurrently());
        numberOfRemainingModes--;

        connectFailedBlock();

        if (!numberOfRemainingModes) {
            addToGraph(CheckIsConstant, OpInfo(frozenSetValuesFunction), get(bytecode.m_symbolIterator));
            addToGraph(Check, Edge(get(bytecode.m_iterable), SetObjectUse));
        } else {
            BasicBlock* fastSetBlock = allocateUntargetableBlock();
            failedBlock = allocateUntargetableBlock();

            Node* isKnownIterFunction = addToGraph(CompareEqPtr, OpInfo(frozenSetValuesFunction), get(bytecode.m_symbolIterator));
            Node* isSet = addToGraph(IsCellWithType, OpInfo(JSTypeRange { JSSetType, JSSetType }), get(bytecode.m_iterable));

            BranchData* branchData = m_graph.m_branchData.add();
            branchData->taken = BranchTarget(fastSetBlock);
            branchData->notTaken = BranchTarget(failedBlock);

            Node* andResult = addToGraph(ArithBitAnd, isSet, isKnownIterFunction);

            emitExitOK();

            addToGraph(Branch, OpInfo(branchData), andResult);
            flushForTerminal();

            m_currentBlock = fastSetBlock;
            clearCaches();
            keepUsesOfCurrentInstructionAlive(currentInstruction, m_currentIndex.checkpoint());
        }

        auto [iterated, storage] = emitStorageWithExhaustedIteratorShortcut(globalObject->exhaustedSetIteratorConcurrently(), SetObjectUse, m_vm->fastSetValuesSentinel());
        Node* kindNode = jsConstant(jsNumber(static_cast<uint32_t>(IterationKind::Values)));
        Node* next = jsConstant(m_vm->fastSetValuesSentinel());
        Node* iterator = addToGraph(NewInternalFieldObject, OpInfo(m_graph.registerStructure(globalObject->setIteratorStructure())));
        addToGraph(PutInternalField, OpInfo(static_cast<uint32_t>(JSSetIterator::Field::IteratedObject)), iterator, iterated);
        addToGraph(PutInternalField, OpInfo(static_cast<uint32_t>(JSSetIterator::Field::Storage)), iterator, storage);
        addToGraph(PutInternalField, OpInfo(static_cast<uint32_t>(JSSetIterator::Field::Kind)), iterator, kindNode);
        set(bytecode.m_iterator, iterator);

        set(bytecode.m_next, next);

        m_currentIndex = osrExitIndex;
        m_exitOK = true;
        processSetLocalQueue();

        addToGraph(Jump, OpInfo(continuation));
        generatedCase = true;
        m_currentIndex = startIndex;
    }

    if (seenModes & IterationMode::FastSetValues) {
        emitFastSetIteratorReuseOpen(IterationKind::Values, m_vm->fastSetValuesSentinel());
        m_currentIndex = startIndex;
    }

    if (seenModes & IterationMode::FastSetEntries) {
        emitFastSetIteratorReuseOpen(IterationKind::Entries, m_vm->fastSetEntriesSentinel());
        m_currentIndex = startIndex;
    }

    if (seenModes & IterationMode::FastString) {
        auto& stringIteratorProtocolWatchpointSet = globalObject->stringIteratorProtocolWatchpointSet();
        m_graph.watchpoints().addLazily(stringIteratorProtocolWatchpointSet);

        ASSERT_WITH_MESSAGE(globalObject->stringProtoSymbolIteratorFunctionConcurrently(), "The only way we could have seen FastString is if we saw this function in the LLInt/Baseline so the iterator function should be allocated.");
        FrozenValue* frozenStringSymbolIteratorFunction = m_graph.freeze(globalObject->stringProtoSymbolIteratorFunctionConcurrently());
        numberOfRemainingModes--;

        connectFailedBlock();

        Node* symbolIterator = get(bytecode.m_symbolIterator);

        if (!numberOfRemainingModes) {
            addToGraph(CheckIsConstant, OpInfo(frozenStringSymbolIteratorFunction), symbolIterator);
            addToGraph(Check, Edge(get(bytecode.m_iterable), StringUse));
        } else {
            BasicBlock* fastStringBlock = allocateUntargetableBlock();
            failedBlock = allocateUntargetableBlock();

            Node* isKnownIterFunction = addToGraph(CompareEqPtr, OpInfo(frozenStringSymbolIteratorFunction), symbolIterator);
            Node* isString = addToGraph(IsCellWithType, OpInfo(JSTypeRange { StringType, StringType }), get(bytecode.m_iterable));

            BranchData* branchData = m_graph.m_branchData.add();
            branchData->taken = BranchTarget(fastStringBlock);
            branchData->notTaken = BranchTarget(failedBlock);

            Node* andResult = addToGraph(ArithBitAnd, isString, isKnownIterFunction);

            emitExitOK();

            addToGraph(Branch, OpInfo(branchData), andResult);
            flushForTerminal();

            m_currentBlock = fastStringBlock;
            clearCaches();
            keepUsesOfCurrentInstructionAlive(currentInstruction, m_currentIndex.checkpoint());
        }

        set(bytecode.m_iterator, jsConstant(m_vm->fastStringSentinel()));
        set(bytecode.m_next, jsConstant(jsNumber(0)));

        m_currentIndex = osrExitIndex;
        m_exitOK = true;
        processSetLocalQueue();

        addToGraph(Jump, OpInfo(continuation));
        generatedCase = true;
        m_currentIndex = startIndex;
    }

    if (seenModes & IterationMode::Generic) {
        ASSERT(numberOfRemainingModes);

        connectFailedBlock();

        Terminality terminality = handleCall<OpIteratorOpen>(currentInstruction, Call, CallMode::Regular, nextCheckpoint(), nullptr);
        ASSERT_UNUSED(terminality, terminality == NonTerminal);
        progressToNextCheckpoint();

        BasicBlock* notObjectBlock = allocateUntargetableBlock();
        BasicBlock* isObjectBlock = allocateUntargetableBlock();
        BranchData* branchData = m_graph.m_branchData.add();
        branchData->taken = BranchTarget(isObjectBlock);
        branchData->notTaken = BranchTarget(notObjectBlock);
        addToGraph(Branch, OpInfo(branchData), addToGraph(IsObject, get(bytecode.m_iterator)));

        {
            m_currentBlock = notObjectBlock;
            clearCaches();
            keepUsesOfCurrentInstructionAlive(currentInstruction, m_currentIndex.checkpoint());
            LazyJSValue errorString = LazyJSValue::newString(m_graph, "Iterator result interface is not an object."_s);
            OpInfo info = OpInfo(m_graph.m_lazyJSValues.add(errorString));
            Node* errorMessage = addToGraph(LazyJSConstant, info);
            addToGraph(ThrowStaticError, OpInfo(ErrorType::TypeError), errorMessage);
            flushForTerminal();
        }

        {
            m_currentBlock = isObjectBlock;
            clearCaches();
            keepUsesOfCurrentInstructionAlive(currentInstruction, m_currentIndex.checkpoint());
            SpeculatedType prediction = getPrediction();

            Node* base = get(bytecode.m_iterator);
            auto* nextImpl = m_vm->propertyNames->next.impl();
            unsigned identifierNumber = m_graph.identifiers().ensure(nextImpl);

            GetByStatus getByStatus = GetByStatus::computeFor(
                m_inlineStackTop->m_profiledBlock,
                m_inlineStackTop->m_baselineMap, m_icContextStack,
                currentCodeOrigin());

            handleGetById(bytecode.m_next, prediction, base, CacheableIdentifier::createFromImmortalIdentifier(nextImpl), identifierNumber, getByStatus, AccessType::GetById, osrExitIndex);

            // Do our set locals. We don't want to run our get_by_id again so we move to the next bytecode.
            m_currentIndex = osrExitIndex;
            m_exitOK = true;
            processSetLocalQueue();

            addToGraph(Jump, OpInfo(continuation));
        }
        generatedCase = true;
        m_currentIndex = startIndex;
    }

    ASSERT(!failedBlock);
    if (!generatedCase) {
        Node* result = jsConstant(JSValue());
        addToGraph(ForceOSRExit);
        addToGraph(Phantom, get(bytecode.m_symbolIterator));
        addToGraph(Phantom, get(bytecode.m_iterable));
        set(bytecode.m_iterator, result);
        set(bytecode.m_next, result);

        m_currentIndex = osrExitIndex;
        m_exitOK = true;
        processSetLocalQueue();

        addToGraph(Jump, OpInfo(continuation));
        m_currentIndex = startIndex;
    }

    m_currentBlock = continuation;
    clearCaches();
}

void ByteCodeParser::handleIteratorNext(const JSInstruction* currentInstruction, BytecodeIndex osrExitIndex, std::optional<FusedBranch> fusedBranch)
{
    CodeBlock* codeBlock = m_inlineStackTop->m_codeBlock;
    auto bytecode = currentInstruction->as<OpIteratorNext>();
    auto& metadata = bytecode.metadata(codeBlock);
    uint32_t seenModes = metadata.m_iterationMetadata.seenModes;

    JSGlobalObject* globalObject = m_inlineStackTop->m_codeBlock->globalObjectFor(currentCodeOrigin());

    if (!globalObject->arrayIteratorProtocolWatchpointSet().isStillValid()) {
        seenModes &= ~static_cast<uint32_t>(IterationMode::FastArrayValues);
        seenModes &= ~static_cast<uint32_t>(IterationMode::FastArrayKeys);
        seenModes &= ~static_cast<uint32_t>(IterationMode::FastArrayEntries);
    }
    if (!globalObject->mapIteratorProtocolWatchpointSet().isStillValid()) {
        seenModes &= ~static_cast<uint32_t>(IterationMode::FastMap);
        seenModes &= ~static_cast<uint32_t>(IterationMode::FastMapKeys);
        seenModes &= ~static_cast<uint32_t>(IterationMode::FastMapValues);
        seenModes &= ~static_cast<uint32_t>(IterationMode::FastMapEntries);
    }
    if (!globalObject->setIteratorProtocolWatchpointSet().isStillValid()) {
        seenModes &= ~static_cast<uint32_t>(IterationMode::FastSet);
        seenModes &= ~static_cast<uint32_t>(IterationMode::FastSetValues);
        seenModes &= ~static_cast<uint32_t>(IterationMode::FastSetEntries);
    }

    unsigned numberOfRemainingModes = std::popcount(seenModes);
    ASSERT(numberOfRemainingModes <= numberOfIterationModes);
    bool generatedCase = false;

    BasicBlock* failedBlock = nullptr;
    auto connectFailedBlock = [&] {
        if (failedBlock) {
            ASSERT(generatedCase);
            m_currentBlock = failedBlock;
            clearCaches();
            keepUsesOfCurrentInstructionAlive(currentInstruction, m_currentIndex.checkpoint());
            failedBlock = nullptr;
        }
    };

    BasicBlock* continuation = fusedBranch ? nullptr : allocateUntargetableBlock();

    BytecodeIndex startIndex = m_currentIndex;

    auto branchOnDone = [&] {
        if (fusedBranch)
            addFusedBranch(*fusedBranch, get(bytecode.m_done));
        else
            addToGraph(Jump, OpInfo(continuation));
    };

    auto speculatedGet = [&](VirtualRegister operand, SpeculatedType type, UseKind useKind) {
        Node* node = addToGraph(IdentityWithProfile, OpInfo(type), get(operand));
        addToGraph(Check, Edge(node, useKind));
        return node;
    };

    // The fast paths predict the iterated value from the getValue checkpoint's value profile.
    auto addIteratedValue = [&](auto&&... args) {
        SetForScope semanticOrigin(m_currentSemanticOrigin, CodeOrigin(BytecodeIndex(m_currentIndex.offset(), OpIteratorNext::getValue), inlineCallFrame()));
        return addToGraph(std::forward<decltype(args)>(args)...);
    };

    auto emitFastArrayIteratorNext = [&](IterationKind kind, JSSentinel* sentinelCell) {
        bool hasIterator = sentinelCell != m_vm->fastArraySentinel();
        VirtualRegister sentinelOperand = hasIterator ? bytecode.m_next : bytecode.m_iterator;
        if (hasIterator)
            m_graph.watchpoints().addLazily(globalObject->arrayIteratorProtocolWatchpointSet());

        auto getIteratedObject = [&] {
            if (hasIterator)
                return addToGraph(GetInternalField, OpInfo(static_cast<uint32_t>(JSArrayIterator::Field::IteratedObject)), OpInfo(SpecObject), get(bytecode.m_iterator));
            return speculatedGet(bytecode.m_iterable, SpecArray, ArrayUse);
        };
        auto getIndex = [&] {
            if (hasIterator)
                return addToGraph(GetInternalField, OpInfo(static_cast<uint32_t>(JSArrayIterator::Field::Index)), OpInfo(SpecInt32Only), get(bytecode.m_iterator));
            return speculatedGet(bytecode.m_next, SpecInt32Only, Int32Use);
        };
        auto setIndex = [&](Node* index) {
            if (hasIterator)
                addToGraph(PutInternalField, OpInfo(static_cast<uint32_t>(JSArrayIterator::Field::Index)), get(bytecode.m_iterator), index);
            else
                set(bytecode.m_next, index);
        };

        numberOfRemainingModes--;

        connectFailedBlock();

        FrozenValue* frozenSentinel = m_graph.freeze(sentinelCell);
        if (!numberOfRemainingModes)
            addToGraph(CheckIsConstant, OpInfo(frozenSentinel), get(sentinelOperand));
        else {
            Node* isFastSentinel = addToGraph(CompareEqPtr, OpInfo(frozenSentinel), get(sentinelOperand));

            emitExitOK();

            failedBlock = allocateUntargetableBlock();
            BasicBlock* fastBlock = allocateUntargetableBlock();

            BranchData* branchData = m_graph.m_branchData.add();
            branchData->taken = BranchTarget(fastBlock);
            branchData->notTaken = BranchTarget(failedBlock);
            addToGraph(Branch, OpInfo(branchData), isFastSentinel);

            m_currentBlock = fastBlock;
            clearCaches();
            keepUsesOfCurrentInstructionAlive(currentInstruction, m_currentIndex.checkpoint());
        }

        BasicBlock* isDoneBlock = allocateUntargetableBlock();
        BasicBlock* doLoadBlock = allocateUntargetableBlock();

        ArrayMode arrayMode = getArrayMode(metadata.m_iterableProfile, Array::Read);
        auto prediction = getPredictionWithoutOSRExit(BytecodeIndex(m_currentIndex.offset(), OpIteratorNext::getValue));

        {
            // FIXME: doneIndex is -1 so it seems like we should be able to do CompareBelow(index, length). See: https://bugs.webkit.org/show_bug.cgi?id=210927
            Node* doneIndex = jsConstant(jsNumber(JSArrayIterator::doneIndex));
            Node* index = getIndex();
            Node* isDone = addToGraph(CompareStrictEq, index, doneIndex);

            Node* iteratedObject = getIteratedObject();
            Node* length = nullptr;
            if (arrayMode.type() == Array::Generic) {
                auto* data = m_graph.m_getByIdData.add(GetByIdData { CacheableIdentifier::createFromImmortalIdentifier(m_vm->propertyNames->length.impl()), CacheType::GetByIdSelf });
                length = addToGraph(GetById, OpInfo(data), OpInfo(SpecInt32Only), iteratedObject);
            } else {
                Node* butterfly = addToGraph(GetButterfly, iteratedObject);
                length = addToGraph(GetArrayLength, OpInfo(arrayMode.asWord()), Edge(iteratedObject), Edge(butterfly, KnownStorageUse));
            }
            // GetById clobbers the world, and GetArrayLength is pessimized prior to fixup.
            emitExitOK();
            Node* isOutOfBounds = addToGraph(CompareGreaterEq, Edge(index, Int32Use), Edge(length, Int32Use));

            isDone = addToGraph(ArithBitOr, isDone, isOutOfBounds);
            // The above compare doesn't produce effects since we know the values are booleans. We don't set UseKinds because Fixup likes to add edges.
            emitExitOK();

            BranchData* branchData = m_graph.m_branchData.add();
            branchData->taken = BranchTarget(isDoneBlock);
            branchData->notTaken = BranchTarget(doLoadBlock);
            addToGraph(Branch, OpInfo(branchData), isDone);
        }

        {
            m_currentBlock = doLoadBlock;
            clearCaches();
            keepUsesOfCurrentInstructionAlive(currentInstruction, m_currentIndex.checkpoint());
            Node* index = getIndex();
            Node* one = jsConstant(jsNumber(1));
            Node* newIndex = makeSafe(addToGraph(ArithAdd, index, one));
            Node* falseNode = jsConstant(jsBoolean(false));

            Node* value = nullptr;
            if (kind == IterationKind::Keys)
                value = index;
            else {
                Node* iteratedObjectInLoad = getIteratedObject();
                // FIXME: We could consider making this not vararg, since it only uses three child slots.
                // https://bugs.webkit.org/show_bug.cgi?id=184192
                addVarArgChild(iteratedObjectInLoad);
                addVarArgChild(index);
                addVarArgChild(nullptr); // Leave room for property storage.
                Node* element = kind == IterationKind::Values
                    ? addIteratedValue(Node::VarArg, GetByVal, OpInfo(arrayMode.asWord()), OpInfo(prediction))
                    : addToGraph(Node::VarArg, GetByVal, OpInfo(arrayMode.asWord()), OpInfo(prediction));
                if (kind == IterationKind::Entries) {
                    emitExitOK();
                    addVarArgChild(index);
                    addVarArgChild(element);
                    unsigned vectorHint = 2;
                    value = addToGraph(Node::VarArg, NewArray, OpInfo(ArrayWithContiguous), OpInfo(vectorHint));
                } else
                    value = element;
            }

            set(bytecode.m_value, value);
            set(bytecode.m_done, falseNode);
            setIndex(newIndex);

            // Do our set locals. We don't want to run our getByVal again so we move to the next bytecode.
            m_currentIndex = osrExitIndex;
            m_exitOK = true;
            processSetLocalQueue();

            branchOnDone();
        }

        // Roll back the checkpoint.
        m_currentIndex = startIndex;

        {
            m_currentBlock = isDoneBlock;
            clearCaches();
            keepUsesOfCurrentInstructionAlive(currentInstruction, m_currentIndex.checkpoint());
            Node* trueNode = jsConstant(jsBoolean(true));
            Node* doneIndex = jsConstant(jsNumber(-1));
            Node* bottomNode = jsConstant(m_graph.bottomValueMatchingSpeculation(prediction));

            set(bytecode.m_value, bottomNode);
            set(bytecode.m_done, trueNode);
            setIndex(doneIndex);

            // Do our set locals. We don't want to run this again so we have to move the exit origin forward.
            m_currentIndex = osrExitIndex;
            m_exitOK = true;
            processSetLocalQueue();

            branchOnDone();
        }

        m_currentIndex = startIndex;
        generatedCase = true;
    };

    if (seenModes & IterationMode::FastArray)
        emitFastArrayIteratorNext(IterationKind::Values, m_vm->fastArraySentinel());

    if (seenModes & IterationMode::FastArrayValues)
        emitFastArrayIteratorNext(IterationKind::Values, m_vm->fastArrayValuesSentinel());

    if (seenModes & IterationMode::FastArrayKeys)
        emitFastArrayIteratorNext(IterationKind::Keys, m_vm->fastArrayKeysSentinel());

    if (seenModes & IterationMode::FastArrayEntries)
        emitFastArrayIteratorNext(IterationKind::Entries, m_vm->fastArrayEntriesSentinel());

    auto emitFastMapIteratorNext = [&](IterationKind kind, JSSentinel* sentinelCell) {
        m_graph.watchpoints().addLazily(globalObject->mapIteratorProtocolWatchpointSet());
        numberOfRemainingModes--;

        connectFailedBlock();

        FrozenValue* frozenSentinel = m_graph.freeze(sentinelCell);
        if (!numberOfRemainingModes)
            addToGraph(CheckIsConstant, OpInfo(frozenSentinel), get(bytecode.m_next));
        else {
            Node* isFastSentinel = addToGraph(CompareEqPtr, OpInfo(frozenSentinel), get(bytecode.m_next));

            emitExitOK();

            failedBlock = allocateUntargetableBlock();
            BasicBlock* fastMapBlock = allocateUntargetableBlock();

            BranchData* branchData = m_graph.m_branchData.add();
            branchData->taken = BranchTarget(fastMapBlock);
            branchData->notTaken = BranchTarget(failedBlock);
            addToGraph(Branch, OpInfo(branchData), isFastSentinel);

            m_currentBlock = fastMapBlock;
            clearCaches();
            keepUsesOfCurrentInstructionAlive(currentInstruction, m_currentIndex.checkpoint());
        }

        auto prediction = getPredictionWithoutOSRExit(BytecodeIndex(m_currentIndex.offset(), OpIteratorNext::getValue));

        BasicBlock* isDoneBlock = allocateUntargetableBlock();
        BasicBlock* doLoadBlock = allocateUntargetableBlock();

        unsigned storageFieldIndex = static_cast<unsigned>(JSMapIterator::Field::Storage);
        unsigned iteratedObjectFieldIndex = static_cast<unsigned>(JSMapIterator::Field::IteratedObject);
        unsigned entryFieldIndex = static_cast<unsigned>(JSMapIterator::Field::Entry);

        // The iterator is not mutated in this block. We carry the advanced (storage,
        // entry) pair to the successor blocks via tmps and commit it there, so an OSR
        // exit at the iterator_next checkpoint can simply re-run next() cleanly.
        auto nextTmps = allocatePrivateTmps(2);
        Operand tmpStorage = nextTmps.operandAt(0);
        Operand tmpEntry = nextTmps.operandAt(1);

        {
            Node* iterator = get(bytecode.m_iterator);

            Node* storageField = addToGraph(GetInternalField, OpInfo(storageFieldIndex), OpInfo(SpecCellOther | SpecEmpty), iterator);
            Node* iteratedObjectField = addToGraph(GetInternalField, OpInfo(iteratedObjectFieldIndex), OpInfo(SpecMapObject), iterator);
            Node* entryField = addToGraph(GetInternalField, OpInfo(entryFieldIndex), OpInfo(SpecInt32Only), iterator);

            Node* tuple = addToGraph(MapIteratorNext, Edge(storageField), Edge(iteratedObjectField, MapObjectUse), Edge(entryField));

            Node* newStorage = addToGraph(ExtractFromTuple, OpInfo(0), tuple);
            newStorage->setResult(NodeResultJS);
            Node* newEntry = addToGraph(ExtractFromTuple, OpInfo(1), tuple);
            newEntry->setResult(NodeResultInt32);

            // Flush so the successor reads go through a phi merge rather than
            // short-circuiting to the producer, which would create cross-block edges
            // that violate the CPS validator.
            set(tmpStorage, newStorage, ImmediateNakedSet);
            flush(tmpStorage);
            set(tmpEntry, newEntry, ImmediateNakedSet);
            flush(tmpEntry);

            FrozenValue* sentinelConst = m_graph.freezeStrong(m_graph.m_vm.orderedHashTableSentinel());
            Node* doneNode = addToGraph(CompareEqPtr, OpInfo(sentinelConst), newStorage);

            emitExitOK();

            BranchData* branchData = m_graph.m_branchData.add();
            branchData->taken = BranchTarget(isDoneBlock);
            branchData->notTaken = BranchTarget(doLoadBlock);
            addToGraph(Branch, OpInfo(branchData), doneNode);
        }

        {
            m_currentBlock = doLoadBlock;
            clearCaches();
            keepUsesOfCurrentInstructionAlive(currentInstruction, m_currentIndex.checkpoint());

            emitExitOK();

            Node* keyStorage = get(tmpStorage);
            Node* keyEntry = get(tmpEntry);

            Node* value = nullptr;
            switch (kind) {
            case IterationKind::Keys:
                value = addIteratedValue(MapIteratorKey, OpInfo(BucketOwnerType::Map), OpInfo(prediction), Edge(keyStorage), Edge(keyEntry));
                break;
            case IterationKind::Values:
                value = addIteratedValue(MapIteratorValue, OpInfo(BucketOwnerType::Map), OpInfo(prediction), Edge(keyStorage), Edge(keyEntry));
                break;
            case IterationKind::Entries: {
                Node* key = addToGraph(MapIteratorKey, OpInfo(BucketOwnerType::Map), OpInfo(SpecBytecodeTop), Edge(keyStorage), Edge(keyEntry));
                Node* mapValue = addToGraph(MapIteratorValue, OpInfo(BucketOwnerType::Map), OpInfo(SpecBytecodeTop), Edge(keyStorage), Edge(keyEntry));
                addVarArgChild(key);
                addVarArgChild(mapValue);
                unsigned vectorHint = 2;
                value = addToGraph(Node::VarArg, NewArray, OpInfo(ArrayWithContiguous), OpInfo(vectorHint));
                break;
            }
            }
            Node* falseNode = jsConstant(jsBoolean(false));

            // Commit the advanced state after the loads, so a key/value OSR exit cannot
            // leave the iterator partially advanced.
            Node* iterator = get(bytecode.m_iterator);
            addToGraph(PutInternalField, OpInfo(storageFieldIndex), iterator, keyStorage);
            addToGraph(PutInternalField, OpInfo(entryFieldIndex), iterator, keyEntry);

            set(bytecode.m_value, value);
            set(bytecode.m_done, falseNode);

            m_currentIndex = osrExitIndex;
            m_exitOK = true;
            processSetLocalQueue();

            branchOnDone();
        }

        // Roll back the checkpoint.
        m_currentIndex = startIndex;

        {
            m_currentBlock = isDoneBlock;
            clearCaches();
            keepUsesOfCurrentInstructionAlive(currentInstruction, m_currentIndex.checkpoint());

            emitExitOK();

            Node* trueNode = jsConstant(jsBoolean(true));
            Node* bottomNode = jsConstant(m_graph.bottomValueMatchingSpeculation(prediction));

            Node* iterator = get(bytecode.m_iterator);
            addToGraph(PutInternalField, OpInfo(storageFieldIndex), iterator, weakJSConstant(m_graph.m_vm.orderedHashTableSentinel()));

            set(bytecode.m_value, bottomNode);
            set(bytecode.m_done, trueNode);

            // Do our set locals. We don't want to run this again so we have to move the exit origin forward.
            m_currentIndex = osrExitIndex;
            m_exitOK = true;
            processSetLocalQueue();

            branchOnDone();
        }

        m_currentIndex = startIndex;
        generatedCase = true;
    };

    auto emitFastSetIteratorNext = [&](IterationKind kind, JSSentinel* sentinelCell) {
        m_graph.watchpoints().addLazily(globalObject->setIteratorProtocolWatchpointSet());
        numberOfRemainingModes--;

        connectFailedBlock();

        FrozenValue* frozenSentinel = m_graph.freeze(sentinelCell);
        if (!numberOfRemainingModes)
            addToGraph(CheckIsConstant, OpInfo(frozenSentinel), get(bytecode.m_next));
        else {
            Node* isFastSentinel = addToGraph(CompareEqPtr, OpInfo(frozenSentinel), get(bytecode.m_next));

            emitExitOK();

            failedBlock = allocateUntargetableBlock();
            BasicBlock* fastSetBlock = allocateUntargetableBlock();

            BranchData* branchData = m_graph.m_branchData.add();
            branchData->taken = BranchTarget(fastSetBlock);
            branchData->notTaken = BranchTarget(failedBlock);
            addToGraph(Branch, OpInfo(branchData), isFastSentinel);

            m_currentBlock = fastSetBlock;
            clearCaches();
            keepUsesOfCurrentInstructionAlive(currentInstruction, m_currentIndex.checkpoint());
        }

        auto prediction = getPredictionWithoutOSRExit(BytecodeIndex(m_currentIndex.offset(), OpIteratorNext::getValue));

        BasicBlock* isDoneBlock = allocateUntargetableBlock();
        BasicBlock* doLoadBlock = allocateUntargetableBlock();

        unsigned storageFieldIndex = static_cast<unsigned>(JSSetIterator::Field::Storage);
        unsigned iteratedObjectFieldIndex = static_cast<unsigned>(JSSetIterator::Field::IteratedObject);
        unsigned entryFieldIndex = static_cast<unsigned>(JSSetIterator::Field::Entry);

        // The iterator is not mutated in this block. We carry the advanced (storage,
        // entry) pair to the successor blocks via tmps and commit it there, so an OSR
        // exit at the iterator_next checkpoint can simply re-run next() cleanly.
        auto nextTmps = allocatePrivateTmps(2);
        Operand tmpStorage = nextTmps.operandAt(0);
        Operand tmpEntry = nextTmps.operandAt(1);

        {
            Node* iterator = get(bytecode.m_iterator);

            Node* storageField = addToGraph(GetInternalField, OpInfo(storageFieldIndex), OpInfo(SpecCellOther | SpecEmpty), iterator);
            Node* iteratedObjectField = addToGraph(GetInternalField, OpInfo(iteratedObjectFieldIndex), OpInfo(SpecSetObject), iterator);
            Node* entryField = addToGraph(GetInternalField, OpInfo(entryFieldIndex), OpInfo(SpecInt32Only), iterator);

            Node* tuple = addToGraph(MapIteratorNext, Edge(storageField), Edge(iteratedObjectField, SetObjectUse), Edge(entryField));

            Node* newStorage = addToGraph(ExtractFromTuple, OpInfo(0), tuple);
            newStorage->setResult(NodeResultJS);
            Node* newEntry = addToGraph(ExtractFromTuple, OpInfo(1), tuple);
            newEntry->setResult(NodeResultInt32);

            // Flush so the successor reads go through a phi merge rather than
            // short-circuiting to the producer, which would create cross-block edges
            // that violate the CPS validator.
            set(tmpStorage, newStorage, ImmediateNakedSet);
            flush(tmpStorage);
            set(tmpEntry, newEntry, ImmediateNakedSet);
            flush(tmpEntry);

            FrozenValue* sentinelConst = m_graph.freezeStrong(m_graph.m_vm.orderedHashTableSentinel());
            Node* doneNode = addToGraph(CompareEqPtr, OpInfo(sentinelConst), newStorage);

            emitExitOK();

            BranchData* branchData = m_graph.m_branchData.add();
            branchData->taken = BranchTarget(isDoneBlock);
            branchData->notTaken = BranchTarget(doLoadBlock);
            addToGraph(Branch, OpInfo(branchData), doneNode);
        }

        {
            m_currentBlock = doLoadBlock;
            clearCaches();
            keepUsesOfCurrentInstructionAlive(currentInstruction, m_currentIndex.checkpoint());

            emitExitOK();

            Node* keyStorage = get(tmpStorage);
            Node* keyEntry = get(tmpEntry);

            Node* value = nullptr;
            if (kind == IterationKind::Entries) {
                Node* key = addToGraph(MapIteratorKey, OpInfo(BucketOwnerType::Set), OpInfo(SpecBytecodeTop), Edge(keyStorage), Edge(keyEntry));
                addVarArgChild(key);
                addVarArgChild(key);
                unsigned vectorHint = 2;
                value = addToGraph(Node::VarArg, NewArray, OpInfo(ArrayWithContiguous), OpInfo(vectorHint));
            } else
                value = addIteratedValue(MapIteratorKey, OpInfo(BucketOwnerType::Set), OpInfo(prediction), Edge(keyStorage), Edge(keyEntry));
            Node* falseNode = jsConstant(jsBoolean(false));

            // Commit the advanced state after the loads, so a key OSR exit cannot leave
            // the iterator partially advanced.
            Node* iterator = get(bytecode.m_iterator);
            addToGraph(PutInternalField, OpInfo(storageFieldIndex), iterator, keyStorage);
            addToGraph(PutInternalField, OpInfo(entryFieldIndex), iterator, keyEntry);

            set(bytecode.m_value, value);
            set(bytecode.m_done, falseNode);

            m_currentIndex = osrExitIndex;
            m_exitOK = true;
            processSetLocalQueue();

            branchOnDone();
        }

        // Roll back the checkpoint.
        m_currentIndex = startIndex;

        {
            m_currentBlock = isDoneBlock;
            clearCaches();
            keepUsesOfCurrentInstructionAlive(currentInstruction, m_currentIndex.checkpoint());

            emitExitOK();

            Node* trueNode = jsConstant(jsBoolean(true));
            Node* bottomNode = jsConstant(m_graph.bottomValueMatchingSpeculation(prediction));

            Node* iterator = get(bytecode.m_iterator);
            addToGraph(PutInternalField, OpInfo(storageFieldIndex), iterator, weakJSConstant(m_graph.m_vm.orderedHashTableSentinel()));

            set(bytecode.m_value, bottomNode);
            set(bytecode.m_done, trueNode);

            // Do our set locals. We don't want to run this again so we have to move the exit origin forward.
            m_currentIndex = osrExitIndex;
            m_exitOK = true;
            processSetLocalQueue();

            branchOnDone();
        }

        m_currentIndex = startIndex;
        generatedCase = true;
    };

    if (seenModes & IterationMode::FastMapEntries)
        emitFastMapIteratorNext(IterationKind::Entries, m_vm->fastMapEntriesSentinel());

    if (seenModes & IterationMode::FastMapKeys)
        emitFastMapIteratorNext(IterationKind::Keys, m_vm->fastMapKeysSentinel());

    if (seenModes & IterationMode::FastMapValues)
        emitFastMapIteratorNext(IterationKind::Values, m_vm->fastMapValuesSentinel());

    if (seenModes & IterationMode::FastSetValues)
        emitFastSetIteratorNext(IterationKind::Values, m_vm->fastSetValuesSentinel());

    if (seenModes & IterationMode::FastSetEntries)
        emitFastSetIteratorNext(IterationKind::Entries, m_vm->fastSetEntriesSentinel());

    if (seenModes & IterationMode::FastString) {
        numberOfRemainingModes--;

        connectFailedBlock();

        FrozenValue* frozenSentinel = m_graph.freeze(m_vm->fastStringSentinel());
        if (!numberOfRemainingModes)
            addToGraph(CheckIsConstant, OpInfo(frozenSentinel), get(bytecode.m_iterator));
        else {
            Node* isFastSentinel = addToGraph(CompareEqPtr, OpInfo(frozenSentinel), get(bytecode.m_iterator));

            emitExitOK();

            failedBlock = allocateUntargetableBlock();
            BasicBlock* fastStringBlock = allocateUntargetableBlock();

            BranchData* branchData = m_graph.m_branchData.add();
            branchData->taken = BranchTarget(fastStringBlock);
            branchData->notTaken = BranchTarget(failedBlock);
            addToGraph(Branch, OpInfo(branchData), isFastSentinel);

            m_currentBlock = fastStringBlock;
            clearCaches();
            keepUsesOfCurrentInstructionAlive(currentInstruction, m_currentIndex.checkpoint());
        }

        {
            m_exitOK = true;
            keepUsesOfCurrentInstructionAlive(currentInstruction, m_currentIndex.checkpoint());

            Node* index = speculatedGet(bytecode.m_next, SpecInt32Only, Int32Use);
            Node* string = speculatedGet(bytecode.m_iterable, SpecString, StringUse);

            Node* tuple = addToGraph(StringIteratorNext, Edge(string), Edge(index));
            Node* value = addToGraph(ExtractFromTuple, OpInfo(0), tuple);
            value->setResult(NodeResultJS);
            Node* nextPosition = addToGraph(ExtractFromTuple, OpInfo(1), tuple);
            nextPosition->setResult(NodeResultInt32);

            Node* doneIndex = jsConstant(jsNumber(JSStringIterator::doneIndex));
            Node* done = addToGraph(CompareStrictEq, Edge(nextPosition, Int32Use), Edge(doneIndex, Int32Use));

            set(bytecode.m_value, value);
            set(bytecode.m_done, done);
            set(bytecode.m_next, nextPosition);

            // Do our set locals. We don't want to run this again so we have to move the exit origin forward.
            m_currentIndex = osrExitIndex;
            m_exitOK = true;
            processSetLocalQueue();

            branchOnDone();
        }

        m_currentIndex = startIndex;
        generatedCase = true;
    }

    if (seenModes & IterationMode::Generic) {
        connectFailedBlock();

        // Our profiling could have been incorrect when we got here. For instance, if we LoopHint OSR enter the first time we would
        // have seen a fast path, m_next holds a fast-iteration sentinel cell or index. When that happens we need to OSR exit since
        // it is not a callable.
        addToGraph(Check, Edge(get(bytecode.m_next), ObjectUse));
        addToGraph(Check, Edge(get(bytecode.m_iterator), ObjectUse));

        Terminality terminality = handleCall<OpIteratorNext>(currentInstruction, Call, CallMode::Regular, nextCheckpoint(), nullptr);
        ASSERT_UNUSED(terminality, terminality == NonTerminal);
        progressToNextCheckpoint();

        BasicBlock* notObjectBlock = allocateUntargetableBlock();
        BasicBlock* isObjectBlock = allocateUntargetableBlock();
        BasicBlock* doneBlock = allocateUntargetableBlock();
        BasicBlock* notDoneBlock = allocateUntargetableBlock();

        Operand nextResult = Operand::tmp(OpIteratorNext::nextResult);
        {
            Node* iteratorResult = get(nextResult);
            BranchData* branchData = m_graph.m_branchData.add();
            branchData->taken = BranchTarget(isObjectBlock);
            branchData->notTaken = BranchTarget(notObjectBlock);
            addToGraph(Branch, OpInfo(branchData), addToGraph(IsObject, iteratorResult));
        }

        {
            m_currentBlock = notObjectBlock;
            clearCaches();
            keepUsesOfCurrentInstructionAlive(currentInstruction, m_currentIndex.checkpoint());
            LazyJSValue errorString = LazyJSValue::newString(m_graph, "Iterator result interface is not an object."_s);
            OpInfo info = OpInfo(m_graph.m_lazyJSValues.add(errorString));
            Node* errorMessage = addToGraph(LazyJSConstant, info);
            addToGraph(ThrowStaticError, OpInfo(ErrorType::TypeError), errorMessage);
            flushForTerminal();
        }

        auto valuePredicition = getPredictionWithoutOSRExit(m_currentIndex.withCheckpoint(OpIteratorNext::getValue));

        {
            m_exitOK = true;
            m_currentBlock = isObjectBlock;
            clearCaches();
            keepUsesOfCurrentInstructionAlive(currentInstruction, m_currentIndex.checkpoint());
            SpeculatedType prediction = getPrediction();

            Node* base = get(nextResult);
            auto* doneImpl = m_vm->propertyNames->done.impl();
            unsigned identifierNumber = m_graph.identifiers().ensure(doneImpl);

            GetByStatus getByStatus = GetByStatus::computeFor(
                m_inlineStackTop->m_profiledBlock,
                m_inlineStackTop->m_baselineMap, m_icContextStack,
                currentCodeOrigin());

            handleGetById(bytecode.m_done, prediction, base, CacheableIdentifier::createFromImmortalIdentifier(doneImpl), identifierNumber, getByStatus, AccessType::GetById, nextCheckpoint());
            // Set a value for m_value so we don't exit on it differing from what we expected.
            set(bytecode.m_value, jsConstant(m_graph.bottomValueMatchingSpeculation(valuePredicition)));
            progressToNextCheckpoint();

            BranchData* branchData = m_graph.m_branchData.add();
            branchData->taken = BranchTarget(doneBlock);
            branchData->notTaken = BranchTarget(notDoneBlock);
            addToGraph(Branch, OpInfo(branchData), get(bytecode.m_done));
        }

        {
            m_currentBlock = notDoneBlock;
            clearCaches();
            keepUsesOfCurrentInstructionAlive(currentInstruction, m_currentIndex.checkpoint());

            Node* base = get(nextResult);
            auto* valueImpl = m_vm->propertyNames->value.impl();
            unsigned identifierNumber = m_graph.identifiers().ensure(valueImpl);

            GetByStatus getByStatus = GetByStatus::computeFor(
                m_inlineStackTop->m_profiledBlock,
                m_inlineStackTop->m_baselineMap, m_icContextStack,
                currentCodeOrigin());

            handleGetById(bytecode.m_value, valuePredicition, base, CacheableIdentifier::createFromImmortalIdentifier(valueImpl), identifierNumber, getByStatus, AccessType::GetById, osrExitIndex);

            // We're done, exit forwards.
            m_currentIndex = osrExitIndex;
            m_exitOK = true;
            processSetLocalQueue();

            branchOnDone();
        }

        {
            m_currentBlock = doneBlock;
            clearCaches();
            branchOnDone();
        }

        m_currentIndex = startIndex;
        generatedCase = true;
    }

    ASSERT(!failedBlock);
    if (!generatedCase) {
        Node* result = jsConstant(JSValue());
        addToGraph(ForceOSRExit);
        addToGraph(Phantom, get(bytecode.m_next));
        addToGraph(Phantom, get(bytecode.m_iterator));
        addToGraph(Phantom, get(bytecode.m_iterable));
        set(bytecode.m_value, result);
        set(bytecode.m_done, result);

        // Do our set locals. We don't want to run our get by id again so we move to the next bytecode.
        m_currentIndex = BytecodeIndex(m_currentIndex.offset() + currentInstruction->size());
        m_exitOK = true;
        processSetLocalQueue();

        branchOnDone();
        m_currentIndex = startIndex;
    }

    if (fusedBranch)
        return;

    m_currentBlock = continuation;
    clearCaches();
}

void ByteCodeParser::handleAsyncIteratorOpen(const JSInstruction* currentInstruction, BytecodeIndex osrExitIndex)
{
    CodeBlock* codeBlock = m_inlineStackTop->m_codeBlock;
    auto bytecode = currentInstruction->as<OpAsyncIteratorOpen>();
    auto& metadata = bytecode.metadata(m_inlineStackTop->m_codeBlock);
    uint32_t seenModes = metadata.m_iterationMetadata.seenModes & (static_cast<uint32_t>(IterationMode::FastAsyncGenerator) | static_cast<uint32_t>(IterationMode::AsyncFromSync) | static_cast<uint32_t>(IterationMode::Generic));

    JSGlobalObject* globalObject = codeBlock->globalObjectFor(currentCodeOrigin());

    if (!globalObject->promiseSpeciesWatchpointSet().isStillValid()) {
        seenModes &= ~static_cast<uint32_t>(IterationMode::FastAsyncGenerator);
        seenModes &= ~static_cast<uint32_t>(IterationMode::AsyncFromSync);
    }

    unsigned numberOfRemainingModes = std::popcount(seenModes);
    ASSERT(numberOfRemainingModes <= numberOfIterationModes);
    bool generatedCase = false;

    BasicBlock* failedBlock = nullptr;
    auto connectFailedBlock = [&] {
        if (failedBlock) {
            ASSERT(generatedCase);
            m_currentBlock = failedBlock;
            clearCaches();
            keepUsesOfCurrentInstructionAlive(currentInstruction, m_currentIndex.checkpoint());
            failedBlock = nullptr;
        }
    };

    // getPrediction() ForceOSRExits on an empty profile, so only use it for generic-only sites: a fast
    // site skips the symbolCall/getNext, leaving their value profiles empty. Predict conservatively there.
    bool genericOnly = seenModes == static_cast<uint32_t>(IterationMode::Generic);
    auto predict = [&] () -> SpeculatedType {
        if (genericOnly)
            return getPrediction();
        SpeculatedType prediction = getPredictionWithoutOSRExit();
        if (prediction == SpecNone)
            prediction = SpecBytecodeTop;
        return prediction;
    };

    JSCell* primordialNext = globalObject->linkTimeConstant(LinkTimeConstant::asyncGeneratorPrototypeNext);

    BasicBlock* continuation = allocateUntargetableBlock();
    BytecodeIndex startIndex = m_currentIndex;

    // getNext checkpoint: inline-cached get_by_id of iterator.next, then (reclassify) overwrite with the
    // driver sentinel if it is still the primordial %AsyncGeneratorPrototype%.next. Shared by the fast
    // and generic paths (m_iterator must already be set on entry).
    auto emitGetNext = [&](bool reclassify) {
        auto* nextImpl = m_vm->propertyNames->next.impl();
        unsigned identifierNumber = m_graph.identifiers().ensure(nextImpl);
        GetByStatus getByStatus = GetByStatus::computeFor(
            m_inlineStackTop->m_profiledBlock, m_inlineStackTop->m_baselineMap, m_icContextStack, currentCodeOrigin());

        if (!reclassify) {
            // Slow generic case.
            handleGetById(bytecode.m_next, predict(), get(bytecode.m_iterator),
                CacheableIdentifier::createFromImmortalIdentifier(nextImpl), identifierNumber, getByStatus, AccessType::GetById, osrExitIndex);
            m_currentIndex = osrExitIndex;
            m_exitOK = true;
            processSetLocalQueue();
            addToGraph(Jump, OpInfo(continuation));
            return;
        }

        // getNext checkpoint work. This fetch's exit origin is getNext: an OSR exit at (or, per the invariant
        // below, effectively before m_next is committed) resumes in handleAsyncIteratorOpenCheckpoint, which
        // re-reads R[m_iterator].next into m_next. That reconstructs the real .next (not the sentinel), a
        // harmless deopt to op_async_iterator_next's generic call path. m_iterator is live (set at symbolCall,
        // flushed by progressToNextCheckpoint), so the checkpoint has what it needs.
        BytecodeIndex getNextIndex = m_currentIndex;
        auto* data = m_graph.m_getByIdData.add(GetByIdData { CacheableIdentifier::createFromImmortalIdentifier(nextImpl), getByStatus.preferredCacheType() });
        NodeType getByIdOp = getByStatus.makesCalls() ? GetByIdFlush : GetById;
        Node* fetched = addToGraph(getByIdOp, OpInfo(data), OpInfo(predict()), get(bytecode.m_iterator));
        emitExitOK();

        // Stash the transient fetched .next in a flushed private tmp so successors read it via a phi merge,
        // not a cross-block edge that would violate the CPS validator.
        auto scratch = allocatePrivateTmps(1);
        Operand fetchedTmp = scratch.operandAt(0);
        set(fetchedTmp, fetched, ImmediateNakedSet);
        flush(fetchedTmp);

        Node* isprimordialNext = addToGraph(CompareEqPtr, OpInfo(m_graph.freeze(primordialNext)), get(fetchedTmp));
        // Re-mark exit-OK again before the terminal: the tmp stores above turned exit state invalid (the
        // scratch tmp is not part of the bytecode-visible state), but exiting here is still safe -- the
        // getNext checkpoint reconstructs .next from R[m_iterator], independent of the scratch. This keeps
        // the Branch (and the successor blocks' entries) exit-valid so InvalidationPointInjectionPhase can
        // stamp a successor-entry InvalidationPoint on a valid exit origin.
        emitExitOK();
        BasicBlock* sentinelBlock = allocateUntargetableBlock();
        BasicBlock* keepBlock = allocateUntargetableBlock();
        BranchData* branchData = m_graph.m_branchData.add();
        branchData->taken = BranchTarget(sentinelBlock);
        branchData->notTaken = BranchTarget(keepBlock);
        addToGraph(Branch, OpInfo(branchData), isprimordialNext);
        flushForTerminal();

        {
            // A genuine AsyncGenerator, @@asyncIterator is primordial and `next` is primordial.
            // Propagate a sentinel to go to a fast path in op_async_iterator_next.
            m_currentBlock = sentinelBlock;
            clearCaches();
            keepUsesOfCurrentInstructionAlive(currentInstruction, getNextIndex.checkpoint());
            emitExitOK();
            set(bytecode.m_next, jsConstant(m_vm->fastAsyncGeneratorSentinel()));
            m_currentIndex = osrExitIndex;
            m_exitOK = true;
            processSetLocalQueue();
            addToGraph(Jump, OpInfo(continuation));
        }

        {
            // Generic case, next is not the expected one.
            m_currentIndex = getNextIndex;
            m_currentBlock = keepBlock;
            clearCaches();
            keepUsesOfCurrentInstructionAlive(currentInstruction, getNextIndex.checkpoint());
            emitExitOK();
            set(bytecode.m_next, get(fetchedTmp));
            m_currentIndex = osrExitIndex;
            m_exitOK = true;
            processSetLocalQueue();
            addToGraph(Jump, OpInfo(continuation));
        }
    };

    // A genuine async generator is its own iterator, so when the fetched @@asyncIterator is the
    // primordial method, skip the symbolCall and set iterator = iterable.
    if (seenModes & IterationMode::FastAsyncGenerator) {
        m_graph.watchpoints().addLazily(globalObject->promiseSpeciesWatchpointSet());
        FrozenValue* primordialIter = m_graph.freeze(globalObject->linkTimeConstant(LinkTimeConstant::asyncIteratorPrototypeSymbolAsyncIterator));
        numberOfRemainingModes--;

        connectFailedBlock();

        Node* symbolAsyncIterator = get(bytecode.m_symbolIterator);

        if (!numberOfRemainingModes) {
            addToGraph(CheckJSCast, OpInfo(JSAsyncGenerator::info()), get(bytecode.m_iterable));
            addToGraph(CheckIsConstant, OpInfo(primordialIter), symbolAsyncIterator);
        } else {
            Node* isAsyncGenerator = addToGraph(IsCellWithType, OpInfo(JSTypeRange { JSAsyncGeneratorType, JSAsyncGeneratorType }), get(bytecode.m_iterable));
            Node* isprimordialIter = addToGraph(CompareEqPtr, OpInfo(primordialIter), symbolAsyncIterator);
            Node* eligible = addToGraph(ArithBitAnd, isAsyncGenerator, isprimordialIter);
            emitExitOK();

            BasicBlock* fastBlock = allocateUntargetableBlock();
            failedBlock = allocateUntargetableBlock();
            BranchData* branchData = m_graph.m_branchData.add();
            branchData->taken = BranchTarget(fastBlock);
            branchData->notTaken = BranchTarget(failedBlock);
            addToGraph(Branch, OpInfo(branchData), eligible);
            flushForTerminal();

            m_currentBlock = fastBlock;
            clearCaches();
            keepUsesOfCurrentInstructionAlive(currentInstruction, m_currentIndex.checkpoint());
            emitExitOK();
        }

        // iterator = iterable (symbolCall's def, produced without a call). Set at the symbolCall checkpoint.
        set(bytecode.m_iterator, get(bytecode.m_iterable));
        // Advance symbolCall (0) -> getNext (1). m_iterator is now defined and flushed, so an OSR exit at
        // getNext lands in handleAsyncIteratorOpenCheckpoint, which reads R[m_iterator].next into m_next.
        progressToNextCheckpoint();
        emitGetNext(/* reclassify */ true);
        generatedCase = true;
        m_currentIndex = startIndex;
    }

    // AsyncFromSync path. When @@asyncIterator is absent, GetIterator(iterable, SYNC) wraps the sync iterable in
    // %AsyncFromSyncIteratorPrototype% (built by OpenAsyncFromSyncIterator). The wrapper's next is invariantly
    // %AsyncFromSyncIteratorPrototype%.next, so drive it through the same fast-consumer sentinel.
    if (seenModes & IterationMode::AsyncFromSync) {
        m_graph.watchpoints().addLazily(globalObject->promiseSpeciesWatchpointSet());
        numberOfRemainingModes--;

        connectFailedBlock();

        emitExitOK();
        if (!numberOfRemainingModes) {
            // Only async-from-sync was seen: speculate @@asyncIterator is absent (undefined/null). A present one
            // is a mis-speculation that deopts to the baseline (which builds the wrapper on the generic open).
            addToGraph(Check, Edge(get(bytecode.m_symbolIterator), OtherUse));
        } else {
            // A later mode (Generic) handles @@asyncIterator being present, so branch there when it is present.
            BasicBlock* asyncFromSyncBlock = allocateUntargetableBlock();
            failedBlock = allocateUntargetableBlock();
            BranchData* branchData = m_graph.m_branchData.add();
            branchData->taken = BranchTarget(asyncFromSyncBlock);
            branchData->notTaken = BranchTarget(failedBlock);
            addToGraph(Branch, OpInfo(branchData), addToGraph(IsUndefinedOrNull, get(bytecode.m_symbolIterator)));
            flushForTerminal();

            m_currentBlock = asyncFromSyncBlock;
            clearCaches();
            keepUsesOfCurrentInstructionAlive(currentInstruction, m_currentIndex.checkpoint());
            emitExitOK();
        }

        Node* wrapper = addToGraph(OpenAsyncFromSyncIterator, get(bytecode.m_iterable));
        // iterator = wrapper (symbolCall's def, produced without a call). Set at the symbolCall checkpoint.
        set(bytecode.m_iterator, wrapper);
        // Advance symbolCall (0) -> getNext (1). The wrapper's next is invariantly primordial, so go straight
        // to the fused sentinel (species watchpoint subscribed above); a later tamper deopts us.
        progressToNextCheckpoint();
        set(bytecode.m_next, jsConstant(m_vm->fastAsyncGeneratorSentinel()));
        m_currentIndex = osrExitIndex;
        m_exitOK = true;
        processSetLocalQueue();
        addToGraph(Jump, OpInfo(continuation));
        generatedCase = true;
        m_currentIndex = startIndex;
    }

    // Generic path. iterator = symbolIterator.@call(iterable), then getNext.
    // Reached when the site went generic, or as a fast path's fallthrough (@@asyncIterator was not the
    // primordial method / not absent at runtime).
    if (seenModes & IterationMode::Generic) {
        ASSERT(numberOfRemainingModes);
        connectFailedBlock();

        emitExitOK();
        addToGraph(Check, Edge(get(bytecode.m_symbolIterator), CellUse));
        {
            Node* callTarget = get(calleeFor(bytecode, m_currentIndex.checkpoint()));
            int registerOffset = -static_cast<int>(stackOffsetInRegistersForCall(bytecode, m_currentIndex.checkpoint()));
            CallLinkStatus callLinkStatus = CallLinkStatus::computeFor(
                m_inlineStackTop->m_profiledBlock, currentCodeOrigin(), m_inlineStackTop->m_baselineMap, m_icContextStack);
            Terminality terminality = handleCall(
                destinationFor(bytecode, m_currentIndex.checkpoint(), JITType::DFGJIT), Call, InlineCallFrame::Call, nextCheckpoint(),
                callTarget, argumentCountIncludingThisFor(bytecode, m_currentIndex.checkpoint()), registerOffset, callLinkStatus, predict(), nullptr);
            ASSERT_UNUSED(terminality, terminality == NonTerminal);
        }
        // Advance symbolCall (0) -> getNext (1). The call above defined m_iterator (destinationFor(symbolCall));
        // an OSR exit at getNext lands in handleAsyncIteratorOpenCheckpoint, which reads R[m_iterator].next.
        progressToNextCheckpoint();

        BasicBlock* notObjectBlock = allocateUntargetableBlock();
        BasicBlock* isObjectBlock = allocateUntargetableBlock();
        {
            BranchData* branchData = m_graph.m_branchData.add();
            branchData->taken = BranchTarget(isObjectBlock);
            branchData->notTaken = BranchTarget(notObjectBlock);
            addToGraph(Branch, OpInfo(branchData), addToGraph(IsObject, get(bytecode.m_iterator)));
        }

        {
            m_currentBlock = notObjectBlock;
            clearCaches();
            keepUsesOfCurrentInstructionAlive(currentInstruction, m_currentIndex.checkpoint());
            emitExitOK();
            LazyJSValue errorString = LazyJSValue::newString(m_graph, "Iterator result interface is not an object."_s);
            OpInfo info = OpInfo(m_graph.m_lazyJSValues.add(errorString));
            Node* errorMessage = addToGraph(LazyJSConstant, info);
            addToGraph(ThrowStaticError, OpInfo(ErrorType::TypeError), errorMessage);
            flushForTerminal();
        }

        {
            m_currentBlock = isObjectBlock;
            clearCaches();
            keepUsesOfCurrentInstructionAlive(currentInstruction, m_currentIndex.checkpoint());
            emitExitOK();
            emitGetNext(/* reclassify */ false);
        }

        generatedCase = true;
        m_currentIndex = startIndex;
    }

    ASSERT(!failedBlock);
    if (!generatedCase) {
        // Bail to the baseline, like handleIteratorOpen's !generatedCase path.
        emitExitOK();
        addToGraph(ForceOSRExit);
        addToGraph(Phantom, get(bytecode.m_symbolIterator));
        addToGraph(Phantom, get(bytecode.m_iterable));
        set(bytecode.m_iterator, jsConstant(JSValue()));
        set(bytecode.m_next, jsConstant(JSValue()));
        m_currentIndex = osrExitIndex;
        m_exitOK = true;
        processSetLocalQueue();
        addToGraph(Jump, OpInfo(continuation));
        m_currentIndex = startIndex;
    }

    m_currentBlock = continuation;
    clearCaches();
}

void ByteCodeParser::handleAsyncIteratorNext(const JSInstruction* currentInstruction, BytecodeIndex osrExitIndex)
{
    CodeBlock* codeBlock = m_inlineStackTop->m_codeBlock;
    JSGlobalObject* globalObject = codeBlock->globalObjectFor(currentCodeOrigin());

    auto bytecode = currentInstruction->as<OpAsyncIteratorNext>();
    auto& metadata = bytecode.metadata(codeBlock);
    // Gate on the observed modes (fast-enqueue vs generic real-call) like handleIteratorNext, so a
    // monomorphic site emits only the branch it needs, guarded by a speculation that OSR-exits on mismatch.
    uint32_t seenModes = metadata.m_iterationMetadata.seenModes & (static_cast<uint32_t>(IterationMode::FastAsyncGenerator) | static_cast<uint32_t>(IterationMode::Generic));

    if (!globalObject->promiseSpeciesWatchpointSet().isStillValid())
        seenModes &= ~static_cast<uint32_t>(IterationMode::FastAsyncGenerator);

    unsigned numberOfRemainingModes = std::popcount(seenModes);
    ASSERT(numberOfRemainingModes <= numberOfIterationModes);
    bool generatedCase = false;

    BytecodeIndex startIndex = m_currentIndex;
    BasicBlock* continuation = allocateUntargetableBlock();

    BasicBlock* failedBlock = nullptr;
    auto connectFailedBlock = [&] {
        if (failedBlock) {
            ASSERT(generatedCase);
            m_currentBlock = failedBlock;
            clearCaches();
            keepUsesOfCurrentInstructionAlive(currentInstruction, m_currentIndex.checkpoint());
            failedBlock = nullptr;
        }
    };

    // Fast path. `next` is the fast async generator driver sentinel, so enqueue onto the producer's
    // queue instead of calling. Guard with a sentinel identity check that OSR-exits on a mismatch.
    if (seenModes & static_cast<uint32_t>(IterationMode::FastAsyncGenerator)) {
        m_graph.watchpoints().addLazily(globalObject->promiseSpeciesWatchpointSet());
        numberOfRemainingModes--;
        connectFailedBlock();

        FrozenValue* frozenSentinel = m_graph.freeze(m_vm->fastAsyncGeneratorSentinel());
        if (!numberOfRemainingModes) {
            emitExitOK();
            addToGraph(CheckIsConstant, OpInfo(frozenSentinel), get(bytecode.m_next));
        } else {
            Node* isFastSentinel = addToGraph(CompareEqPtr, OpInfo(frozenSentinel), get(bytecode.m_next));
            emitExitOK();

            failedBlock = allocateUntargetableBlock();
            BasicBlock* fastBlock = allocateUntargetableBlock();

            BranchData* branchData = m_graph.m_branchData.add();
            branchData->taken = BranchTarget(fastBlock);
            branchData->notTaken = BranchTarget(failedBlock);
            addToGraph(Branch, OpInfo(branchData), isFastSentinel);

            m_currentBlock = fastBlock;
            clearCaches();
            keepUsesOfCurrentInstructionAlive(currentInstruction, m_currentIndex.checkpoint());
        }

        Node* iterator = get(bytecode.m_iterator);
        Node* driver = get(bytecode.m_driver);
        Node* resumeValue = bytecode.m_hasValue ? get(resumeValueOperandFor(bytecode)) : jsConstant(JSValue());
        addToGraph(EnqueueAsyncGeneratorDriver, iterator, driver, resumeValue);
        set(bytecode.m_dst, jsConstant(m_vm->fastAsyncGeneratorSentinel()));

        m_currentIndex = osrExitIndex;
        m_exitOK = true;
        processSetLocalQueue();

        addToGraph(Jump, OpInfo(continuation));

        m_currentIndex = startIndex;
        generatedCase = true;
    }

    // Generic path. A real next.call(iterator). An ObjectUse check excludes the sentinel (a JSSentinel
    // cell, not an object) in case we OSR-enter a fast site, OSR-exiting rather than calling a non-function.
    if (seenModes & static_cast<uint32_t>(IterationMode::Generic)) {
        numberOfRemainingModes--;
        connectFailedBlock();

        emitExitOK();
        addToGraph(Check, Edge(get(bytecode.m_next), ObjectUse));

        Terminality terminality = handleCall<OpAsyncIteratorNext>(currentInstruction, Call, CallMode::Regular, osrExitIndex, nullptr);
        ASSERT_UNUSED(terminality, terminality == NonTerminal);

        // handleCall sets the destination (m_dst). Continue forwards to the next bytecode.
        m_currentIndex = osrExitIndex;
        m_exitOK = true;
        processSetLocalQueue();

        addToGraph(Jump, OpInfo(continuation));

        m_currentIndex = startIndex;
        generatedCase = true;
    }

    if (!generatedCase) {
        // No mode observed (cold site): bail to the baseline, exactly like handleIteratorNext.
        // Phantom every USES operand (next, iterator, driver, value) so all are recoverable on exit.
        addToGraph(ForceOSRExit);
        addToGraph(Phantom, get(bytecode.m_next));
        addToGraph(Phantom, get(bytecode.m_iterator));
        addToGraph(Phantom, get(bytecode.m_driver));
        if (bytecode.m_hasValue)
            addToGraph(Phantom, get(resumeValueOperandFor(bytecode)));
        set(bytecode.m_dst, jsConstant(jsUndefined()));

        m_currentIndex = osrExitIndex;
        m_exitOK = true;
        processSetLocalQueue();

        addToGraph(Jump, OpInfo(continuation));

        m_currentIndex = startIndex;
    }

    m_currentBlock = continuation;
    clearCaches();
}

template<typename ChecksFunctor, typename SetResultFunctor>
auto ByteCodeParser::handleArraySort(Node* callee, Operand resultOperand, CallVariant variant, int registerOffset, int argumentCountIncludingThis, BytecodeIndex osrExitIndex, SpeculatedType prediction, NOESCAPE const ChecksFunctor& insertChecks, NOESCAPE const SetResultFunctor& setResult) -> CallOptimizationResult
{
    // Inline Array.prototype.sort(comparator) when:
    //   - receiver is an original-structure JSArray with Undecided / Int32 / Contiguous indexing, and
    //   - comparator is callable (CellUse speculation; non-callable cells throw TypeError from the Call just like the spec requires).
    //
    // Strategy:
    //   * ArrayWithUndecided -> length is 0, return the receiver.
    //   * Int32 / Contiguous -> dispatch on runtime length:
    //       length > 16  -> fallback DirectCall to arrayProtoFuncSort. Avoids re-deopt loops
    //         or hot sort sites with large arrays.
    //       length <= 16 -> three-phase pipeline over a 16-slot JSCellButterfly scratch:
    //         1. ArraySortCompact(array, length) -- acquires VM-cached scratch
    //            JSCellButterfly and copies array content into that. On a hole it returns
    //            vm.m_sortScratchSentinel. When we hit a sentinel, we go to the normal
    //            slow path.
    //         2. Inlined insertion sort over the scratch via GetCellButterflySlot /
    //            PutCellButterflySlot, calling the comparator for each pair. Because we perform
    //            onto the scratch, original array is not touched, making entire sort restartable.
    //         3. ArraySortCommit(array, scratch, length) -- verifies the receiver's length
    //            hasn't been changed during sorting, copies back to array, clears the scratch,
    //            and stores it into the VM cache for the next sort. ArraySortCommit is the point
    //            of committing the actual result to the input array.

    UNUSED_PARAM(resultOperand);

    if (argumentCountIncludingThis < 2)
        return CallOptimizationResult::DidNothing;

    if (m_inlineStackTop->m_exitProfile.hasExitSite(m_currentIndex, BadIndexingType)
        || m_inlineStackTop->m_exitProfile.hasExitSite(m_currentIndex, BadConstantCache)
        || m_inlineStackTop->m_exitProfile.hasExitSite(m_currentIndex, BadCache)
        || m_inlineStackTop->m_exitProfile.hasExitSite(m_currentIndex, BadType)
        || m_inlineStackTop->m_exitProfile.hasExitSite(m_currentIndex, OutOfBounds))
        return CallOptimizationResult::DidNothing;

    ArrayMode arrayMode = getArrayMode(Array::Read);
    if (!arrayMode.isJSArray())
        return CallOptimizationResult::DidNothing;
    if (!arrayMode.isJSArrayWithOriginalStructure())
        return CallOptimizationResult::DidNothing;
    if (arrayMode.doesConversion())
        return CallOptimizationResult::DidNothing;

    IndexingType indexingType;
    switch (arrayMode.type()) {
    case Array::Undecided:
        indexingType = ArrayWithUndecided;
        break;
    case Array::Int32:
        indexingType = ArrayWithInt32;
        break;
    case Array::Contiguous:
        indexingType = ArrayWithContiguous;
        break;
    default:
        return CallOptimizationResult::DidNothing;
    }

    Node* comparatorNode = get(virtualRegisterForArgumentIncludingThis(1, registerOffset));

    // Detect the comparator's static shape so we can route its Call through handleCall with
    // a synthesized CallLinkStatus -- this lets the parser's inliner body-inline the
    // comparator. Two shapes we recognize:
    //   - JSFunction constant (named/hoisted function) -> CallVariant(function).
    //   - NewFunction / NewArrowFunction allocation in the same graph -> CallVariant(executable).
    // Neither -> fall back to a plain Call at the comparator call site.
    //
    // This is workaround since we do not have enough feedback about comparator here due to
    // lack of CallLinkInfo inside native Array#sort function. However in practice, it is almost
    // always a function literal or constant.
    JSFunction* comparatorFunction = nullptr;
    FunctionExecutable* comparatorExecutable = nullptr;
    if (!m_graph.m_plan.isUnlinked()) {
        if (comparatorNode->hasConstant())
            comparatorFunction = comparatorNode->dynamicCastConstant<JSFunction*>();
        else if (comparatorNode->isFunctionAllocation())
            comparatorExecutable = comparatorNode->castOperand<FunctionExecutable*>();
    }
    bool tryInlineComparator = comparatorFunction || comparatorExecutable;

    JSGlobalObject* globalObject = m_graph.globalObjectFor(currentNodeOrigin().semantic);
    if (globalObject->arraySpeciesWatchpointSet().state() != IsWatched
        || !globalObject->havingABadTimeWatchpointSet().isStillValid()
        || globalObject->arrayPrototypeChainIsSaneWatchpointSet().state() != IsWatched)
        return CallOptimizationResult::DidNothing;

    m_graph.watchpoints().addLazily(globalObject->arraySpeciesWatchpointSet());
    m_graph.watchpoints().addLazily(globalObject->havingABadTimeWatchpointSet());
    m_graph.watchpoints().addLazily(globalObject->arrayPrototypeChainIsSaneWatchpointSet());

    if (indexingType == ArrayWithUndecided) {
        insertChecks();
        Node* array = get(virtualRegisterForArgumentIncludingThis(0, registerOffset));
        addToGraph(CheckStructure, OpInfo(m_graph.addStructureSet(globalObject->originalArrayStructureForIndexingType(indexingType))), array);
        addToGraph(Check, Edge(comparatorNode, FunctionUse));
        setResult(array);
        return CallOptimizationResult::Inlined;
    }

    insertChecks(/* willDoInliningInsideIntrinsic */ true);
    Node* array = get(virtualRegisterForArgumentIncludingThis(0, registerOffset));
    addToGraph(CheckStructure, OpInfo(m_graph.addStructureSet(globalObject->originalArrayStructureForIndexingType(indexingType))), array);
    addToGraph(Check, Edge(comparatorNode, FunctionUse));

    // --- Runtime length dispatch -------------------------------------------------
    // We deliberately do NOT emit GetArrayLength in the entry block -- instead each
    // successor block re-emits it. This keeps FixupPhase's Int32 speculation Checks
    // local to the block where the GetArrayLength lives, avoiding a CPS validation
    // failure from cross-block ordering of the inserted Check vs. its producer.

    // Cross-block tmps. tmpLength caches the original length so Commit can detect
    // mutation. The slots must not alias the inlined comparator's tmps -- if the
    // comparator itself contains a sort that satisfies ArraySortIntrinsic, its
    // private range would otherwise overlap ours and corrupt the JSArray cell.
    constexpr unsigned numArraySortTmps = 9;
    auto sortTmps = allocatePrivateTmps(numArraySortTmps);
    Operand tmpI = sortTmps.operandAt(0);
    Operand tmpJ = sortTmps.operandAt(1);
    Operand tmpPivot = sortTmps.operandAt(2);
    Operand tmpArray = sortTmps.operandAt(3);
    Operand tmpCallee = sortTmps.operandAt(4);
    Operand tmpComparator = sortTmps.operandAt(5);
    Operand tmpCmpResult = sortTmps.operandAt(6);
    Operand tmpScratch = sortTmps.operandAt(7);
    Operand tmpLength = sortTmps.operandAt(8);

    // Stash cross-block values into tmps before the Branch so successor blocks see
    // them via phi merges. Explicitly flush each tmp after the set: Flush changes
    // variablesAtTail from SetLocal to Flush, which prevents getLocalOrTmp's
    // same-block short-circuit from returning the raw producer node. Without this,
    // CPS rethreading / block merging produces cross-block edges that violate the
    // CPS validator's invariant (Check nodes end up scheduled before their producers).
    set(tmpArray, array, ImmediateNakedSet);
    flush(tmpArray);
    set(tmpCallee, callee, ImmediateNakedSet);
    flush(tmpCallee);
    set(tmpComparator, comparatorNode, ImmediateNakedSet);
    flush(tmpComparator);
    emitExitOK();

    BasicBlock* dispatcherBlock = allocateUntargetableBlock();
    BasicBlock* fastBlock = allocateUntargetableBlock();
    BasicBlock* slowBlock = allocateUntargetableBlock();
    BasicBlock* continuation = allocateUntargetableBlock();

    // Close the entry block with a Jump to the dispatcher. Putting the length
    // compare in its own block avoids entangling the entry block's value-flow with
    // FixupPhase's Check insertion for the Int32Use edge on length.
    addToGraph(Jump, OpInfo(dispatcherBlock));
    flushForTerminal();

    {
        m_currentBlock = dispatcherBlock;
        clearCaches();
        emitExitOK();
        keepUsesOfCurrentInstructionAlive(m_currentInstruction, m_currentIndex.checkpoint());

        Node* capPlusOne = jsConstant(jsNumber(sortScratchSlotCount + 1));
        // Re-emit GetArrayLength locally in this block.
        Node* dispatcherButterfly = addToGraph(GetButterfly, get(tmpArray));
        Node* dispatcherLength = addToGraph(GetArrayLength, OpInfo(arrayMode.asWord()), Edge(get(tmpArray)), Edge(dispatcherButterfly, KnownStorageUse));
        emitExitOK();
        Node* isSmall = addToGraph(CompareBelow, Edge(dispatcherLength, Int32Use), Edge(capPlusOne, Int32Use));

        {
            BranchData* branchData = m_graph.m_branchData.add();
            branchData->taken = BranchTarget(fastBlock);
            branchData->notTaken = BranchTarget(slowBlock);
            addToGraph(Branch, OpInfo(branchData), isSmall);
            flushForTerminal();
        }
    }

    // --- Slow path: fallback DirectCall to the generic sort ---------------------
    {
        m_currentBlock = slowBlock;
        clearCaches();
        emitExitOK();
        keepUsesOfCurrentInstructionAlive(m_currentInstruction, m_currentIndex.checkpoint());

        auto* sortExecutable = variant.executable();
        Node* slowResult = addCallWithoutSettingResult(Call, OpInfo(), get(tmpCallee), argumentCountIncludingThis, registerOffset, OpInfo(prediction));
        if (sortExecutable)
            slowResult->convertToDirectCall(m_graph.freeze(sortExecutable));
        emitExitOK();
        addToGraph(Jump, OpInfo(continuation));
    }

    // --- Fast path: copy array into a 16-slot scratch via an atomic inline-JIT Compact,
    // insertion-sort the scratch, then Commit the result back via another atomic
    // inline-JIT copy. Compact and Commit do their loops inline in machine code with no
    // InvalidationPoints and no per-element speculation -- so no mid-copy OSR exit can
    // leave the receiver partially mutated.
    //
    // `length` is fetched ONCE (before the outer loop) and stashed in tmpLength. The
    // outer loop reads it each iteration without re-walking the butterfly, and Commit
    // checks it against the current butterfly length to detect comparator-induced
    // mutation (OSR exit on mismatch via BadIndexingType).
    //
    // The blocks emitted below encode this C-equivalent program. Each labeled comment
    // identifies the block where the following statement is emitted, and the branches
    // match the actual BranchData wired up below.
    //
    //   int length = array.length;                                // fastBlock (GetArrayLength)
    //   JSValue* scratch = ArraySortCompact(array, length);       // fastBlock
    //   if (scratch == vm.m_sortScratchSentinel) goto slowBlock;  // fastBlock -> slowBlock / sortSetup
    //   int i = 1;                                                // sortSetup
    //   for (;;) {                                                // outerHeader:
    //       if (i >= length) goto commit;                         //   CompareGreaterEq -> commitBlock / outerBody
    //       JSValue pivot = scratch[i];                           // outerBody
    //       int j = i - 1;                                        // outerBody
    //       for (;;) {                                            // innerHeader:
    //           if (j < 0) goto placePivot;                       //   CompareLess(j, 0) -> innerExit / innerCmpBlock
    //           JSValue current = scratch[j];                     // innerCmpBlock
    //           JSValue cmp = comparator(pivot, current);         //   inlined or Call
    //           if (cmp === false) goto shift;                    //   CompareStrictEq(cmp, false) -> innerShift / numericBlock
    //           if (ToNumber(cmp) < 0) goto shift;                //   numericBlock: ToNumber -> CompareLess -> innerShift / innerExit
    //           else goto placePivot;
    //           scratch[j + 1] = current;                         // innerShift
    //           j = j - 1;                                        // innerShift
    //           continue;                                         //   Jump -> innerHeader
    //       }
    //   placePivot:
    //       scratch[j + 1] = pivot;                               // innerExit
    //       i = i + 1;                                            // innerExit
    //       continue;                                             //   Jump -> outerHeader
    //   }
    // commit:
    //   ArraySortCommit(array, scratch, length);                  // commitBlock; OSR-exits
    //                                                             //   if array.length != length
    //   return array;                                             // commitBlock -> continuation
    //

    BasicBlock* sortSetup = allocateUntargetableBlock();
    BasicBlock* outerHeader = allocateUntargetableBlock();
    BasicBlock* outerBody = allocateUntargetableBlock();
    BasicBlock* innerHeader = allocateUntargetableBlock();
    BasicBlock* innerCmpBlock = allocateUntargetableBlock();
    BasicBlock* innerShift = allocateUntargetableBlock();
    BasicBlock* innerExit = allocateUntargetableBlock();
    BasicBlock* commitBlock = allocateUntargetableBlock();

    {
        m_currentBlock = fastBlock;
        clearCaches();
        emitExitOK();
        keepUsesOfCurrentInstructionAlive(m_currentInstruction, m_currentIndex.checkpoint());

        Node* array = get(tmpArray);
        Node* bfly = addToGraph(GetButterfly, array);
        Node* lengthCompact = addToGraph(GetArrayLength, OpInfo(arrayMode.asWord()), Edge(array), Edge(bfly, KnownStorageUse));
        emitExitOK();
        Node* scratch = addToGraph(ArraySortCompact, OpInfo(arrayMode.asWord()), array, lengthCompact);
        emitExitOK();
        set(tmpScratch, scratch, ImmediateNakedSet);
        flush(tmpScratch);
        set(tmpLength, lengthCompact, ImmediateNakedSet);
        flush(tmpLength);
        emitExitOK();
        // ArraySortCommit generates sentinel when we should go to the slow path (e.g. finding holes).
        FrozenValue* sentinel = m_graph.freezeStrong(m_graph.m_vm.m_sortScratchSentinel.get());
        Node* isHole = addToGraph(CompareEqPtr, OpInfo(sentinel), get(tmpScratch));
        emitExitOK();
        BranchData* branchData = m_graph.m_branchData.add();
        branchData->taken = BranchTarget(slowBlock);
        branchData->notTaken = BranchTarget(sortSetup);
        addToGraph(Branch, OpInfo(branchData), isHole);
        flushForTerminal();
    }

    {
        m_currentBlock = sortSetup;
        clearCaches();
        emitExitOK();
        keepUsesOfCurrentInstructionAlive(m_currentInstruction, m_currentIndex.checkpoint());
        set(tmpI, jsConstant(jsNumber(1)), ImmediateNakedSet);
        emitExitOK();
        addToGraph(Jump, OpInfo(outerHeader));
    }

    {
        m_currentBlock = outerHeader;
        clearCaches();
        emitExitOK();
        keepUsesOfCurrentInstructionAlive(m_currentInstruction, m_currentIndex.checkpoint());
        Node* i = get(tmpI);
        Node* lengthL = get(tmpLength);
        Node* atEnd = addToGraph(CompareGreaterEq, Edge(i, Int32Use), Edge(lengthL, Int32Use));
        BranchData* branchData = m_graph.m_branchData.add();
        branchData->taken = BranchTarget(commitBlock);
        branchData->notTaken = BranchTarget(outerBody);
        addToGraph(Branch, OpInfo(branchData), atEnd);
        flushForTerminal();
    }

    {
        m_currentBlock = outerBody;
        clearCaches();
        emitExitOK();
        keepUsesOfCurrentInstructionAlive(m_currentInstruction, m_currentIndex.checkpoint());
        Node* i = get(tmpI);
        Node* pivot = addToGraph(GetCellButterflySlot, OpInfo(arrayMode.asWord()), get(tmpScratch), i);
        emitExitOK();
        set(tmpPivot, pivot, ImmediateNakedSet);
        emitExitOK();
        Node* jInit = addToGraph(ArithSub, OpInfo(Arith::Unchecked), OpInfo(SpecInt32Only), Edge(i, Int32Use), Edge(jsConstant(jsNumber(1)), Int32Use));
        set(tmpJ, jInit, ImmediateNakedSet);
        addToGraph(Jump, OpInfo(innerHeader));
    }

    {
        m_currentBlock = innerHeader;
        clearCaches();
        emitExitOK();
        keepUsesOfCurrentInstructionAlive(m_currentInstruction, m_currentIndex.checkpoint());
        Node* j = get(tmpJ);
        Node* jNegative = addToGraph(CompareLess, Edge(j, Int32Use), Edge(jsConstant(jsNumber(0)), Int32Use));
        BranchData* branchData = m_graph.m_branchData.add();
        branchData->taken = BranchTarget(innerExit);
        branchData->notTaken = BranchTarget(innerCmpBlock);
        addToGraph(Branch, OpInfo(branchData), jNegative);
        flushForTerminal();
    }

    {
        m_currentBlock = innerCmpBlock;
        clearCaches();
        emitExitOK();
        keepUsesOfCurrentInstructionAlive(m_currentInstruction, m_currentIndex.checkpoint());
        Node* j = get(tmpJ);
        Node* pivot = get(tmpPivot);
        Node* current = addToGraph(GetCellButterflySlot, OpInfo(arrayMode.asWord()), get(tmpScratch), j);
        emitExitOK();

        // Set up a fresh comparator call frame adjacent to the caller's locals.
        constexpr int comparatorArgcIncludingThis = 3;
        unsigned numberOfParameters = comparatorArgcIncludingThis;
        numberOfParameters++; // True return PC.

        int newRegisterOffset = virtualRegisterForLocal(m_inlineStackTop->m_profiledBlock->numCalleeLocals() - 1).offset();
        newRegisterOffset -= numberOfParameters;
        newRegisterOffset -= CallFrame::headerSizeInRegisters;
        newRegisterOffset = -WTF::roundUpToMultipleOf(stackAlignmentRegisters(), -newRegisterOffset);

        ensureLocals(m_inlineStackTop->remapOperand(VirtualRegister(newRegisterOffset)).toLocal());
        unsigned parameterSlots = Graph::parameterSlotsForArgCount(comparatorArgcIncludingThis);
        if (parameterSlots > m_parameterSlots)
            m_parameterSlots = parameterSlots;

        set(virtualRegisterForArgumentIncludingThis(0, newRegisterOffset), jsConstant(jsUndefined()), ImmediateNakedSet);
        set(virtualRegisterForArgumentIncludingThis(1, newRegisterOffset), pivot, ImmediateNakedSet);
        set(virtualRegisterForArgumentIncludingThis(2, newRegisterOffset), current, ImmediateNakedSet);
        emitExitOK();

        Node* cmpResult = nullptr;
        if (tryInlineComparator) {
            auto callLinkStatus = comparatorFunction ? CallLinkStatus(CallVariant(comparatorFunction)) : CallLinkStatus(CallVariant(comparatorExecutable));
            auto* callTargetNode = comparatorFunction ? jsConstant(comparatorFunction) : get(tmpComparator);
            handleCall(tmpCmpResult, Call, InlineCallFrame::ArraySortComparatorCall, osrExitIndex, callTargetNode, comparatorArgcIncludingThis, newRegisterOffset, callLinkStatus, SpecBytecodeTop, nullptr);
            emitExitOK();
            processSetLocalQueue();
            cmpResult = get(tmpCmpResult);
        } else {
            cmpResult = addCallWithoutSettingResult(Call, OpInfo(), get(tmpComparator), comparatorArgcIncludingThis, newRegisterOffset, OpInfo(SpecBytecodeTop));
            emitExitOK();
            set(tmpCmpResult, cmpResult, ImmediateNakedSet);
        }
        flush(tmpCmpResult);
        emitExitOK();

        // Match StableSort's coerceComparatorResultToBoolean:
        //   if cmp === false           -> shift (legacy boolean special-case, webkit.org/b/47825)
        //   else                       -> shift iff ToNumber(cmp) < 0
        Node* cmpIsFalse = addToGraph(CompareStrictEq, Edge(cmpResult), Edge(jsConstant(jsBoolean(false))));
        BasicBlock* numericBlock = allocateUntargetableBlock();
        {
            BranchData* branchData = m_graph.m_branchData.add();
            branchData->taken = BranchTarget(innerShift);
            branchData->notTaken = BranchTarget(numericBlock);
            addToGraph(Branch, OpInfo(branchData), cmpIsFalse);
            flushForTerminal();
        }

        m_currentBlock = numericBlock;
        clearCaches();
        emitExitOK();
        keepUsesOfCurrentInstructionAlive(m_currentInstruction, m_currentIndex.checkpoint());
        Node* numericCmp = addToGraph(ToNumber, OpInfo(0), OpInfo(), get(tmpCmpResult));
        emitExitOK();
        Node* cmpIsNeg = addToGraph(CompareLess, Edge(numericCmp), Edge(jsConstant(jsNumber(0))));
        BranchData* branchData = m_graph.m_branchData.add();
        branchData->taken = BranchTarget(innerShift);
        branchData->notTaken = BranchTarget(innerExit);
        addToGraph(Branch, OpInfo(branchData), cmpIsNeg);
        flushForTerminal();
    }

    {
        m_currentBlock = innerShift;
        clearCaches();
        emitExitOK();
        keepUsesOfCurrentInstructionAlive(m_currentInstruction, m_currentIndex.checkpoint());
        Node* j = get(tmpJ);
        Node* current = addToGraph(GetCellButterflySlot, OpInfo(arrayMode.asWord()), get(tmpScratch), j);
        emitExitOK();
        Node* jPlusOne = addToGraph(ArithAdd, OpInfo(Arith::Unchecked), OpInfo(SpecInt32Only), Edge(j, Int32Use), Edge(jsConstant(jsNumber(1)), Int32Use));
        addToGraph(PutCellButterflySlot, get(tmpScratch), jPlusOne, current);
        emitExitOK();
        Node* jMinusOne = addToGraph(ArithAdd, OpInfo(Arith::Unchecked), OpInfo(SpecInt32Only), Edge(j, Int32Use), Edge(jsConstant(jsNumber(-1)), Int32Use));
        set(tmpJ, jMinusOne, ImmediateNakedSet);
        addToGraph(Jump, OpInfo(innerHeader));
        flushForTerminal();
    }

    {
        m_currentBlock = innerExit;
        clearCaches();
        emitExitOK();
        keepUsesOfCurrentInstructionAlive(m_currentInstruction, m_currentIndex.checkpoint());
        Node* j = get(tmpJ);
        Node* insertionPoint = addToGraph(ArithAdd, OpInfo(Arith::Unchecked), OpInfo(SpecInt32Only), Edge(j, Int32Use), Edge(jsConstant(jsNumber(1)), Int32Use));
        Node* pivot = get(tmpPivot);
        addToGraph(PutCellButterflySlot, get(tmpScratch), insertionPoint, pivot);
        emitExitOK();
        Node* i = get(tmpI);
        Node* nextI = addToGraph(ArithAdd, OpInfo(Arith::Unchecked), OpInfo(SpecInt32Only), Edge(i, Int32Use), Edge(jsConstant(jsNumber(1)), Int32Use));
        set(tmpI, nextI, ImmediateNakedSet);
        addToGraph(Jump, OpInfo(outerHeader));
        flushForTerminal();
    }

    // Commit: verify length stability (current butterfly length == the stashed pre-sort
    // length, via the Commit node's BadIndexingType speculation), write scratch[0..length)
    // back into array's butterfly, clear the scratch, and return it to the VM cache -- all
    // inside a single inline-JIT node so no OSR exit can split the write.
    {
        m_currentBlock = commitBlock;
        clearCaches();
        emitExitOK();
        keepUsesOfCurrentInstructionAlive(m_currentInstruction, m_currentIndex.checkpoint());
        Node* array = get(tmpArray);
        Node* lengthCommit = get(tmpLength);
        addToGraph(CheckStructure, OpInfo(m_graph.addStructureSet(globalObject->originalArrayStructureForIndexingType(indexingType))), array);
        emitExitOK();
        addToGraph(ArraySortCommit, OpInfo(arrayMode.asWord()), array, get(tmpScratch), lengthCommit);
        // After Commit clobbers exit state, emit an ExitOK before the Jump so later
        // phases may place Exits-kind nodes between the clobberer and the block
        // boundary. The continuation block feeds tmpArray into setResult, so there's
        // no need for a separate set(resultOperand, ...) here.
        emitExitOK();
        addToGraph(Jump, OpInfo(continuation));
    }

    // --- Continuation -----------------------------------------------------------
    {
        m_currentBlock = continuation;
        clearCaches();
        emitExitOK();
        keepUsesOfCurrentInstructionAlive(m_currentInstruction, m_currentIndex.checkpoint());

        // Mirror endSpecialCase's emitArgumentPhantoms here so OSR exits inside our
        // emitted blocks keep the op_call operand slots (callee, this, cmp) materializable.
        // We use get() which is cross-block safe -- it emits GetLocal so the Phantom
        // edge stays intra-continuation-block. We skip Phantom(callTargetNode) because
        // that helper takes a raw Node* (from the caller's block) which would be a
        // cross-block edge under our split control flow; the callee-slot Phantom below
        // covers the equivalent liveness via the caller's stack position.
        for (int i = 0; i < argumentCountIncludingThis; ++i)
            addToGraph(Phantom, get(virtualRegisterForArgumentIncludingThis(i, registerOffset)));

        // Array.prototype.sort returns its `this`. Both paths (slow DirectCall and
        // commit) produce the same logical value, which is tmpArray.
        setResult(get(tmpArray));
    }
    return CallOptimizationResult::Inlined;
}

void ByteCodeParser::pruneUnreachableNodes()
{
    bool changed = false;
    if (m_hasAnyForceOSRExits) {
        BlockSet blocksToIgnore;
        Vector<BasicBlock*, 16> worklist;
        for (BasicBlock* block : m_graph.blocksInNaturalOrder()) {
            if (block->isReachable && block->isOSRTarget && block->bytecodeBegin == m_graph.m_plan.osrEntryBytecodeIndex()) {
                blocksToIgnore.add(block);
                worklist.append(block);
                break;
            }
        }

        // Preserve every block that can reach the OSR entry target.
        while (!worklist.isEmpty()) {
            BasicBlock* block = worklist.takeLast();
            for (BasicBlock* predecessor : block->predecessors) {
                if (blocksToIgnore.add(predecessor))
                    worklist.append(predecessor);
            }
        }

        InsertionSet insertionSet(m_graph);
        Operands<VariableAccessData*> mapping(OperandsLike, m_graph.block(0)->variablesAtHead);

        for (BasicBlock* block : m_graph.blocksInNaturalOrder()) {
            if (!block->isReachable || blocksToIgnore.contains(block))
                continue;

            mapping.fill(nullptr);
            if (validationEnabled()) {
                // Verify that it's correct to fill mapping with nullptr.
                for (unsigned i = 0; i < block->variablesAtHead.size(); ++i) {
                    Node* node = block->variablesAtHead.at(i);
                    RELEASE_ASSERT(!node);
                }
            }

            for (unsigned nodeIndex = 0; nodeIndex < block->size(); ++nodeIndex) {
                {
                    Node* node = block->at(nodeIndex);

                    if (node->hasVariableAccessData(m_graph))
                        mapping.operand(node->operand()) = node->variableAccessData();

                    if (node->op() != ForceOSRExit)
                        continue;
                }

                NodeOrigin origin = block->at(nodeIndex)->origin;
                RELEASE_ASSERT(origin.exitOK);

                ++nodeIndex;

                // Reachability and predecessor lists are recomputed after pruning removes edges.
                block->resize(nodeIndex);

                {
                    auto insertLivenessPreservingOp = [&] (InlineCallFrame* inlineCallFrame, NodeType op, Operand operand) {
                        VariableAccessData* variable = mapping.operand(operand);
                        if (!variable) {
                            variable = newVariableAccessData(operand);
                            mapping.operand(operand) = variable;
                        }

                        Operand argument = unmapOperand(inlineCallFrame, operand);
                        if (argument.isArgument() && !argument.isHeader()) {
                            const Vector<ArgumentPosition*>& arguments = m_inlineCallFrameToArgumentPositions.get(inlineCallFrame);
                            arguments[argument.toArgument()]->addVariable(variable);
                        }
                        insertionSet.insertNode(nodeIndex, SpecNone, op, origin, OpInfo(variable));
                    };
                    auto addFlushDirect = [&] (InlineCallFrame* inlineCallFrame, Operand operand) {
                        insertLivenessPreservingOp(inlineCallFrame, Flush, operand);
                    };
                    auto addPhantomLocalDirect = [&] (InlineCallFrame* inlineCallFrame, Operand operand) {
                        insertLivenessPreservingOp(inlineCallFrame, PhantomLocal, operand);
                    };
                    flushForTerminalImpl(origin.semantic, addFlushDirect, addPhantomLocalDirect);
                }

                insertionSet.insertNode(nodeIndex, SpecNone, Unreachable, origin);
                insertionSet.execute(block);
                changed = true;

                break;
            }
        }
    } else if (validationEnabled()) {
        // Ensure our bookkeeping for ForceOSRExit nodes is working.
        for (BasicBlock* block : m_graph.blocksInNaturalOrder()) {
            for (Node* node : *block)
                RELEASE_ASSERT(node->op() != ForceOSRExit);
        }
    }

    if (changed)
        m_graph.resetReachability();
}

#define RUN_ANALYSIS(code)                                           \
    do {                                                             \
        if (Options::safepointBeforeEachPhase()) {                   \
            Safepoint::Result safepointResult;                       \
            {                                                        \
                GraphSafepoint safepoint(m_graph, safepointResult);  \
            }                                                        \
            if (safepointResult.didGetCancelled())                   \
                return false;                                        \
        }                                                            \
        (code);                                                      \
    } while (false);                                                 \

// Whether the plan wants this call site's callee body inlined. A site the survey never
// predicted has no opinion and is left to the per-site heuristics exactly as if planning were
// off: the survey reads bytecode profiling and cannot anticipate everything the parser makes of
// a call site, so a gap in it should cost inlining quality rather than silently suppress
// inlining that would otherwise have happened.
bool ByteCodeParser::planPermitsInlining() const
{
    if (!m_inliningPlan.isBuilt())
        return true;
    const InliningPlan::Site* site = m_inliningPlan.siteFor(m_inlineStackTop->m_planSite, m_currentIndex.offset());
    if (!site)
        return true;
    return site->admitted;
}

void ByteCodeParser::planInlining()
{
    if (!Options::useGlobalInliningPlanner())
        return;
    // Unlinked DFG cannot inline at all, so there is nothing to plan.
    if (m_graph.m_plan.isUnlinked())
        return;
    m_inliningPlan.build(m_profiledBlock, m_graph.m_plan.jitType());
}

bool ByteCodeParser::parse()
{
    // Set during construction.
    ASSERT(!m_currentIndex.offset());
    
    VERBOSE_LOG("Parsing ", *m_codeBlock, "\n");

    planInlining();

    InlineStackEntry inlineStackEntry(
        this, m_codeBlock, m_profiledBlock, nullptr, VirtualRegister(), VirtualRegister(),
        m_codeBlock->numParameters(), InlineCallFrame::Call, nullptr);
    if (m_inliningPlan.isBuilt())
        inlineStackEntry.m_planSite = &m_inliningPlan.root();
    
    parseCodeBlock();
    linkBlocks(inlineStackEntry.m_unlinkedBlocks, inlineStackEntry.m_blockLinkingTargets);

    m_graph.determineReachability();

    // We insert catch variable preservation here to show all bytecode
    // uses to the subsequent backward propagation phase.
    RUN_ANALYSIS(performLiveCatchVariablePreservationPhase(m_graph));

    // We run backwards propagation now because the soundness of that phase
    // relies on seeing the graph as if it were an IR over bytecode, since
    // the spec-correctness of that phase relies on seeing all bytecode uses.
    // Therefore, we run this pass before we do any pruning of the graph
    // after ForceOSRExit sites.
    RUN_ANALYSIS(performBackwardsPropagation(m_graph));

    RUN_ANALYSIS(pruneUnreachableNodes());

    m_graph.killUnreachableBlocks();

#if ASSERT_ENABLED
    for (BlockIndex blockIndex = m_graph.numBlocks(); blockIndex--;) {
        BasicBlock* block = m_graph.block(blockIndex);
        if (!block)
            continue;
        ASSERT(block->variablesAtHead.numberOfLocals() == m_graph.block(0)->variablesAtHead.numberOfLocals());
        ASSERT(block->variablesAtHead.numberOfArguments() == m_graph.block(0)->variablesAtHead.numberOfArguments());
        ASSERT(block->variablesAtTail.numberOfLocals() == m_graph.block(0)->variablesAtHead.numberOfLocals());
        ASSERT(block->variablesAtTail.numberOfArguments() == m_graph.block(0)->variablesAtHead.numberOfArguments());
    }
#endif

    m_graph.m_tmps = m_numTmps;
    m_graph.m_localVars = m_numLocals;
    m_graph.m_parameterSlots = m_parameterSlots;

    return true;
}

bool parse(Graph& graph)
{
    return ByteCodeParser(graph).parse();
}

} // namespace JSC::DFG

WTF_ALLOW_UNSAFE_BUFFER_USAGE_END

#endif
