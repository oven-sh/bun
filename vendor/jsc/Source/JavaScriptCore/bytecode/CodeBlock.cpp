/*
 * Copyright (C) 2008-2025 Apple Inc. All rights reserved.
 * Copyright (C) 2008 Cameron Zwarich <cwzwarich@uwaterloo.ca>
 *
 * Redistribution and use in source and binary forms, with or without
 * modification, are permitted provided that the following conditions
 * are met:
 *
 * 1.  Redistributions of source code must retain the above copyright
 *     notice, this list of conditions and the following disclaimer.
 * 2.  Redistributions in binary form must reproduce the above copyright
 *     notice, this list of conditions and the following disclaimer in the
 *     documentation and/or other materials provided with the distribution.
 * 3.  Neither the name of Apple Inc. ("Apple") nor the names of
 *     its contributors may be used to endorse or promote products derived
 *     from this software without specific prior written permission.
 *
 * THIS SOFTWARE IS PROVIDED BY APPLE AND ITS CONTRIBUTORS "AS IS" AND ANY
 * EXPRESS OR IMPLIED WARRANTIES, INCLUDING, BUT NOT LIMITED TO, THE IMPLIED
 * WARRANTIES OF MERCHANTABILITY AND FITNESS FOR A PARTICULAR PURPOSE ARE
 * DISCLAIMED. IN NO EVENT SHALL APPLE OR ITS CONTRIBUTORS BE LIABLE FOR ANY
 * DIRECT, INDIRECT, INCIDENTAL, SPECIAL, EXEMPLARY, OR CONSEQUENTIAL DAMAGES
 * (INCLUDING, BUT NOT LIMITED TO, PROCUREMENT OF SUBSTITUTE GOODS OR SERVICES;
 * LOSS OF USE, DATA, OR PROFITS; OR BUSINESS INTERRUPTION) HOWEVER CAUSED AND
 * ON ANY THEORY OF LIABILITY, WHETHER IN CONTRACT, STRICT LIABILITY, OR TORT
 * (INCLUDING NEGLIGENCE OR OTHERWISE) ARISING IN ANY WAY OUT OF THE USE OF
 * THIS SOFTWARE, EVEN IF ADVISED OF THE POSSIBILITY OF SUCH DAMAGE.
 */

#include "config.h"
#include "CodeBlock.h"

#include "AOTInterpreterSlowPaths.h"
#include "AOTRemovableFeature.h"
#include "ModuleProgramExecutable.h"
#include "Printer.h"
#include "ProgramExecutable.h"

#include "ArithProfile.h"
#include "BaselineJITCode.h"
#include "BasicBlockLocation.h"
#include "BytecodeDumper.h"
#include "BytecodeLivenessAnalysisInlines.h"
#include "BytecodeOperandsForCheckpoint.h"
#include "BytecodeStructs.h"
#include "CodeBlockInlines.h"
#include "CodeBlockSet.h"
#include "ControlFlowProfiler.h"
#include "DFGCapabilities.h"
#include "DFGCommon.h"
#include "DFGJITCode.h"
#include "EvalCodeBlock.h"
#include "FunctionCodeBlock.h"
#include "FunctionExecutableDump.h"
#include "GetPutInfo.h"
#include "InlineCacheCompiler.h"
#include "InlineCallFrame.h"
#include "Instruction.h"
#include "InstructionStream.h"
#include "Integrity.h" // FIXME: rdar://149223818
#include "IsoCellSetInlines.h"
#include "JIT.h"
#include "JITMathIC.h"
#include "JITWorklist.h"
#include "JSCInlines.h"
#include "JSCJSValue.h"
#include "JSLexicalEnvironment.h"
#include "JSModuleEnvironment.h"
#include "JSSet.h"
#include "JSString.h"
#include "JSSymbolTableObject.h"
#include "JSTemplateObjectDescriptor.h"
#include "LLIntData.h"
#include "LLIntEntrypoint.h"
#include "LLIntExceptions.h"
#include "LLIntPrototypeLoadAdaptiveStructureWatchpoint.h"
#include "MetadataTable.h"
#include "ModuleProgramCodeBlock.h"
#include "ObjectAllocationProfileInlines.h"
#include "PCToCodeOriginMap.h"
#include "ProfilerDatabase.h"
#include "ProgramCodeBlock.h"
#include "PropertyInlineCache.h"
#include "ReduceWhitespace.h"
#include "SlotVisitorInlines.h"
#include "SourceProvider.h"
#include "SymbolTableInlines.h"
#include "TypeLocationCache.h"
#include "TypeProfiler.h"
#include "VMInlines.h"
#include <wtf/Forward.h>
#include <wtf/SimpleStats.h>
#include <wtf/StringPrintStream.h>
#include <wtf/text/UniquedStringImpl.h>

#if ENABLE(ASSEMBLER)
#include "RegisterAtOffsetList.h"
#endif

#if ENABLE(FTL_JIT)
#include "FTLJITCode.h"
#endif

WTF_ALLOW_UNSAFE_BUFFER_USAGE_BEGIN

namespace JSC {

DEFINE_ALLOCATOR_WITH_HEAP_IDENTIFIER(CodeBlockRareData);

const ClassInfo CodeBlock::s_info = {
    "CodeBlock"_s, nullptr, nullptr, nullptr,
    CREATE_METHOD_TABLE(CodeBlock)
};

UTF8CString CodeBlock::inferredName() const
{
    switch (codeType()) {
    case GlobalCode:
        return "<global>"_s;
    case EvalCode:
        return "<eval>"_s;
    case FunctionCode:
        return uncheckedDowncast<FunctionExecutable>(ownerExecutable())->inferredNameForTools();
    case ModuleCode: {
#if USE(BUN_JSC_ADDITIONS)
    if (m_ownerExecutable) {
        auto *provider = ownerExecutable()->source().provider();
        if (provider && !provider->sourceURL().isEmpty()) {
            return makeUTF8CString(provider->sourceURL());
        }
    }
#endif
        return "<module>"_s;
    }
    default: {
        CRASH();
        return ""_s;
    }
    }
}

String CodeBlock::inferredNameWithHash() const
{
    return makeString(inferredName(), "#"_s, hash());
}

bool CodeBlock::hasHash() const
{
    return !!m_hash;
}

CodeBlockHash CodeBlock::hash() const
{
    if (auto hash = m_hash)
        return hash;

    // Do not copy. It is not allowed from the concurrent compiler thread. But so long as this CodeBlock is alive, it is ensured that this reference is valid.
    const auto& source = ownerExecutable()->source();

    // Why do we need this guard? WebCore can replace underlying source with NetworkProcess cached data in the main thread.
    // If we are reading source from the main thread, we cannot have conflict. But if we are reading the source from the compiler thread,
    // it is possible that the main thread is now replacing it with the cached new content. SourceProviderBufferGuard allows us to keep
    // the old one until this scope gets destroyed.
    if (isCompilationThread() || Thread::mayBeGCThread()) {
        if (!source.provider())
            return { };
        SourceProviderBufferGuard guard(source.provider());
        auto startOffset = source.startOffset();
        auto endOffset = source.endOffset();
        auto hash = guard.provider()->codeBlockHashConcurrently(startOffset, endOffset, specializationKind());
        WTF::storeStoreFence();
        m_hash = hash;
        return hash;
    }

    m_hash = CodeBlockHash(source, specializationKind());
    return m_hash;
}

UTF8CString CodeBlock::sourceCodeForTools() const
{
    if (codeType() != FunctionCode)
        return ownerExecutable()->source().toUTF8();

    FunctionExecutable* executable = uncheckedDowncast<FunctionExecutable>(ownerExecutable());
    return makeUTF8CString(executable->source().provider()->getRange(
        executable->functionStart(),
        executable->parametersStartOffset() + executable->source().length()));
}

UTF8CString CodeBlock::sourceCodeOnOneLine() const
{
    return reduceWhitespace(sourceCodeForTools());
}

void CodeBlock::dumpAssumingJITType(PrintStream& out, JITType jitType) const
{
    out.print(inferredNameWithHash());
    out.print(":[", RawPointer(this), "->");
    if (!!m_alternative)
        out.print(RawPointer(alternative()), "->");
    out.print(RawPointer(ownerExecutable()), ", ", jitType, codeType());

    if (codeType() == FunctionCode)
        out.print(specializationKind());
    out.print(", ", instructionsSize());
    if (ownerExecutable()->neverInline())
        out.print(" (NeverInline)");
    if (ownerExecutable()->neverOptimize())
        out.print(" (NeverOptimize)");
    else if (ownerExecutable()->neverFTLOptimize())
        out.print(" (NeverFTLOptimize)");
    if (ownerExecutable()->didTryToEnterInLoop())
        out.print(" (DidTryToEnterInLoop)");
    if (ownerExecutable()->isInStrictContext())
        out.print(" (StrictMode)");
    if (m_didFailJITCompilation)
        out.print(" (JITFail)");
    if (this->jitType() == JITType::BaselineJIT && m_didFailFTLCompilation)
        out.print(" (FTLFail)");
    if (this->jitType() == JITType::BaselineJIT && m_hasBeenCompiledWithFTL)
        out.print(" (HadFTLReplacement)");
    out.print("]");
}

void CodeBlock::dump(PrintStream& out) const
{
    dumpAssumingJITType(out, jitType());
}

void CodeBlock::dumpSimpleName(PrintStream& out) const
{
    out.print(inferredNameWithHash());
}

void CodeBlock::dumpSource()
{
    dumpSource(WTF::dataFile());
}

void CodeBlock::dumpSource(PrintStream& out)
{
    ScriptExecutable* executable = ownerExecutable();
    if (executable->isFunctionExecutable()) {
        auto functionExecutable = static_cast<FunctionExecutable*>(executable);
        StringView source = functionExecutable->source().provider()->getRange(
            functionExecutable->parametersStartOffset(),
            functionExecutable->functionEnd() + 1); // Type profiling end offset is the character before the '}'.
        
        out.print("function ", inferredName(), source);
        return;
    }
    out.print(executable->source().view());
}

void CodeBlock::dumpBytecode()
{
    dumpBytecode(WTF::dataFile());
}

NEVER_INLINE void CodeBlock::dumpBytecode(PrintStream& out)
{
    JSC_REMOVABLE_DEFINITION(Interpreter, static_cast<void (CodeBlock::*)(PrintStream&)>(&CodeBlock::dumpBytecode));
    ICStatusMap statusMap;
    getICStatusMap(statusMap);
    BytecodeGraph graph(this, this->instructions());
    CodeBlockBytecodeDumper<CodeBlock>::dumpGraph(this, instructions(), graph, out, statusMap);
}

void CodeBlock::dumpBytecode(PrintStream& out, const JSInstructionStream::Ref& it, const ICStatusMap& statusMap)
{
    BytecodeDumper<CodeBlock>::dumpBytecode(this, out, it, statusMap);
}

void CodeBlock::dumpBytecode(PrintStream& out, unsigned bytecodeOffset, const ICStatusMap& statusMap)
{
    const auto it = instructions().at(bytecodeOffset);
    dumpBytecode(out, it, statusMap);
}

namespace {

class PutToScopeFireDetail final : public FireDetail {
public:
    PutToScopeFireDetail(CodeBlock* codeBlock, const Identifier& ident)
        : m_codeBlock(codeBlock)
        , m_ident(ident)
    {
    }
    
    void dump(PrintStream& out) const final
    {
        out.print("Linking put_to_scope in ", FunctionExecutableDump(uncheckedDowncast<FunctionExecutable>(m_codeBlock->ownerExecutable())), " for ", m_ident);
    }
    
private:
    CodeBlock* const m_codeBlock;
    const Identifier& m_ident;
};

} // anonymous namespace

CodeBlock::CodeBlock(VM& vm, Structure* structure, CopyParsedBlockTag, CodeBlock& other)
    : JSCell(vm, structure)
    , m_globalObject(other.m_globalObject)
    , m_didFailJITCompilation(false)
    , m_didFailFTLCompilation(false)
    , m_hasBeenCompiledWithFTL(false)
    , m_isJettisoned(false)
    , m_numCalleeLocals(other.m_numCalleeLocals)
    , m_numVars(other.m_numVars)
    , m_numberOfArgumentsToSkipAndCouldBeTainted(other.m_numberOfArgumentsToSkipAndCouldBeTainted)
    , m_hasDebuggerStatement(false)
    , m_steppingMode(SteppingModeDisabled)
    , m_numBreakpoints(0)
    , m_bytecodeCost(other.m_bytecodeCost)
    , m_scopeRegister(other.m_scopeRegister)
    , m_hash(other.m_hash)
    , m_unlinkedCode(other.vm(), this, other.m_unlinkedCode.get())
    , m_ownerExecutable(other.vm(), this, other.m_ownerExecutable.get())
    , m_vm(other.m_vm)
    , m_instructionsRawPointer(other.m_instructionsRawPointer)
    , m_metadata(other.m_metadata)
    , m_constantRegisters(other.m_constantRegisters)
    , m_functionDecls(other.m_functionDecls)
    , m_functionExprs(other.m_functionExprs)
    , m_numberOfUnmaterializedFunctionExecutables(other.m_numberOfUnmaterializedFunctionExecutables)
    , m_creationTime(ApproximateTime::now())
#if ASSERT_ENABLED
    , m_magic(CODEBLOCK_MAGIC)
#endif
{
    ASSERT(heap()->isDeferred());
    ASSERT(m_scopeRegister.isLocal());
    ASSERT(!m_numberOfUnmaterializedFunctionExecutables); // CodeBlock::newReplacement() prepared `other`

    ASSERT(source().provider());
    constexpr bool allocateArgumentValueProfiles = false;
    setNumParameters(other.numParameters(), allocateArgumentValueProfiles);

    ASSERT(m_couldBeTainted == source().provider()->couldBeTainted());
#if USE(BUN_JSC_ADDITIONS)
    m_previousCounter = m_unlinkedCode->llintExecuteCounter().count();
#endif
    vm.heap.codeBlockSet().add(this);
    checker().set(CrashChecker::This, checker().hash(this));
    checker().set(CrashChecker::Metadata, checker().hash(this, m_metadata.get()));
}

void CodeBlock::finishCreation(VM& vm, CopyParsedBlockTag, CodeBlock& other)
{
    Base::finishCreation(vm);

    if (other.m_rareData) {
        createRareDataIfNecessary();
        m_rareData->m_exceptionHandlers = other.m_rareData->m_exceptionHandlers;
    }
}

CodeBlock::CodeBlock(VM& vm, Structure* structure, ScriptExecutable* ownerExecutable, UnlinkedCodeBlock* unlinkedCodeBlock, JSScope* scope)
    : JSCell(vm, structure)
    , m_globalObject(scope->realm(), WriteBarrierEarlyInit)
    , m_didFailJITCompilation(false)
    , m_didFailFTLCompilation(false)
    , m_hasBeenCompiledWithFTL(false)
    , m_isJettisoned(false)
    , m_numCalleeLocals(unlinkedCodeBlock->numCalleeLocals())
    , m_numVars(unlinkedCodeBlock->numVars())
    , m_hasDebuggerStatement(false)
    , m_steppingMode(SteppingModeDisabled)
    , m_numBreakpoints(0)
    , m_scopeRegister(unlinkedCodeBlock->scopeRegister())
    , m_unlinkedCode(unlinkedCodeBlock, WriteBarrierEarlyInit)
    , m_ownerExecutable(ownerExecutable, WriteBarrierEarlyInit)
    , m_vm(&vm)
    , m_instructionsRawPointer(unlinkedCodeBlock->instructions().rawPointer())
    , m_metadata(unlinkedCodeBlock->metadata().link())
    , m_creationTime(ApproximateTime::now())
#if ASSERT_ENABLED
    , m_magic(CODEBLOCK_MAGIC)
#endif
{
    ASSERT(heap()->isDeferred());
    ASSERT(m_scopeRegister.isLocal());

    ASSERT(source().provider());
    constexpr bool allocateArgumentValueProfiles = true;
    setNumParameters(unlinkedCodeBlock->numParameters(), allocateArgumentValueProfiles);

    m_couldBeTainted = source().provider()->couldBeTainted();
    ASSERT(couldBeTainted() == !!(m_numberOfArgumentsToSkipAndCouldBeTainted & 0x80000000));
#if USE(BUN_JSC_ADDITIONS)
    m_previousCounter = m_unlinkedCode->llintExecuteCounter().count();
#endif
    vm.heap.codeBlockSet().add(this);
    checker().set(CrashChecker::This, checker().hash(this));
    checker().set(CrashChecker::Metadata, checker().hash(this, m_metadata.get()));
}

// The main purpose of this function is to generate linked bytecode from unlinked bytecode. The process
// of linking is taking an abstract representation of bytecode and tying it to a GlobalObject and scope
// chain. For example, this process allows us to cache the depth of lexical environment reads that reach
// outside of this CodeBlock's compilation unit. It also allows us to generate particular constants that
// we can't generate during unlinked bytecode generation. This process is not allowed to generate control
// flow or introduce new locals. The reason for this is we rely on liveness analysis to be the same for
// all the CodeBlocks of an UnlinkedCodeBlock. We rely on this fact by caching the liveness analysis
// inside UnlinkedCodeBlock. Also, Baseline JIT code is shared between all CodeBlocks of an UnlinkedCodeBlock,
// so the bytecode must remain the same between CodeBlocks sharing an UnlinkedCodeBlock.
bool CodeBlock::finishCreation(VM& vm, ScriptExecutable* ownerExecutable, UnlinkedCodeBlock* unlinkedCodeBlock,
    JSScope* scope)
{
    Base::finishCreation(vm);

    ASSERT(vm.heap.isDeferred());

    auto throwScope = DECLARE_THROW_SCOPE(vm);

    if (m_unlinkedCode->wasCompiledWithTypeProfilerOpcodes() || m_unlinkedCode->wasCompiledWithControlFlowProfilerOpcodes()) {
        auto* function = dynamicDowncast<FunctionExecutable>(ownerExecutable);
        if (!function || function->unlinkedExecutable()->hasFunctionRangeInParentSource())
            vm.functionHasExecutedCache()->removeUnexecutedRange(ownerExecutable->sourceID(), ownerExecutable->typeProfilingStartOffset(), ownerExecutable->typeProfilingEndOffset(), m_unlinkedCode->parseMode());
    }

    ScriptExecutable* topLevelExecutable = ownerExecutable->topLevelExecutable();
    // We wait to initialize template objects until the end of finishCreation beecause it can
    // throw. We rely on linking to put the CodeBlock into a coherent state, so we can't throw
    // until we're all done linking.
    Vector<unsigned> templateObjectIndices = setConstantRegisters(unlinkedCodeBlock->constantRegisters(), unlinkedCodeBlock->constantsSourceCodeRepresentation());

    // We already have the cloned symbol table for the module environment since we need to instantiate
    // the module environments before linking the code block. We replace the stored symbol table with the already cloned one.
    ModuleProgramExecutable* moduleProgramExecutable = nullptr;
    if (UnlinkedModuleProgramCodeBlock* unlinkedModuleProgramCodeBlock = dynamicDowncast<UnlinkedModuleProgramCodeBlock>(unlinkedCodeBlock)) {
        moduleProgramExecutable = uncheckedDowncast<ModuleProgramExecutable>(ownerExecutable);
        SymbolTable* clonedSymbolTable = moduleProgramExecutable->moduleEnvironmentSymbolTable();
        if (m_unlinkedCode->wasCompiledWithTypeProfilerOpcodes()) {
            ConcurrentJSLocker locker(clonedSymbolTable->m_lock);
            clonedSymbolTable->prepareForTypeProfiling(locker);
        }
        replaceConstant(VirtualRegister(unlinkedModuleProgramCodeBlock->moduleEnvironmentSymbolTableConstantRegisterOffset()), clonedSymbolTable);
    }

    bool shouldUpdateFunctionHasExecutedCache = m_unlinkedCode->wasCompiledWithTypeProfilerOpcodes() || m_unlinkedCode->wasCompiledWithControlFlowProfilerOpcodes();
    m_functionDecls = FixedVector<WriteBarrier<FunctionExecutable>>(unlinkedCodeBlock->numberOfFunctionDecls());
    m_functionExprs = FixedVector<WriteBarrier<FunctionExecutable>>(unlinkedCodeBlock->numberOfFunctionExprs());
    // Eval declares its functions by name right after linking (Interpreter::executeEval) and the profilers want every
    // function's range up front; everyone else creates an entry when new_func* first runs for it (functionDecl(i)).
    bool linkFunctionsEagerly = !Options::useLazyFunctionExecutables() || codeType() == EvalCode || shouldUpdateFunctionHasExecutedCache;
    if (!linkFunctionsEagerly)
        m_numberOfUnmaterializedFunctionExecutables = static_cast<unsigned>(m_functionDecls.size() - firstLazilyMaterializedFunctionDecl() + m_functionExprs.size());
    for (size_t count = linkFunctionsEagerly ? m_functionDecls.size() : 0, i = 0; i < count; ++i) {
        UnlinkedFunctionExecutable* unlinkedExecutable = unlinkedCodeBlock->functionDecl(i);
        if (shouldUpdateFunctionHasExecutedCache)
            vm.functionHasExecutedCache()->insertUnexecutedRange(ownerExecutable->sourceID(), unlinkedExecutable->unlinkedFunctionStart(), unlinkedExecutable->unlinkedFunctionEnd(), unlinkedExecutable->parseMode());
        FunctionExecutable* executable = moduleProgramExecutable ? moduleProgramExecutable->functionDeclaration(vm, m_globalObject.get(), i) : unlinkedExecutable->link(vm, topLevelExecutable, ownerExecutable->source(), m_globalObject.get(), std::nullopt, NoIntrinsic, ownerExecutable->isInsideOrdinaryFunction());
        m_functionDecls[i].set(vm, this, executable);
    }

    for (size_t count = linkFunctionsEagerly ? m_functionExprs.size() : 0, i = 0; i < count; ++i) {
        UnlinkedFunctionExecutable* unlinkedExecutable = unlinkedCodeBlock->functionExpr(i);
        if (shouldUpdateFunctionHasExecutedCache && unlinkedExecutable->hasFunctionRangeInParentSource())
            vm.functionHasExecutedCache()->insertUnexecutedRange(ownerExecutable->sourceID(), unlinkedExecutable->unlinkedFunctionStart(), unlinkedExecutable->unlinkedFunctionEnd(), unlinkedExecutable->parseMode());
        m_functionExprs[i].set(vm, this, linkFunctionExpr(i, unlinkedExecutable));
    }

    if (unlinkedCodeBlock->numberOfExceptionHandlers()) {
        createRareDataIfNecessary();

        if (size_t count = unlinkedCodeBlock->numberOfExceptionHandlers()) {
            m_rareData->m_exceptionHandlers.resizeToFit(count);
            for (size_t i = 0; i < count; i++) {
                const UnlinkedHandlerInfo& unlinkedHandler = unlinkedCodeBlock->exceptionHandler(i);
                HandlerInfo& handler = m_rareData->m_exceptionHandlers[i];
#if ENABLE(CODE_GENERATION)
                auto& instruction = *instructions().at(unlinkedHandler.target).ptr();
                handler.initialize(unlinkedHandler, CodeLocationLabel<ExceptionHandlerPtrTag>(LLInt::handleCatch(instruction.width()).code()));
#else
                handler.initialize(unlinkedHandler);
#endif
            }
        }
    }

#if ENABLE(AOT)
    const bool runsCompiledImage = Options::runsCompiledImage();
    Vector<const JSInstruction*, 32> variableResolutions;
#endif

    auto link_objectAllocationProfile = [&](const auto& /*instruction*/, auto bytecode, auto& metadata) {
        metadata.m_objectAllocationProfile.initializeProfile(vm, m_globalObject.get(), this, m_globalObject->objectPrototype(), bytecode.m_inlineCapacity);
#if ENABLE(AOT)
        if (runsCompiledImage)
            AOT::Interpreter::didLinkNewObject(metadata.m_objectAllocationProfile);
#endif
    };

    auto link_arrayAllocationProfile = [&](const auto& /*instruction*/, auto bytecode, auto& metadata) {
        metadata.m_arrayAllocationProfile.initializeIndexingMode(bytecode.m_recommendedIndexingType);
    };

    auto link_callLinkInfo = [&](const auto& instruction, auto bytecode, auto& metadata) {
        auto callType = CallLinkInfo::callTypeFor(decltype(bytecode)::opcodeID);
        if constexpr (std::is_same_v<decltype(metadata.m_callLinkInfo), DataOnlyCallLinkInfo>)
            metadata.m_callLinkInfo.initialize(vm, this, callType, CodeOrigin { instruction.index() });
        else if (Options::useLazyLLIntCallLinkInfos()) [[likely]] {
            if constexpr (decltype(bytecode)::opcodeID == op_tail_call)
                metadata.m_callLinkInfo.setTailCallNotExecuted(vm);
            else
                metadata.m_callLinkInfo.setNeverExecuted(vm);
        }
        else
            metadata.m_callLinkInfo.ensure(vm, this, callType, CodeOrigin { instruction.index() });
    };

#define LINK_FIELD(__field) \
    WTF_LAZY_JOIN(link_, __field)(instruction, bytecode, metadata);

#define INITIALIZE_METADATA(__op) \
    auto bytecode = instruction->as<__op>(); \
    auto& metadata = bytecode.metadata(this); \
    new (&metadata) __op::Metadata { bytecode }; \

#define LINK_IMPL(...) \
        INITIALIZE_METADATA(WTF_LAZY_FIRST(__VA_ARGS__)) \
        WTF_LAZY_HAS_REST(__VA_ARGS__)({ \
            WTF_LAZY_FOR_EACH_TERM(LINK_FIELD,  WTF_LAZY_REST_(__VA_ARGS__)) \
        }) \

#define CASE(__op) case __op::opcodeID

#define LINK(...) \
    CASE(WTF_LAZY_FIRST(__VA_ARGS__)): { \
        LINK_IMPL(__VA_ARGS__) \
        break; \
    }

    // resolve_scope and the get_from_scope it feeds name the same variable, and a function names the same few variables
    // over and over: what a read resolves to depends only on the scope chain this block links against, so remember it.
    // (Writes are not remembered: resolving one prepares the variable's watchpoint set.)
    struct RememberedRead {
        UniquedStringImpl* name { nullptr };
        unsigned depth { 0 };
        ResolveType type { GlobalProperty };
        std::optional<ResolveOp> op;
    };
    std::array<RememberedRead, 8> rememberedReads;
    auto resolveRead = [&](unsigned depth, const Identifier& ident, ResolveType unlinkedType) -> const ResolveOp& {
        RememberedRead& entry = rememberedReads[(std::bit_cast<uintptr_t>(ident.impl()) >> 4) & 7];
        if (entry.name != ident.impl() || entry.depth != depth || entry.type != unlinkedType || !entry.op) {
            entry.op.emplace(JSScope::abstractResolve(m_globalObject.get(), depth, scope, ident, Get, unlinkedType, InitializationMode::NotInitialization));
            entry.name = ident.impl();
            entry.depth = depth;
            entry.type = unlinkedType;
        }
        return *entry.op;
    };

    auto validateModuleFrameSlots = [&](uint64_t firstSlot, uint64_t numberOfSlots) {
        if (moduleProgramExecutable)
            RELEASE_ASSERT(firstSlot + numberOfSlots <= moduleProgramExecutable->moduleEnvironmentSymbolTable()->scopeSize());
    };

    const auto& instructionStream = instructions();
    unsigned bytecodeCost = 0; // m_bytecodeCost, kept in a register while every instruction is walked
    for (const auto& instruction : instructionStream) {
        OpcodeID opcodeID = instruction->opcodeID();
        static_assert(OpcodeIDWidthBySize<JSOpcodeTraits, OpcodeSize::Wide32>::opcodeIDSize == 1);
        // op_iterator_close_check stands in front of every IteratorClose sequence of a for-of or an array pattern and costs next to nothing
        // in any tier. It is not counted: tier-up thresholds and inlining budgets scale with this number, and making every such function
        // look bigger than it did shifts what gets compiled when, for no reason. Counted, JetStream2's Babylon ran 4.2% more instructions
        // with the fork's version of this opcode (one more large FTL compilation).
        if (opcodeID != op_iterator_close_check)
            bytecodeCost += opcodeLengths[opcodeID] + 1;
        switch (opcodeID) {
        LINK(OpGetByVal)
        LINK(OpGetPrivateName)

        LINK(OpGetByIdDirect)
        LINK(OpGetByValWithThis)
        LINK(OpToThis)

        LINK(OpGetById)
        LINK(OpGetLength)
        LINK(OpInstanceof)

        LINK(OpEnumeratorNext)
        LINK(OpEnumeratorInByVal)
        LINK(OpEnumeratorHasOwnProperty)
        LINK(OpEnumeratorGetByVal)

        LINK(OpInByVal)
        LINK(OpPutByVal)
        LINK(OpPutByValDirect)
        LINK(OpEnumeratorPutByVal)
        LINK(OpPutPrivateName)

        LINK(OpSetPrivateBrand)
        LINK(OpCheckPrivateBrand)
        LINK(OpNewRegExpShared)

        LINK(OpNewArray)
        LINK(OpNewArrayWithSize)
        LINK(OpNewArrayBuffer, arrayAllocationProfile)

        LINK(OpNewObject, objectAllocationProfile)

        LINK(OpPutById)
        LINK(OpCreateThis)
        LINK(OpCreatePromise)
        LINK(OpCreateGenerator)

        LINK(OpJneqPtr)
        LINK(OpIteratorCloseCheck)

        LINK(OpCatch)
        LINK(OpProfileControlFlow)

        LINK(OpCall, callLinkInfo)
        LINK(OpTailCall, callLinkInfo)
        LINK(OpCallDirectEval, callLinkInfo)
        LINK(OpConstruct, callLinkInfo)
        LINK(OpSuperConstruct, callLinkInfo)
        LINK(OpIteratorOpen, callLinkInfo)
        LINK(OpIteratorNext, callLinkInfo)
        LINK(OpAsyncIteratorOpen, callLinkInfo)
        LINK(OpAsyncIteratorNext, callLinkInfo)
        LINK(OpCallVarargs, callLinkInfo)
        LINK(OpCallVarargsWithSpread, callLinkInfo)
        LINK(OpTailCallVarargs, callLinkInfo)
        LINK(OpConstructVarargs, callLinkInfo)
        LINK(OpSuperConstructVarargs, callLinkInfo)
        LINK(OpCallIgnoreResult, callLinkInfo)

        case op_new_array_with_species: {
            INITIALIZE_METADATA(OpNewArrayWithSpecies)
            break;
        }

        case op_resolve_scope: {
            INITIALIZE_METADATA(OpResolveScope)

            const Identifier& ident = identifier(bytecode.m_var);
            RELEASE_ASSERT(bytecode.m_resolveType != ResolvedClosureVar);

            ResolveType unlinkedResolveType = bytecode.m_resolveType;
            if (isStaticClosureVarResolveType(unlinkedResolveType)) [[unlikely]] {
                // Only bytecode from an optimized cache image carries these: the variable lives |outerHops| environment
                // records out from this function's scope, so link it as ClosureVar with a pointer walk instead of the
                // name lookups abstractResolve() would do at every level.
                unsigned outerHops = staticClosureVarHops(unlinkedResolveType);
                JSScope* environment = scope;
                for (unsigned i = 0; i < outerHops && environment; ++i)
                    environment = environment->next();
                // The paired get_from_scope already carries the slot, so a scope that does not hold the name here
                // would mean a silently wrong read there: check cheaply and fail hard rather than fall back.
                auto* symbolTableObject = environment ? dynamicDowncast<JSLexicalEnvironment>(environment) : nullptr;
                RELEASE_ASSERT(symbolTableObject && symbolTableObject->symbolTable()->contains(ident.impl()), outerHops, bytecode.m_localScopeDepth);
                metadata.m_resolveType = ClosureVar;
                metadata.m_localScopeDepth = bytecode.m_localScopeDepth + outerHops;
                metadata.m_symbolTable.set(vm, this, symbolTableObject->symbolTable());
#if ENABLE(AOT)
                if (runsCompiledImage)
                    variableResolutions.append(instruction.ptr());
#endif
                if (Options::validateBytecodeOptimizerStaticScopes()) [[unlikely]] {
                    ResolveOp op = JSScope::abstractResolve(m_globalObject.get(), bytecode.m_localScopeDepth, scope, ident, Get, GlobalProperty, InitializationMode::NotInitialization);
                    RELEASE_ASSERT(op.type == ClosureVar, op.type, outerHops);
                    RELEASE_ASSERT(op.depth == metadata.m_localScopeDepth, op.depth, bytecode.m_localScopeDepth, outerHops);
                    RELEASE_ASSERT(op.lexicalEnvironment == environment);
                }
                break;
            }

            const ResolveOp& op = resolveRead(bytecode.m_localScopeDepth, ident, unlinkedResolveType);

            metadata.m_resolveType = op.type;
            metadata.m_localScopeDepth = op.depth;
#if ENABLE(AOT)
            if (runsCompiledImage && (op.type == ClosureVar || op.type == GlobalVar || op.type == GlobalLexicalVar))
                variableResolutions.append(instruction.ptr());
#endif
            if (op.type == ModuleVar)
                metadata.m_moduleImportSlot = op.moduleImportSlot;
            else if (op.lexicalEnvironment)
                metadata.m_symbolTable.set(vm, this, op.lexicalEnvironment->symbolTable());
            else if (JSScope* constantScope = JSScope::constantScopeForCodeBlock(op.type, this)) {
                metadata.m_constantScope.set(vm, this, constantScope);
                if (op.type == GlobalProperty || op.type == GlobalPropertyWithVarInjectionChecks)
                    metadata.m_globalLexicalBindingEpoch = m_globalObject->globalLexicalBindingEpoch();
            } else
                metadata.m_globalObject.clear();
            break;
        }

        case op_get_from_scope: {
            INITIALIZE_METADATA(OpGetFromScope)

            ASSERT(!isInitialization(bytecode.m_getPutInfo.initializationMode()));
            if (bytecode.m_getPutInfo.resolveType() == ResolvedClosureVar) {
                metadata.m_getPutInfo = GetPutInfo(bytecode.m_getPutInfo.resolveMode(), ClosureVar, bytecode.m_getPutInfo.initializationMode(), bytecode.m_getPutInfo.ecmaMode());
                break;
            }
            // Every CodeBlock of an UnlinkedCodeBlock has to link a given get_from_scope the same way as far as
            // ClosureVar vs. LazyClosureVar goes (the baseline JIT's code for either is shared between them). What a
            // statically located variable or a name found in an environment record is does not depend on the CodeBlock;
            // what an import resolves to does, so those are all LazyClosureVar.
            ResolveType closureVarType = Options::useLazyModuleFunctionDeclarations() ? LazyClosureVar : ClosureVar;
            if (bytecode.m_getPutInfo.resolveType() == ResolvedLazyClosureVar) {
                metadata.m_getPutInfo = GetPutInfo(bytecode.m_getPutInfo.resolveMode(), closureVarType, bytecode.m_getPutInfo.initializationMode(), bytecode.m_getPutInfo.ecmaMode());
                break;
            }

            const Identifier& ident = identifier(bytecode.m_var);
            const ResolveOp& op = resolveRead(bytecode.m_localScopeDepth, ident, bytecode.m_getPutInfo.resolveType());

            ResolveType linkedType = op.type;
            if (linkedType == ModuleVar)
                linkedType = closureVarType;
            else if ((linkedType == ClosureVar || linkedType == ClosureVarWithVarInjectionChecks) && op.lexicalEnvironment->type() == ModuleEnvironmentType
                && uncheckedDowncast<JSModuleEnvironment>(op.lexicalEnvironment)->isFunctionDeclarationSlot(ScopeOffset(op.operand)))
                linkedType = makeType(LazyClosureVar, needsVarInjectionChecks(linkedType));
            metadata.m_getPutInfo = GetPutInfo(bytecode.m_getPutInfo.resolveMode(), linkedType, bytecode.m_getPutInfo.initializationMode(), bytecode.m_getPutInfo.ecmaMode());
            if (op.structure)
                metadata.m_structureID.set(vm, this, op.structure);
            metadata.m_operand = op.operand;
            break;
        }

        case op_put_to_scope: {
            INITIALIZE_METADATA(OpPutToScope)

            if (bytecode.m_getPutInfo.resolveType() == ResolvedClosureVar) {
                // Only do watching if the property we're putting to is not anonymous.
                if (bytecode.m_var != UINT_MAX) {
                    SymbolTable* symbolTable = uncheckedDowncast<SymbolTable>(getConstant(bytecode.m_symbolTableOrScopeDepth.symbolTable()));
                    const Identifier& ident = identifier(bytecode.m_var);
                    {
                        ConcurrentJSLocker locker(symbolTable->m_lock);
                        auto iter = symbolTable->find(locker, ident.impl());
                        ASSERT(iter != symbolTable->end(locker));
                        if (bytecode.m_getPutInfo.initializationMode() == InitializationMode::ScopedArgumentInitialization) {
                            ASSERT(bytecode.m_value.isArgument());
                            unsigned argumentIndex = bytecode.m_value.toArgument() - 1;
                            symbolTable->prepareToWatchScopedArgument(iter->value, argumentIndex);
                        } else
                            iter->value.prepareToWatch();
                        metadata.m_watchpointSet = iter->value.watchpointSet();
                    }
                    // Generator and async function bodies can resume on a new CodeBlock after the
                    // original is cleared (e.g. by deleteAllCode). setConstantRegisters gives the new
                    // CodeBlock the clone that the suspended activation's environments were made from
                    // whenever it still describes the scope; when it does not, those environments keep a
                    // SymbolTable that this CodeBlock's puts do not notify. Pre-invalidate here so DFG treats
                    // these captured variables as non-constant, matching ClosureVar semantics.
                    if (metadata.m_watchpointSet
                        && ownerExecutable->isFunctionExecutable()
                        && isGeneratorOrAsyncFunctionBodyParseMode(uncheckedDowncast<FunctionExecutable>(ownerExecutable)->parseMode())) {
                        metadata.m_watchpointSet->invalidate(vm, PutToScopeFireDetail(this, ident));
                    }
                } else
                    metadata.m_watchpointSet = nullptr;
                break;
            }

            const Identifier& ident = identifier(bytecode.m_var);
            metadata.m_watchpointSet = nullptr;
            ResolveOp op = JSScope::abstractResolve(m_globalObject.get(), bytecode.m_symbolTableOrScopeDepth.scopeDepth(), scope, ident, Put, bytecode.m_getPutInfo.resolveType(), bytecode.m_getPutInfo.initializationMode());

            metadata.m_getPutInfo = GetPutInfo(bytecode.m_getPutInfo.resolveMode(), op.type, bytecode.m_getPutInfo.initializationMode(), bytecode.m_getPutInfo.ecmaMode());
            if (op.type == GlobalVar || op.type == GlobalVarWithVarInjectionChecks || op.type == GlobalLexicalVar || op.type == GlobalLexicalVarWithVarInjectionChecks)
                metadata.m_watchpointSet = op.watchpointSet;
            else if (op.type == ClosureVar || op.type == ClosureVarWithVarInjectionChecks) {
                if (op.watchpointSet)
                    op.watchpointSet->invalidate(vm, PutToScopeFireDetail(this, ident));
            } else if (op.structure)
                metadata.m_structureID.set(vm, this, op.structure);
            metadata.m_operand = op.operand;
            break;
        }

        case op_profile_type: {
            RELEASE_ASSERT(m_unlinkedCode->wasCompiledWithTypeProfilerOpcodes());

            INITIALIZE_METADATA(OpProfileType)

            size_t instructionOffset = instruction.offset() + instruction->size() - 1;
            unsigned divotStart, divotEnd;
            GlobalVariableID globalVariableID = 0;
            RefPtr<TypeSet> globalTypeSet;
            bool shouldAnalyze = m_unlinkedCode->typeProfilerExpressionInfoForBytecodeOffset(instructionOffset, divotStart, divotEnd);
            SymbolTable* symbolTable = nullptr;

            switch (bytecode.m_flag) {
            case ProfileTypeBytecodeClosureVar: {
                const Identifier& ident = identifier(bytecode.m_identifier);
                unsigned localScopeDepth = bytecode.m_symbolTableOrScopeDepth.scopeDepth();
                // Even though type profiling may be profiling either a Get or a Put, we can always claim a Get because
                // we're abstractly "read"ing from a JSScope.
                ResolveOp op = JSScope::abstractResolve(m_globalObject.get(), localScopeDepth, scope, ident, Get, bytecode.m_resolveType, InitializationMode::NotInitialization);

                if (op.type == ClosureVar || op.type == ModuleVar)
                    symbolTable = op.lexicalEnvironment->symbolTable();
                else if (op.type == GlobalVar)
                    symbolTable = m_globalObject.get()->symbolTable();

                UniquedStringImpl* impl = (op.type == ModuleVar) ? op.importedName.get() : ident.impl();
                if (symbolTable) {
                    ConcurrentJSLocker locker(symbolTable->m_lock);
                    // If our parent scope was created while profiling was disabled, it will not have prepared for profiling yet.
                    symbolTable->prepareForTypeProfiling(locker);
                    globalVariableID = symbolTable->uniqueIDForVariable(locker, impl, vm);
                    globalTypeSet = symbolTable->globalTypeSetForVariable(locker, impl, vm);
                } else
                    globalVariableID = TypeProfilerNoGlobalIDExists;

                break;
            }
            case ProfileTypeBytecodeLocallyResolved: {
                SymbolTable* symbolTable = uncheckedDowncast<SymbolTable>(getConstant(bytecode.m_symbolTableOrScopeDepth.symbolTable()));
                const Identifier& ident = identifier(bytecode.m_identifier);
                ConcurrentJSLocker locker(symbolTable->m_lock);
                // If our parent scope was created while profiling was disabled, it will not have prepared for profiling yet.
                globalVariableID = symbolTable->uniqueIDForVariable(locker, ident.impl(), vm);
                globalTypeSet = symbolTable->globalTypeSetForVariable(locker, ident.impl(), vm);

                break;
            }
            case ProfileTypeBytecodeDoesNotHaveGlobalID: 
            case ProfileTypeBytecodeFunctionArgument: {
                globalVariableID = TypeProfilerNoGlobalIDExists;
                break;
            }
            case ProfileTypeBytecodeFunctionReturnStatement: {
                RELEASE_ASSERT(ownerExecutable->isFunctionExecutable());
                globalTypeSet = uncheckedDowncast<FunctionExecutable>(ownerExecutable)->returnStatementTypeSet();
                globalVariableID = TypeProfilerReturnStatement;
                if (!shouldAnalyze) {
                    // Because a return statement can be added implicitly to return undefined at the end of a function,
                    // and these nodes don't emit expression ranges because they aren't in the actual source text of
                    // the user's program, give the type profiler some range to identify these return statements.
                    // Currently, the text offset that is used as identification is "f" in the function keyword
                    // and is stored on TypeLocation's m_divotForFunctionOffsetIfReturnStatement member variable.
                    divotStart = divotEnd = ownerExecutable->typeProfilingStartOffset();
                    shouldAnalyze = true;
                }
                break;
            }
            }

            std::pair<TypeLocation*, bool> locationPair = vm.typeProfiler()->typeLocationCache()->getTypeLocation(globalVariableID,
                ownerExecutable->sourceID(), divotStart, divotEnd, WTF::move(globalTypeSet), &vm);
            TypeLocation* location = locationPair.first;
            bool isNewLocation = locationPair.second;

            if (bytecode.m_flag == ProfileTypeBytecodeFunctionReturnStatement)
                location->m_divotForFunctionOffsetIfReturnStatement = ownerExecutable->typeProfilingStartOffset();

            if (shouldAnalyze && isNewLocation)
                vm.typeProfiler()->insertNewLocation(location);

            metadata.m_typeLocation = location;
            break;
        }

        case op_debug: {
            if (instruction->as<OpDebug>().m_debugHookType == DidReachDebuggerStatement)
                m_hasDebuggerStatement = true;
            break;
        }

        case op_create_rest: {
            int numberOfArgumentsToSkip = instruction->as<OpCreateRest>().m_numParametersToSkip;
            ASSERT_UNUSED(numberOfArgumentsToSkip, numberOfArgumentsToSkip >= 0);
            // This is used when rematerializing the rest parameter during OSR exit in the FTL JIT.");
            m_numberOfArgumentsToSkip = numberOfArgumentsToSkip;
            break;
        }

        case op_save_generator_locals: {
            auto bytecode = instruction->as<OpSaveGeneratorLocals>();
            validateModuleFrameSlots(bytecode.m_firstSlot, bytecode.m_numberOfSlots);
            bytecodeCost += bytecode.m_numberOfSlots * (opcodeLengths[op_put_to_scope] + 1) - (opcodeLengths[op_save_generator_locals] + 1);
            break;
        }

        case op_restore_generator_locals: {
            auto bytecode = instruction->as<OpRestoreGeneratorLocals>();
            size_t liveLocals = bitVector(bytecode.m_liveLocals).bitCount();
            validateModuleFrameSlots(bytecode.m_firstSlot, liveLocals);
            bytecodeCost += liveLocals * (opcodeLengths[op_get_from_scope] + 1) - (opcodeLengths[op_restore_generator_locals] + 1);
            break;
        }

        default:
            break;
        }
    }
    m_bytecodeCost = bytecodeCost;

#undef CASE
#undef INITIALIZE_METADATA
#undef LINK_FIELD
#undef LINK

#if ENABLE(AOT)
    if (!variableResolutions.isEmpty())
        AOT::Interpreter::fuseVariableReads(*this, variableResolutions.span());
#endif

    if (m_unlinkedCode->wasCompiledWithControlFlowProfilerOpcodes())
        insertBasicBlockBoundariesForControlFlowProfiler();

    if (Options::dumpGeneratedBytecodes())
        dumpBytecode();

    if (m_metadata)
        vm.heap.reportExtraMemoryAllocated(this, m_metadata->sizeInBytesForGC());

    initializeTemplateObjects(topLevelExecutable, templateObjectIndices);
    RETURN_IF_EXCEPTION(throwScope, false);
    return true;
}

// ---- Lazy FunctionExecutables (Options::useLazyFunctionExecutables()) ----------------------------------------------

// A module's heap-allocated function declarations got their FunctionExecutable when the module environment was created
// (moduleDeclarationInstantiation) and no new_func names them, so their entries stay null for good (the eager path
// takes them from the ModuleProgramExecutable, which owns them).
unsigned CodeBlock::firstLazilyMaterializedFunctionDecl() const
{
    if (auto* unlinkedModuleProgramCodeBlock = dynamicDowncast<UnlinkedModuleProgramCodeBlock>(m_unlinkedCode.get()))
        return unlinkedModuleProgramCodeBlock->numberOfHeapAllocatedFunctionDecls();
    return 0;
}

// Every function expression of this block but a module's shared ones is linked here, when the block is made or when
// new_func_exp first runs for it, and so is a declaration that new_func first runs for. (The declarations that are
// linked with the block are linked there: no declaration is the body of a generator.)
static FunctionExecutable* linkFunctionExecutable(CodeBlock& codeBlock, UnlinkedFunctionExecutable* unlinkedExecutable)
{
    ScriptExecutable* ownerExecutable = codeBlock.ownerExecutable();
    FunctionExecutable* executable = unlinkedExecutable->link(codeBlock.vm(), ownerExecutable->topLevelExecutable(), ownerExecutable->source(), codeBlock.globalObject(), std::nullopt, NoIntrinsic, ownerExecutable->isInsideOrdinaryFunction());
    // This wrapper sizes its generator objects for the body generated in the wrapper's mode.
    if (isGeneratorOrAsyncFunctionBodyParseMode(unlinkedExecutable->parseMode()))
        executable->pinCodeGenerationModeForGeneratorBody(codeBlock.unlinkedCodeBlock()->codeGenerationMode());
    return executable;
}

FunctionExecutable* CodeBlock::materializeFunctionExecutable(WriteBarrier<FunctionExecutable>& slot, UnlinkedFunctionExecutable* unlinkedExecutable)
{
    ASSERT(!slot && m_numberOfUnmaterializedFunctionExecutables);
    RELEASE_ASSERT(!isCompilationThread()); // compiler threads only see blocks prepareLazyStateForConcurrentCompilation() completed
    VM& vm = this->vm();
    FunctionExecutable* executable = linkFunctionExecutable(*this, unlinkedExecutable);
    slot.set(vm, this, executable);
    m_numberOfUnmaterializedFunctionExecutables--;
    return executable;
}

FunctionExecutable* CodeBlock::linkFunctionExpr(unsigned index, UnlinkedFunctionExecutable* unlinkedExecutable)
{
    ScriptExecutable* ownerExecutable = this->ownerExecutable();
    if (codeType() == ModuleCode && Options::useSharedModuleFunctionExpressionExecutables()) {
        // No function expression of module code is the body of a generator or of an async function: a wrapper has its body.
        ASSERT(!isGeneratorOrAsyncFunctionBodyParseMode(unlinkedExecutable->parseMode()));
        return uncheckedDowncast<ModuleProgramExecutable>(ownerExecutable)->functionExpression(vm(), globalObject(), index, m_functionExprs.size(), unlinkedExecutable);
    }
    return linkFunctionExecutable(*this, unlinkedExecutable);
}

FunctionExecutable* CodeBlock::materializeFunctionDeclSlow(unsigned index)
{
    ASSERT(index >= firstLazilyMaterializedFunctionDecl());
    return materializeFunctionExecutable(m_functionDecls[index], m_unlinkedCode->functionDecl(index));
}

FunctionExecutable* CodeBlock::materializeFunctionExprSlow(unsigned index)
{
    if (codeType() == ModuleCode && Options::useSharedModuleFunctionExpressionExecutables()) {
        ASSERT(!m_functionExprs[index] && m_numberOfUnmaterializedFunctionExecutables);
        RELEASE_ASSERT(!isCompilationThread());
        FunctionExecutable* executable = linkFunctionExpr(index, m_unlinkedCode->functionExpr(index));
        m_functionExprs[index].set(vm(), this, executable);
        m_numberOfUnmaterializedFunctionExecutables--;
        return executable;
    }
    return materializeFunctionExecutable(m_functionExprs[index], m_unlinkedCode->functionExpr(index));
}

void CodeBlock::ensureFunctionExecutablesMaterialized()
{
    if (!m_numberOfUnmaterializedFunctionExecutables) [[likely]]
        return;
    for (unsigned i = firstLazilyMaterializedFunctionDecl(); i < m_functionDecls.size(); ++i)
        functionDecl(i);
    for (unsigned i = 0; i < m_functionExprs.size(); ++i)
        functionExpr(i);
    ASSERT(!m_numberOfUnmaterializedFunctionExecutables);
}

// ---- end lazy FunctionExecutables -----------------------------------------------------------------------------------

LazyCallLinkInfo& CodeBlock::lazyCallLinkInfoAt(const JSInstruction* instruction)
{
    switch (instruction->opcodeID()) {
#define CASE(__op) \
    case __op::opcodeID: \
        return instruction->as<__op>().metadata(this).m_callLinkInfo;

    FOR_EACH_OPCODE_WITH_LAZY_CALL_LINK_INFO(CASE)

#undef CASE
    default:
        RELEASE_ASSERT_NOT_REACHED();
    }
}

DataOnlyCallLinkInfo& CodeBlock::ensureCallLinkInfoAt(const JSInstruction* instruction)
{
    return lazyCallLinkInfoAt(instruction).ensure(vm(), this, CallLinkInfo::callTypeFor(instruction->opcodeID()), CodeOrigin { BytecodeIndex(bytecodeOffset(instruction)) });
}

DataOnlyCallLinkInfo* CodeBlock::callLinkInfoIfExistsAt(BytecodeIndex bytecodeIndex)
{
    if (!JITCode::couldBeInterpreted(jitType()) || !m_metadata)
        return nullptr;
    const JSInstruction* instruction = instructionAt(bytecodeIndex);
    switch (instruction->opcodeID()) {
#define CASE(__op) \
    case __op::opcodeID: \
        return instruction->as<__op>().metadata(this).m_callLinkInfo.get();

    FOR_EACH_OPCODE_WITH_LAZY_CALL_LINK_INFO(CASE)

#undef CASE
    default:
        return nullptr;
    }
}

#if ENABLE(JIT)
void CodeBlock::setBaselineJITData(std::unique_ptr<BaselineJITData>&& jitData)
{
    ASSERT(!m_jitData);
    WTF::storeStoreFence(); // m_jitData is accessed from concurrent GC threads.
    m_jitData = jitData.release();
    checker().set(CrashChecker::BaselineJITData, checker().hash(this, m_jitData));
    auto* baselineJITData = std::bit_cast<BaselineJITData*>(m_jitData);
    checker().set(CrashChecker::PropertyInlineCacheCount, checker().hash(this, baselineJITData->propertyInlineCaches().size()));
}

static Vector<BaselineJITCode::LinkedImport, 16> linkedImportsOf(CodeBlock& codeBlock)
{
    Vector<BaselineJITCode::LinkedImport, 16> imports;
    if (MetadataTable* table = codeBlock.metadataTable()) {
        unsigned metadataID = 0;
        table->forEach<OpResolveScope>([&](auto& metadata) {
            if (metadata.m_resolveType == ModuleVar)
                imports.append({ metadataID, metadata.m_localScopeDepth, metadata.m_moduleImportSlot });
            ++metadataID;
        });
    }
    return imports;
}

RefPtr<BaselineJITCode> CodeBlock::sharedBaselineCode()
{
    RefPtr jitCode = unlinkedCodeBlock()->m_unlinkedBaselineCode;
    if (!jitCode || !std::ranges::equal(jitCode->m_linkedImports, linkedImportsOf(*this)))
        return nullptr;
    return jitCode;
}

NEVER_INLINE void CodeBlock::setupWithUnlinkedBaselineCode(Ref<BaselineJITCode> jitCode)
{
    JSC_REMOVABLE_DEFINITION(JIT, &CodeBlock::setupWithUnlinkedBaselineCode);
    prepareLazyStateForConcurrentCompilation(); // shared baseline code can be installed on a block that only ever ran in the LLInt
    setJITCode(jitCode.copyRef());

    {
        const auto& jitCodeMap = this->jitCodeMap();
        for (size_t i = 0; i < numberOfExceptionHandlers(); ++i) {
            HandlerInfo& handler = exceptionHandler(i);
            // FIXME: <rdar://problem/39433318>.
            handler.nativeCode = jitCodeMap.find(BytecodeIndex(handler.target)).retagged<ExceptionHandlerPtrTag>();
        }
    }

    {
        ASSERT(!m_jitData);
        auto baselineJITData = BaselineJITData::create(jitCode->m_unlinkedPropertyInlineCaches.size(), jitCode->m_constantPool.size(), this);

        for (unsigned index = 0; index < jitCode->m_unlinkedPropertyInlineCaches.size(); ++index) {
            BaselineUnlinkedPropertyInlineCache& unlinkedPropertyCache = jitCode->m_unlinkedPropertyInlineCaches[index];
            auto& propertyCache = baselineJITData->propertyCache(index);
            propertyCache.initializeFromUnlinkedPropertyInlineCache(vm(), this, unlinkedPropertyCache);
        }

        for (size_t i = 0; i < jitCode->m_constantPool.size(); ++i) {
            auto entry = jitCode->m_constantPool.at(i);
            switch (entry.type()) {
            case JITConstantPool::Type::FunctionDecl: {
                unsigned index = std::bit_cast<uintptr_t>(entry.pointer());
                baselineJITData->trailingSpan()[i] = functionDecl(index);
                break;
            }
            case JITConstantPool::Type::FunctionExpr: {
                unsigned index = std::bit_cast<uintptr_t>(entry.pointer());
                baselineJITData->trailingSpan()[i] = functionExpr(index);
                break;
            }
            }
        }
        setBaselineJITData(WTF::move(baselineJITData));
#if USE(BUN_JSC_ADDITIONS)
        m_previousCounter = static_cast<BaselineJITData*>(m_jitData)->executeCounter().count();
#endif

        // Set optimization thresholds only after instructions is initialized and JITData is initialized, since these
        // rely on the instruction count (and are in theory permitted to also inspect the instruction stream to more accurate assess the cost of tier-up).
        // And the data is stored in JITData.
        optimizeAfterWarmUp();
    }

    if (jitCode->m_isShareable && !unlinkedCodeBlock()->m_unlinkedBaselineCode && Options::useBaselineJITCodeSharing()) {
        jitCode->m_linkedImports = linkedImportsOf(*this);
        unlinkedCodeBlock()->m_unlinkedBaselineCode = WTF::move(jitCode);
    }
}

template<typename JITData>
static NEVER_INLINE void destroyJITData(JITData* jitData)
{
    delete jitData;
}
#endif // ENABLE(JIT)

CodeBlock::~CodeBlock()
{
    auto& cc = checker();
    if (cc.isEnabled) {
        RELEASE_ASSERT(cc.get(CrashChecker::This) == cc.hash(this),
            CrashChecker::This, cc.value(), cc.hash(this), this);
        RELEASE_ASSERT(!cc.get(CrashChecker::Destructed),
            CrashChecker::Destructed, cc.value(), cc.hash(this), this);
        RELEASE_ASSERT(cc.get(CrashChecker::Metadata) == cc.hash(this, m_metadata.get()),
            CrashChecker::Metadata, cc.value(), cc.hash(this, m_metadata.get()), this, m_metadata.get());
    }

    VM& vm = *m_vm;

#if ENABLE(JIT) && USE(BUN_JSC_ADDITIONS)
    if (jitType() == JITType::BaselineJIT)
        static_cast<BaselineJITCode*>(m_jitCode.get())->m_ownerWentAwayAt = vm.heap.lastGCBoundaryTime();
#endif

    if (JITCode::isBaselineCode(jitType())) {
#if ENABLE(JIT)
        if (cc.isEnabled && m_jitData) {
            RELEASE_ASSERT(cc.get(CrashChecker::BaselineJITData) == cc.hash(this, m_jitData),
                CrashChecker::BaselineJITData, cc.value(), cc.hash(this, m_jitData), this, m_jitData);
            auto propertyCacheCount = std::bit_cast<BaselineJITData*>(m_jitData)->propertyInlineCaches().size();
            RELEASE_ASSERT(cc.get(CrashChecker::PropertyInlineCacheCount) == cc.hash(this, propertyCacheCount),
                CrashChecker::PropertyInlineCacheCount, cc.value(),
                cc.hash(this, propertyCacheCount), this, m_jitData, propertyCacheCount);
            RELEASE_ASSERT(!cc.get(CrashChecker::DFGJITData),
                CrashChecker::DFGJITData, cc.value(), cc.hash(this, m_jitData), this, m_jitData);
        }
#endif
        if (m_metadata) {
            m_metadata->forEach<OpCatch>([&](auto& metadata) {
                if (metadata.m_buffer)
                    ValueProfileAndVirtualRegisterBuffer::destroy(std::exchange(metadata.m_buffer, nullptr));
            });
        }
    }

#if ENABLE(DFG_JIT)
    // The JITCode (and its corresponding DFG::CommonData) may outlive the CodeBlock by
    // a short amount of time after the CodeBlock is destructed. For example, the
    // Interpreter::execute methods will ref JITCode before invoking it. This can
    // result in the JITCode having a non-zero refCount when its owner CodeBlock is
    // destructed.
    //
    // Hence, we cannot rely on DFG::CommonData destruction to clear these now invalid
    // watchpoints in a timely manner. We'll ensure they are cleared here eagerly.
    //
    // We only need to do this for a DFG/FTL CodeBlock because only these will have a
    // DFG:CommonData. Hence, the LLInt and Baseline will not have any of these watchpoints.
    //
    // Note also that the LLIntPrototypeLoadAdaptiveStructureWatchpoint is also related
    // to the CodeBlock. However, its lifecycle is tied directly to the CodeBlock, and
    // will be automatically cleared when the CodeBlock destructs.

    if (JSC::JITCode::isOptimizingJIT(jitType())) {
        jitCode()->dfgCommon()->clearWatchpoints();
        jitCode()->dfgCommon()->clearDirectCallLinkInfos();
    }
#endif

    if (vm.m_perBytecodeProfiler) [[unlikely]]
        vm.m_perBytecodeProfiler->notifyDestruction(this);

    if (!vm.heap.isShuttingDown()) [[likely]] {
        // FIXME: This check should really not be necessary, see https://webkit.org/b/272787
        ASSERT(!m_metadata || m_metadata->unlinkedMetadata());
        if (m_metadata && !m_metadata->isDestroyed()) {
            auto unlinkedMetadata = m_metadata->unlinkedMetadata();
            if (unlinkedMetadata->didOptimize() == TriState::Indeterminate)
                unlinkedMetadata->setDidOptimize(TriState::False);
        }
    }

#if ENABLE(VERBOSE_VALUE_PROFILE)
    dumpValueProfiles();
#endif

    // We may be destroyed before any CodeBlocks that refer to us are destroyed.
    // Consider that two CodeBlocks become unreachable at the same time. There
    // is no guarantee about the order in which the CodeBlocks are destroyed.
    // So, if we don't remove incoming calls, and get destroyed before the
    // CodeBlock(s) that have calls into us, then the CallLinkInfo vector's
    // destructor will try to remove nodes from our (no longer valid) linked list.
    // Any remaining incoming DirectCallLinkInfo belongs to dead code, so detach it
    // without repatching machine code.
IGNORE_GCC_WARNINGS_BEGIN("dangling-pointer")
    SentinelLinkedList<CallLinkInfoBase, BasicRawSentinelNode<CallLinkInfoBase>> toBeRemoved;
    toBeRemoved.takeFrom(m_incomingCalls);
    while (!toBeRemoved.isEmpty()) {
        auto& callLinkInfo = *toBeRemoved.begin();
#if ENABLE(JIT)
        if (callLinkInfo.callSiteType() == CallLinkInfoBase::CallSiteType::DirectCall) {
            static_cast<DirectCallLinkInfo&>(callLinkInfo).unlinkWithoutRepatching();
            continue;
        }
#endif
        callLinkInfo.unlinkOrUpgrade(vm, this, nullptr);
    }
IGNORE_GCC_WARNINGS_END
    
    // Note that our outgoing calls will be removed from other CodeBlocks'
    // m_incomingCalls linked lists through the execution of the ~CallLinkInfo
    // destructors.

#if ENABLE(JIT)
    if (cc.isEnabled && m_jitData) {
        if (JSC::JITCode::isOptimizingJIT(jitType())) {
            RELEASE_ASSERT(cc.get(CrashChecker::DFGJITData) == cc.hash(this, m_jitData),
                CrashChecker::DFGJITData, cc.value(), cc.hash(this, m_jitData), this, m_jitData);
            RELEASE_ASSERT(!cc.get(CrashChecker::BaselineJITData),
                CrashChecker::BaselineJITData, cc.value(), cc.hash(this, m_jitData), this, m_jitData);
        } else {
            RELEASE_ASSERT(cc.get(CrashChecker::BaselineJITData) == cc.hash(this, m_jitData),
                CrashChecker::BaselineJITData, cc.value(), cc.hash(this, m_jitData), this, m_jitData);
            auto propertyCacheCount = std::bit_cast<BaselineJITData*>(m_jitData)->propertyInlineCaches().size();
            RELEASE_ASSERT(cc.get(CrashChecker::PropertyInlineCacheCount) == cc.hash(this, propertyCacheCount),
                CrashChecker::PropertyInlineCacheCount, cc.value(), cc.hash(this, propertyCacheCount), this, m_jitData, propertyCacheCount);
        }
    }
    forEachPropertyInlineCache([&](PropertyInlineCache& propertyCache) {
        propertyCache.aboutToDie();
        propertyCache.deref();
        return IterationStatus::Continue;
    });
    if (JSC::JITCode::isOptimizingJIT(jitType())) {
#if ENABLE(DFG_JIT)
        if (auto* jitData = dfgJITData()) {
            m_jitData = nullptr;
            callRemovable<RemovableFeature::JIT, RemovedFeatureStub::Abort, destroyJITData<DFG::JITData>>(jitData);
        }
#endif
    } else {
        if (auto* jitData = baselineJITData()) {
            m_jitData = nullptr;
            callRemovable<RemovableFeature::JIT, RemovedFeatureStub::Abort, destroyJITData<BaselineJITData>>(jitData);
        }
    }
#endif // ENABLE(JIT)
    if (cc.isEnabled) {
        if (!m_llintGetByIdWatchpointMap.isEmpty()) {
            // Do some spot checks.
            auto iterator = m_llintGetByIdWatchpointMap.begin();
            FixedVector<LLIntPrototypeLoadAdaptiveStructureWatchpoint>& watchpoints = iterator.get()->value;
            auto numberOfWatchpoints = watchpoints.size();
            RELEASE_ASSERT(numberOfWatchpoints);

            auto checkWatchpointLink = [&] (auto& watchpoint, unsigned index) {
                if (!watchpoint.isOnList())
                    return;
                auto* prev = watchpoint.prev();
                auto* next = watchpoint.next();
                if (!Integrity::isSanePointer(prev) || !Integrity::isSanePointer(next)) [[unlikely]] {
                    uintptr_t status = 0;
                    if (Integrity::isSanePointer(prev))
                        status |= 0x5;
                    if (Integrity::isSanePointer(next))
                        status |= 0xa << 4;
                    CrashChecker actual;
                    actual.set(CrashChecker::This, actual.hash(this));
                    actual.set(CrashChecker::Metadata, actual.hash(this, m_metadata.get()));
                    if (JITCode::isOptimizingJIT(jitType()))
                        status |= 0xc << 8; // We expect this path to never be taken because this path is only for LLint.
                    else if (JITCode::isBaselineCode(jitType()))
                        status |= 0xb << 8;
                    if (cc.get(CrashChecker::Destructed))
                        status |= 0xd << 12;
#if ENABLE(JIT)
                    status |= std::bit_cast<uintptr_t>(m_jitData) << 16;
#endif

                    RELEASE_ASSERT(Integrity::isSanePointer(prev) && Integrity::isSanePointer(next),
                        status, index, numberOfWatchpoints, prev, next, &watchpoints, cc.value());
                }
            };
            checkWatchpointLink(watchpoints.first(), 0);
            if (numberOfWatchpoints > 1) {
                checkWatchpointLink(watchpoints.last(), numberOfWatchpoints - 1);
                if (numberOfWatchpoints > 2) {
                    size_t mid = numberOfWatchpoints / 2;
                    checkWatchpointLink(watchpoints.at(mid), mid);
                }
            }

            m_llintGetByIdWatchpointMap.clear();
        }
        cc.set(CrashChecker::Destructed, 0xdd);
    }
}

bool CodeBlock::isConstantOwnedByUnlinkedCodeBlock(VirtualRegister reg) const
{
    // This needs to correspond to what we do inside setConstantRegisters.
    switch (unlinkedCodeBlock()->constantSourceCodeRepresentation(reg)) {
    case SourceCodeRepresentation::Integer:
    case SourceCodeRepresentation::Double:
        return true;
    case SourceCodeRepresentation::Other: {
        JSValue value = unlinkedCodeBlock()->getConstant(reg);
        if (!value || !value.isCell())
            return true;
        JSCell* cell = value.asCell();
        if (cell->inherits<SymbolTable>() || cell->inherits<JSTemplateObjectDescriptor>())
            return false;
        return true;
    }
    case SourceCodeRepresentation::LinkTimeConstant:
        return false;
    default:
        RELEASE_ASSERT_NOT_REACHED();
    }
}

Vector<unsigned> CodeBlock::setConstantRegisters(const FixedVector<WriteBarrier<Unknown>>& constants, const FixedVector<SourceCodeRepresentation>& constantsSourceCodeRepresentation)
{
    VM& vm = *m_vm;
    JSGlobalObject* globalObject = m_globalObject.get();

    Vector<unsigned> templateObjectIndices;

    ASSERT(constants.size() == constantsSourceCodeRepresentation.size());
    size_t count = constants.size();
    {
        ConcurrentJSLocker locker(m_lock);
        m_constantRegisters.resizeToFit(count);
    }
    // The module environment's SymbolTable was cloned (and prepared for type profiling) when the ModuleProgramExecutable
    // was created and the constructor stores that clone over this register afterwards; cloning it again here only hands
    // symbolTableCache a dead table.
    size_t moduleEnvironmentSymbolTableIndex = notFound;
#if USE(BUN_JSC_ADDITIONS)
    if (auto* unlinkedModuleProgramCodeBlock = dynamicDowncast<UnlinkedModuleProgramCodeBlock>(m_unlinkedCode.get()))
        moduleEnvironmentSymbolTableIndex = VirtualRegister(unlinkedModuleProgramCodeBlock->moduleEnvironmentSymbolTableConstantRegisterOffset()).toConstantIndex();
#endif
    // An activation of a generator, an async function or a module body can outlive this code: while it is suspended its
    // CodeBlock can be jettisoned and the unlinked code it was linked from thrown away, and it then resumes in a CodeBlock
    // linked from code that was generated or decoded again, whose SymbolTable constants are new objects. The environments
    // it made before came from the clones of the old ones, and closures over those are compiled against those clones'
    // inferences (DFG::ByteCodeParser folds a closure's scope under SymbolTable::singleton()), so the environments it
    // makes from here on have to come from the same clones, or nothing would ever tell that code about them.
    JSCell* resumableCodeOwner = nullptr;
    if (m_unlinkedCode->codeType() == ModuleCode) {
        if (uncheckedDowncast<ModuleProgramExecutable>(ownerExecutable())->isAsync())
            resumableCodeOwner = ownerExecutable();
    } else if (m_unlinkedCode->codeType() == FunctionCode && isGeneratorOrAsyncFunctionBodyParseMode(m_unlinkedCode->parseMode()))
        resumableCodeOwner = uncheckedDowncast<FunctionExecutable>(ownerExecutable())->unlinkedExecutable();

    for (size_t i = 0; i < count; i++) {
        JSValue constant = constants[i].get();
        SourceCodeRepresentation representation = constantsSourceCodeRepresentation[i];
        switch (representation) {
        case SourceCodeRepresentation::LinkTimeConstant:
            constant = globalObject->linkTimeConstant(static_cast<LinkTimeConstant>(constant.asInt32AsAnyInt()));
            ASSERT(constant.isCell()); // Unlinked Baseline JIT requires this.
            break;
        case SourceCodeRepresentation::Other:
        case SourceCodeRepresentation::Integer:
        case SourceCodeRepresentation::Double:
            if (!constant.isEmpty()) {
                if (constant.isCell()) {
                    JSCell* cell = constant.asCell();
                    if (SymbolTable* symbolTable = dynamicDowncast<SymbolTable>(cell)) {
                        if (m_unlinkedCode->wasCompiledWithTypeProfilerOpcodes()) {
                            ConcurrentJSLocker locker(symbolTable->m_lock);
                            symbolTable->prepareForTypeProfiling(locker);
                        }
                        if (i == moduleEnvironmentSymbolTableIndex)
                            break;

                        // We have to make sure to use a single code block for constant watchpointing.
                        // If we didn't then we could jettison a compilation because that constant changed
                        // but invalidate the clone. Then the next compilation would see the original
                        // watchpoint intact and assume the value is still the original constant.
                        //
                        // For non-builtin code, link the clone's singleton watchpoint to the master
                        // SymbolTable held inside the UnlinkedCodeBlock so that all per-realm clones
                        // share one InferredValue. This avoids re-firing the singleton watchpoint
                        // independently in every realm (e.g. on navigation) for the same code.
                        auto propagateCloneInvalidationToOriginal = m_unlinkedCode->isBuiltinFunction() ? SymbolTable::PropagateCloneInvalidationToOriginal::No : SymbolTable::PropagateCloneInvalidationToOriginal::Yes;
                        SymbolTable* clone = nullptr;
                        if (resumableCodeOwner) {
                            // Found by whose code this is, not by the constant, which is another object by now if the
                            // code was generated again.
                            JSGlobalObject::ResumableCodeSymbolTableKey key { resumableCodeOwner, static_cast<unsigned>(i) };
                            // The scope has older environments if an older clone is still around: a new clone must not
                            // take the first one made from it for the only one there is.
                            bool scopeHasOlderEnvironments = false;
                            clone = globalObject->resumableCodeSymbolTableClones().get(key);
                            if (clone && clone->clonedFrom() != symbolTable) {
                                if (clone->isCloneOfScopePartOf(*symbolTable))
                                    clone->adoptOriginal(vm, *symbolTable);
                                else {
                                    clone->invalidateInferencesOfAbandonedClone(vm);
                                    scopeHasOlderEnvironments = true;
                                    clone = nullptr;
                                }
                            }
                            if (!clone) {
                                clone = symbolTable->cloneScopePart(vm, propagateCloneInvalidationToOriginal);
                                if (scopeHasOlderEnvironments)
                                    clone->singleton().invalidate(vm, StringFireDetail("The scope has environments that were made from another SymbolTable"));
                                globalObject->resumableCodeSymbolTableClones().set(key, clone);
                            }
                        } else {
                            clone = globalObject->symbolTableCache().get(symbolTable);
                            if (!clone) {
                                clone = symbolTable->cloneScopePart(vm, propagateCloneInvalidationToOriginal);
                                globalObject->symbolTableCache().set(symbolTable, clone);
                            }
                        }
                        if (wasCompiledWithDebuggingOpcodes())
                            clone->collectDebuggerInfo(this);

                        constant = clone;
                    } else if (is<JSTemplateObjectDescriptor>(cell))
                        templateObjectIndices.append(i);
                }
            }
            break;
        }
        m_constantRegisters[i].set(vm, this, constant);
    }

    return templateObjectIndices;
}

void CodeBlock::initializeTemplateObjects(ScriptExecutable* topLevelExecutable, const Vector<unsigned>& templateObjectIndices)
{
    auto scope = DECLARE_THROW_SCOPE(vm());
    for (unsigned i : templateObjectIndices) {
        auto* descriptor = uncheckedDowncast<JSTemplateObjectDescriptor>(m_constantRegisters[i].get());
        auto* templateObject = topLevelExecutable->createTemplateObject(globalObject(), descriptor);
        RETURN_IF_EXCEPTION(scope, void());
        m_constantRegisters[i].set(vm(), this, templateObject);
    }
}

void CodeBlock::setAlternative(VM& vm, CodeBlock* alternative)
{
    RELEASE_ASSERT(alternative);
    RELEASE_ASSERT(alternative->jitCode());
    ASSERT(JITCode::isBaselineCode(alternative->jitType()) || alternative->jitType() == JITType::None);
    m_alternative.set(vm, this, alternative);
}

void CodeBlock::setNumParameters(unsigned newValue, bool allocateArgumentValueProfiles)
{
    m_numParameters = newValue;
    m_argumentValueProfiles = FixedVector<ArgumentValueProfile>((Options::useJIT() && allocateArgumentValueProfiles) ? newValue : 0);
}

CodeBlock* CodeBlock::specialOSREntryBlockOrNull()
{
#if ENABLE(FTL_JIT)
    if (jitType() != JITType::DFGJIT)
        return nullptr;
    auto* jitCode = m_jitCode->dfg();
    return jitCode->osrEntryBlock();
#else // ENABLE(FTL_JIT)
    return 0;
#endif // ENABLE(FTL_JIT)
}

size_t CodeBlock::estimatedSize(JSCell* cell, VM& vm)
{
    CodeBlock* thisObject = uncheckedDowncast<CodeBlock>(cell);
    size_t extraMemoryAllocated = 0;
    if (thisObject->m_metadata)
        extraMemoryAllocated += thisObject->m_metadata->sizeInBytesForGC() + thisObject->sizeOfOwnCallSiteDatas();
    RefPtr<JSC::JITCode> jitCode = thisObject->m_jitCode;
    if (jitCode && !jitCode->isShared())
        extraMemoryAllocated += jitCode->size();
    return Base::estimatedSize(cell, vm) + extraMemoryAllocated;
}

template<typename Func>
inline void CodeBlock::forEachPropertyInlineCache(Func func)
{
    UNUSED_PARAM(func);
#if ENABLE(JIT)
    if (JSC::JITCode::isOptimizingJIT(jitType())) {
#if ENABLE(DFG_JIT)
        JSC_BEGIN_REMOVABLE_ENTRY_POINT(JIT, Abort, void)
        for (auto* propertyCache : jitCode()->dfgCommon()->m_repatchingPropertyInlineCaches) {
            if (func(*propertyCache) == IterationStatus::Done)
                return;
        }
        if (auto* jitData = dfgJITData()) {
            for (auto& propertyCache : jitData->propertyInlineCaches()) {
                if (func(propertyCache) == IterationStatus::Done)
                    return;
            }
        }
        JSC_END_REMOVABLE_ENTRY_POINT
#endif
    } else {
        if (auto* jitData = baselineJITData()) {
            JSC_BEGIN_REMOVABLE_ENTRY_POINT(JIT, Abort, void)
            for (auto& propertyCache : jitData->propertyInlineCaches()) {
                if (func(propertyCache) == IterationStatus::Done)
                    return;
            }
            JSC_END_REMOVABLE_ENTRY_POINT
        }
    }
#endif // ENABLE(JIT)
}

template<typename Visitor>
void CodeBlock::visitChildrenImpl(JSCell* cell, Visitor& visitor)
{
    JSC_REMOVABLE_DEFINITION(Interpreter, static_cast<void (*)(JSCell*, Visitor&)>(&CodeBlock::visitChildren));
    CodeBlock* thisObject = uncheckedDowncast<CodeBlock>(cell);
    ASSERT_GC_OBJECT_INHERITS(thisObject, info());
    Base::visitChildren(cell, visitor);
    thisObject->visitChildren(visitor);
}

DEFINE_VISIT_CHILDREN(CodeBlock);

template<typename Visitor>
void CodeBlock::visitChildren(Visitor& visitor)
{
    {
        ConcurrentJSLocker locker(m_lock);

        // In CodeBlock::shouldVisitStrongly() we may have decided to skip visiting this
        // codeBlock. However, if we end up visiting it anyway due to other references,
        // we can clear this flag and allow the verifier GC to visit it as well.
        m_visitChildrenSkippedDueToOldAge = false;
        if (CodeBlock* otherBlock = specialOSREntryBlockOrNull())
            visitor.appendUnbarriered(otherBlock);

        size_t extraMemory = 0;
        if (m_metadata)
            extraMemory += m_metadata->sizeInBytesForGC() + sizeOfOwnCallSiteDatas();
        if (m_jitCode && !m_jitCode->isShared())
            extraMemory += m_jitCode->size();
        visitor.reportExtraMemoryVisited(extraMemory);

        stronglyVisitStrongReferences(locker, visitor);
        stronglyVisitWeakReferences(locker, visitor);
    }

    // Update profiles during concurrent marking so less is left for the end phase, which runs with the world stopped.
    if constexpr (std::is_same_v<Visitor, SlotVisitor>) {
        if (visitor.isFirstVisit() && JITCode::isBaselineCode(jitType()))
            updatePredictionsConcurrently(Options::useLazyValueProfilePredictions() ? ValueProfileSamples::Keep : ValueProfileSamples::Record);
    }

    Heap::CodeBlockSpaceAndSet::setFor(*subspace()).add(this);
}

template<typename Visitor>
bool CodeBlock::shouldVisitStrongly(const ConcurrentJSLocker& locker, Visitor& visitor)
{
    if (Options::forceCodeBlockLiveness())
        return true;

    // Under verifyGC the verifier's second visit must give the same answer as the real one.
    if (m_visitChildrenSkippedDueToOldAge && Options::verifyGC()) [[unlikely]]
        return false;

    m_visitChildrenSkippedDueToOldAge = shouldJettisonDueToOldAge(locker, visitor);
    if (m_visitChildrenSkippedDueToOldAge)
        return false;

    // Interpreter and Baseline JIT CodeBlocks don't need to be jettisoned when
    // their weak references go stale. So if a basline JIT CodeBlock gets
    // scanned, we can assume that this means that it's live.
    if (!JSC::JITCode::isOptimizingJIT(jitType()))
        return true;

    return false;
}

template bool CodeBlock::shouldVisitStrongly(const ConcurrentJSLocker&, AbstractSlotVisitor&);
template bool CodeBlock::shouldVisitStrongly(const ConcurrentJSLocker&, SlotVisitor&);

bool CodeBlock::shouldJettisonDueToWeakReference(VM& vm)
{
    if (!JSC::JITCode::isOptimizingJIT(jitType()))
        return false;
    return !vm.heap.isMarked(this);
}

Seconds CodeBlock::timeToLive(JITType jitType)
{
    if (Options::useEagerCodeBlockJettisonTiming()) [[unlikely]] {
        switch (jitType) {
        case JITType::InterpreterThunk:
            return 10_ms;
        case JITType::BaselineJIT:
            return 30_ms;
        case JITType::DFGJIT:
            return 40_ms;
        case JITType::FTLJIT:
            return 120_ms;
        default:
            return Seconds::infinity();
        }
    }

    switch (jitType) {
    case JITType::InterpreterThunk:
        return 5_s;
    case JITType::BaselineJIT:
        // Effectively 10 additional seconds, since BaselineJIT and
        // InterpreterThunk share a CodeBlock.
        return 15_s;
    case JITType::DFGJIT:
        return 20_s;
    case JITType::FTLJIT:
        return 60_s;
    default:
        return Seconds::infinity();
    }
}

#if USE(BUN_JSC_ADDITIONS)
bool CodeBlock::agesByMutatorQuietness()
{
    switch (jitType()) {
    case JITType::FTLJIT:
        return true;
#if ENABLE(DFG_JIT)
    case JITType::DFGJIT:
        return !Options::useExecutionCountForCodeBlockAging() || !dfgJITData() || baselineVersion()->m_didFailFTLCompilation;
#endif
    default:
        return false;
    }
}
#endif

template<typename Visitor>
ALWAYS_INLINE bool CodeBlock::shouldJettisonDueToOldAge(const ConcurrentJSLocker&, Visitor& visitor)
{
    if (visitor.isMarked(this))
        return false;

    if (Options::forceCodeBlockToJettisonDueToOldAge()) [[unlikely]]
        return true;

#if USE(BUN_JSC_ADDITIONS)
    JITType type = jitType();
    Seconds ttl = timeToLive(type);
    // One clock read per collection (Heap), not one per block visited.
    ApproximateTime now = vm().heap.currentGCStartApproximateTime();

    // Optimizing tiers: a DFG block ages like a baseline one, using the tier-up counter its code already decrements at
    // returns and loop back-edges as the sign of life. FTL code, and DFG code compiled without tier-up checks, has no
    // counter of its own. It is expensive to rebuild, but it also pins its baseline alternative and every baseline
    // CodeBlock it inlined along with their metadata, so rather than never ageing it ages against the mutator as a
    // whole: only a collection the embedder tagged idle (GCRequest::isIdle) may let it go, and only once neither its
    // own compilation nor a collection that saw the mutator allocating (Heap::lastActiveCollectionTime) has happened
    // for optimizedCodeAgingQuietSeconds. Collections paced by allocation, forced by the program or triggered by
    // memory pressure never drop it, and a busy mutator keeps the active-collection time fresh.
    if (agesByMutatorQuietness()) {
        if (!Options::optimizedCodeAgingQuietAllocationMB())
            return false;
        Heap& heap = vm().heap;
        if (!heap.isIdleCollection())
            return false;
        Seconds quietFor = Seconds(Options::optimizedCodeAgingQuietSeconds());
        if (Options::useEagerCodeBlockJettisonTiming()) [[unlikely]]
            quietFor = std::min(quietFor, ttl);
        return now - std::max(m_creationTime, heap.lastActiveCollectionTime()) >= quietFor;
    }

    if (Options::useExecutionCountForCodeBlockAging()) {
        // LLInt and Baseline CodeBlocks already tick an execution counter on function entry and loop back-edges (a DFG
        // block, its tier-up counter). If it has moved since the last collection that looked, the block ran in between:
        // renew its lease. The snapshot is refreshed on every look - including while the block is still inside its
        // lease - so "moved" always means "since the previous collection", never "since some collection before the
        // last burst of work" (which kept idle code alive for one extra lease every time, and forever when the
        // embedder's idle collections come in pairs).
        //
        // The snapshot lives in m_previousCounter, which updateActivity() in reconcileWeakReferencesAtGCEnd also writes
        // for UnlinkedCodeBlock aging when VM::useUnlinkedCodeBlockJettisoning() is enabled. Both sites store the same
        // current count for the same tier, so they agree; outside that mode updateActivity() never touches the field.
        float currentCount = 0;
        bool hasCounter = false;
        switch (type) {
        case JITType::InterpreterThunk:
            currentCount = m_unlinkedCode->llintExecuteCounter().count();
            hasCounter = true;
            break;
#if ENABLE(JIT)
        case JITType::BaselineJIT:
            if (auto* jitData = baselineJITData()) {
                currentCount = jitData->executeCounter().count();
                hasCounter = true;
            }
            break;
#endif
#if ENABLE(DFG_JIT)
        case JITType::DFGJIT:
            currentCount = dfgJITData()->tierUpCounter().count();
            hasCounter = true;
            break;
#endif
        default:
            break;
        }
        if (hasCounter && currentCount != m_previousCounter) {
            m_previousCounter = currentCount;
            // Ran since the last look: the lease runs leaseMultiplier * ttl from now with no observed execution.
            m_creationTime = now + ttl * (Options::codeBlockAgingLeaseMultiplier() - 1.0);
            return false;
        }
    }

    if (now - m_creationTime < ttl)
        return false;
#else
    if (timeSinceCreation() < timeToLive(jitType()))
        return false;
#endif

    return true;
}

#if ENABLE(DFG_JIT)
template<typename Visitor>
static inline bool shouldMarkTransition(Visitor& visitor, DFG::WeakReferenceTransition& transition)
{
    if (transition.m_codeOrigin && !visitor.isMarked(transition.m_codeOrigin.get()))
        return false;
    
    if (!visitor.isMarked(transition.m_from.get()))
        return false;
    
    return true;
}

BytecodeIndex CodeBlock::bytecodeIndexForExit(BytecodeIndex exitIndex) const
{
    if (exitIndex.checkpoint()) {
        const auto& instruction = instructions().at(exitIndex);
        exitIndex = instruction.next().index();
    }
    return exitIndex;
}
#endif // ENABLE(DFG_JIT)

template<typename Visitor>
void CodeBlock::propagateTransitions(const ConcurrentJSLocker&, Visitor& visitor)
{
    typename Visitor::SuppressGCVerifierScope suppressScope(visitor);

    if (jitType() == JITType::InterpreterThunk) {
        if (m_metadata) {
            m_metadata->forEach<OpPutById>([&] (auto& metadata) {
                StructureID oldStructureID = metadata.m_oldStructureID;
                StructureID newStructureID = metadata.m_newStructureID;
                if (!oldStructureID || !newStructureID)
                    return;

                Structure* oldStructure = oldStructureID.decode();
                if (visitor.isMarked(oldStructure)) {
                    Structure* newStructure = newStructureID.decode();
                    visitor.appendUnbarriered(newStructure);
                }
            });

            m_metadata->forEach<OpPutPrivateName>([&] (auto& metadata) {
                StructureID oldStructureID = metadata.m_oldStructureID;
                StructureID newStructureID = metadata.m_newStructureID;
                if (!oldStructureID || !newStructureID)
                    return;

                JSCell* property = metadata.m_property.get();
                ASSERT(property);
                if (!visitor.isMarked(property))
                    return;

                Structure* oldStructure = oldStructureID.decode();
                if (visitor.isMarked(oldStructure)) {
                    Structure* newStructure = newStructureID.decode();
                    visitor.appendUnbarriered(newStructure);
                }
            });

            m_metadata->forEach<OpSetPrivateBrand>([&] (auto& metadata) {
                StructureID oldStructureID = metadata.m_oldStructureID;
                StructureID newStructureID = metadata.m_newStructureID;
                if (!oldStructureID || !newStructureID)
                    return;

                JSCell* brand = metadata.m_brand.get();
                ASSERT(brand);
                if (!visitor.isMarked(brand))
                    return;

                Structure* oldStructure = oldStructureID.decode();
                if (visitor.isMarked(oldStructure)) {
                    Structure* newStructure = newStructureID.decode();
                    visitor.appendUnbarriered(newStructure);
                }
            });
        }
    }

#if ENABLE(JIT)
    forEachPropertyInlineCache([&](PropertyInlineCache& propertyCache) {
        propertyCache.propagateTransitions(visitor);
        return IterationStatus::Continue;
    });
#endif // ENABLE(JIT)
    
#if ENABLE(DFG_JIT)
    if (JSC::JITCode::isOptimizingJIT(jitType())) {
        DFG::CommonData* dfgCommon = m_jitCode->dfgCommon();

        if (auto* statuses = dfgCommon->recordedStatuses.get())
            statuses->markIfCheap(visitor);

        for (StructureID structureID : dfgCommon->m_weakStructureReferences)
            structureID.decode()->markIfCheap(visitor);

        for (auto& transition : dfgCommon->m_transitions) {
            if (shouldMarkTransition(visitor, transition)) {
                // If the following three things are live, then the target of the
                // transition is also live:
                //
                // - This code block. We know it's live already because otherwise
                //   we wouldn't be scanning ourselves.
                //
                // - The code origin of the transition. Transitions may arise from
                //   code that was inlined. They are not relevant if the user's
                //   object that is required for the inlinee to run is no longer
                //   live.
                //
                // - The source of the transition. The transition checks if some
                //   heap location holds the source, and if so, stores the target.
                //   Hence the source must be live for the transition to be live.
                //
                // We also short-circuit the liveness if the structure is harmless
                // to mark (i.e. its global object and prototype are both already
                // live).

                visitor.append(transition.m_to);
            }
        }
    }
#endif // ENABLE(DFG_JIT)
}

template void CodeBlock::propagateTransitions(const ConcurrentJSLocker&, AbstractSlotVisitor&);
template void CodeBlock::propagateTransitions(const ConcurrentJSLocker&, SlotVisitor&);

template<typename Visitor>
void CodeBlock::determineLiveness(const ConcurrentJSLocker&, Visitor& visitor)
{
    UNUSED_PARAM(visitor);
    
#if ENABLE(DFG_JIT)
    VM& vm = *m_vm;
    UNUSED_VARIABLE(vm);
    if (visitor.isMarked(this))
        return;
    
    // In rare and weird cases, this could be called on a baseline CodeBlock. One that I found was
    // that we might decide that the CodeBlock should be jettisoned due to old age, so the
    // isMarked check doesn't protect us.
    if (!JSC::JITCode::isOptimizingJIT(jitType()))
        return;

#if USE(BUN_JSC_ADDITIONS)
    // Past its TTL with no execution observed: let it (and the baseline alternative it pins) go even though the
    // structures it references are still alive.
    if (m_visitChildrenSkippedDueToOldAge)
        return;
#endif
    
    DFG::CommonData* dfgCommon = m_jitCode->dfgCommon();
    // Now check all of our weak references. If all of them are live, then we
    // have proved liveness and so we scan our strong references. If at end of
    // GC we still have not proved liveness, then this code block is toast.
    bool allAreLiveSoFar = true;
    for (unsigned i = 0; i < dfgCommon->m_weakReferences.size(); ++i) {
        JSCell* reference = dfgCommon->m_weakReferences[i].get();
        ASSERT(!is<CodeBlock>(reference));
        if (!visitor.isMarked(reference)) {
            allAreLiveSoFar = false;
            break;
        }
    }
    if (allAreLiveSoFar) {
        for (StructureID structureID : dfgCommon->m_weakStructureReferences) {
            Structure* structure = structureID.decode();
            if (!visitor.isMarked(structure)) {
                allAreLiveSoFar = false;
                break;
            }
        }
    }
    
    // If some weak references are dead, then this fixpoint iteration was
    // unsuccessful.
    if (!allAreLiveSoFar)
        return;
    
    // All weak references are live. Record this information so we don't
    // come back here again, and scan the strong references.
    visitor.appendUnbarriered(this);
#endif // ENABLE(DFG_JIT)
}

template void CodeBlock::determineLiveness(const ConcurrentJSLocker&, AbstractSlotVisitor&);
template void CodeBlock::determineLiveness(const ConcurrentJSLocker&, SlotVisitor&);

NEVER_INLINE void CodeBlock::reconcileLLIntMetadataAtGCEnd()
{
    JSC_REMOVABLE_DEFINITION(Interpreter, &CodeBlock::reconcileLLIntMetadataAtGCEnd);
    VM& vm = *m_vm;

    if (m_metadata) {
        // FIXME: https://bugs.webkit.org/show_bug.cgi?id=166418
        // We need to add optimizations for op_resolve_scope_for_hoisting_func_decl_in_eval to do link time scope resolution.

        auto clearIfNeeded = [&] (GetByIdModeMetadata& modeMetadata, ASCIILiteral opName) {
            if (modeMetadata.mode != GetByIdMode::Default)
                return;
            StructureID oldStructureID = modeMetadata.defaultMode.structureID;
            if (!oldStructureID || vm.heap.isMarked(oldStructureID.decode()))
                return;
            dataLogLnIf(Options::verboseOSR(), "Clearing ", opName, " LLInt property access.");
            LLIntPrototypeLoadAdaptiveStructureWatchpoint::clearLLIntGetByIdCache(modeMetadata);
        };

        m_metadata->forEach<OpIteratorOpen>([&] (auto& metadata) {
            clearIfNeeded(metadata.m_modeMetadata, "iterator open"_s);
        });

        m_metadata->forEach<OpAsyncIteratorOpen>([&] (auto& metadata) {
            clearIfNeeded(metadata.m_modeMetadata, "async iterator open"_s);
        });

        m_metadata->forEach<OpIteratorNext>([&] (auto& metadata) {
            clearIfNeeded(metadata.m_doneModeMetadata, "iterator next"_s);
            clearIfNeeded(metadata.m_valueModeMetadata, "iterator next"_s);
        });

        m_metadata->forEach<OpInstanceof>([&] (auto& metadata) {
            clearIfNeeded(metadata.m_hasInstanceModeMetadata, "instanceof"_s);
            clearIfNeeded(metadata.m_prototypeModeMetadata, "instanceof"_s);
        });

        m_metadata->forEach<OpGetById>([&] (auto& metadata) {
            clearIfNeeded(metadata.m_modeMetadata, "get by id"_s);
        });

        m_metadata->forEach<OpGetLength>([&] (auto& metadata) {
            clearIfNeeded(metadata.m_modeMetadata, "get length"_s);
        });

        m_metadata->forEach<OpGetByIdDirect>([&] (auto& metadata) {
            StructureID oldStructureID = metadata.m_structureID;
            if (!oldStructureID || vm.heap.isMarked(oldStructureID.decode()))
                return;
            dataLogLnIf(Options::verboseOSR(), "Clearing get_by_id_direct LLInt property access.");
            metadata.m_structureID = StructureID();
            metadata.m_offset = 0;
        });

        m_metadata->forEach<OpGetPrivateName>([&] (auto& metadata) {
            JSCell* property = metadata.m_property.get();
            StructureID structureID = metadata.m_structureID;

            if ((!property || vm.heap.isMarked(property)) && (!structureID || vm.heap.isMarked(structureID.decode())))
                return;

            dataLogLnIf(Options::verboseOSR(), "Clearing LLInt private property access.");
            metadata.m_structureID = StructureID();
            metadata.m_offset = 0;
            metadata.m_property.clear();
        });

        m_metadata->forEach<OpPutById>([&] (auto& metadata) {
            StructureID oldStructureID = metadata.m_oldStructureID;
            StructureID newStructureID = metadata.m_newStructureID;
            StructureChain* chain = metadata.m_structureChain.get();
            if ((!oldStructureID || vm.heap.isMarked(oldStructureID.decode()))
                && (!newStructureID || vm.heap.isMarked(newStructureID.decode()))
                && (!chain || vm.heap.isMarked(chain)))
                return;
            dataLogLnIf(Options::verboseOSR(), "Clearing LLInt put transition.");
            metadata.m_oldStructureID = StructureID();
            metadata.m_offset = 0;
            metadata.m_newStructureID = StructureID();
            metadata.m_structureChain.clear();
        });

        m_metadata->forEach<OpPutPrivateName>([&] (auto& metadata) {
            StructureID oldStructureID = metadata.m_oldStructureID;
            StructureID newStructureID = metadata.m_newStructureID;
            JSCell* property = metadata.m_property.get();
            if ((!oldStructureID || vm.heap.isMarked(oldStructureID.decode()))
                && (!property || vm.heap.isMarked(property))
                && (!newStructureID || vm.heap.isMarked(newStructureID.decode())))
                return;

            dataLogLnIf(Options::verboseOSR(), "Clearing LLInt put_private_name transition.");
            metadata.m_oldStructureID = StructureID();
            metadata.m_offset = 0;
            metadata.m_newStructureID = StructureID();
            metadata.m_property.clear();
        });

        m_metadata->forEach<OpSetPrivateBrand>([&] (auto& metadata) {
            StructureID oldStructureID = metadata.m_oldStructureID;
            StructureID newStructureID = metadata.m_newStructureID;
            JSCell* brand = metadata.m_brand.get();
            if ((!oldStructureID || vm.heap.isMarked(oldStructureID.decode()))
                && (!brand || vm.heap.isMarked(brand))
                && (!newStructureID || vm.heap.isMarked(newStructureID.decode())))
                return;

            dataLogLnIf(Options::verboseOSR(), "Clearing LLInt set_private_brand transition.");
            metadata.m_oldStructureID = StructureID();
            metadata.m_newStructureID = StructureID();
            metadata.m_brand.clear();
        });

        m_metadata->forEach<OpCheckPrivateBrand>([&] (auto& metadata) {
            StructureID structureID = metadata.m_structureID;
            JSCell* brand = metadata.m_brand.get();
            if ((!structureID || vm.heap.isMarked(structureID.decode()))
                && (!brand || vm.heap.isMarked(brand)))
                return;

            dataLogLnIf(Options::verboseOSR(), "Clearing LLInt check_private_brand transition.");
            metadata.m_structureID = StructureID();
            metadata.m_brand.clear();
        });

        m_metadata->forEach<OpToThis>([&] (auto& metadata) {
            if (!metadata.m_cachedStructureID || vm.heap.isMarked(metadata.m_cachedStructureID.decode()))
                return;
            if (Options::verboseOSR()) {
                Structure* structure = metadata.m_cachedStructureID.decode();
                dataLogF("Clearing LLInt to_this with structure %p.\n", structure);
            }
            metadata.m_cachedStructureID = StructureID();
            metadata.m_toThisStatus = merge(metadata.m_toThisStatus, ToThisClearedByGC);
        });

        auto clearCachedCalleeIfNecessary = [&](auto& metadata, ASCIILiteral name) {
            auto& cacheWriteBarrier = metadata.m_cachedCallee;
            if (!cacheWriteBarrier || cacheWriteBarrier.unvalidatedGet() == JSCell::seenMultipleCalleeObjects())
                return;
            JSCell* cachedFunction = cacheWriteBarrier.get();
            if (vm.heap.isMarked(cachedFunction))
                return;
            dataLogLnIf(Options::verboseOSR(), "Clearing LLInt ", name, " with cached callee ", RawPointer(cachedFunction), ".");
            cacheWriteBarrier.clear();
        };

        m_metadata->forEach<OpCreateThis>([&](auto& metadata) {
            clearCachedCalleeIfNecessary(metadata, "op_create_this"_s);
        });
        m_metadata->forEach<OpCreatePromise>([&](auto& metadata) {
            clearCachedCalleeIfNecessary(metadata, "op_create_promise"_s);
        });
        m_metadata->forEach<OpCreateGenerator>([&](auto& metadata) {
            clearCachedCalleeIfNecessary(metadata, "op_create_generator"_s);
        });
        m_metadata->forEach<OpCreateAsyncGenerator>([&](auto& metadata) {
            clearCachedCalleeIfNecessary(metadata, "op_create_async_generator"_s);
        });
        m_metadata->forEach<OpSuperConstruct>([&](auto& metadata) {
            clearCachedCalleeIfNecessary(metadata, "op_super_construct"_s);
        });
        m_metadata->forEach<OpSuperConstructVarargs>([&](auto& metadata) {
            clearCachedCalleeIfNecessary(metadata, "op_super_construct_varargs"_s);
        });

        m_metadata->forEach<OpResolveScope>([&] (auto& metadata) {
            // Right now this isn't strictly necessary. Any symbol tables that this will refer to
            // are for outer functions, and we refer to those functions strongly, and they refer
            // to the symbol table strongly. But it's nice to be on the safe side.
            if (metadata.m_resolveType == ModuleVar)
                return; // m_moduleImportSlot, not a cell.
            WriteBarrierBase<SymbolTable>& symbolTable = metadata.m_symbolTable;
            if (!symbolTable || vm.heap.isMarked(symbolTable.get()))
                return;
            dataLogLnIf(Options::verboseOSR(), "Clearing dead symbolTable ", RawPointer(symbolTable.get()));
            symbolTable.clear();
        });

        auto handleGetPutFromScope = [&] (auto& metadata) {
            GetPutInfo getPutInfo = metadata.m_getPutInfo;
            if (getPutInfo.resolveType() == GlobalVar || getPutInfo.resolveType() == GlobalVarWithVarInjectionChecks
                || getPutInfo.resolveType() == ResolvedClosureVar || getPutInfo.resolveType() == GlobalLexicalVar || getPutInfo.resolveType() == GlobalLexicalVarWithVarInjectionChecks)
                return;
            WriteBarrierStructureID& structure = metadata.m_structureID;
            if (!structure || vm.heap.isMarked(structure.get()))
                return;
            dataLogLnIf(Options::verboseOSR(), "Clearing scope access with structure ", RawPointer(structure.get()));
            structure.clear();
        };

        m_metadata->forEach<OpGetFromScope>(handleGetPutFromScope);
        m_metadata->forEach<OpPutToScope>(handleGetPutFromScope);
    }
}

static bool isDeadLLIntGetByIdWatchpointEntry(VM& vm, const CodeBlock::StructureWatchpointMap::KeyValuePairType& pair)
{
    if (!vm.heap.isMarked(std::get<0>(pair.key).decode()))
        return true;
    return std::ranges::any_of(pair.value, [&](const LLIntPrototypeLoadAdaptiveStructureWatchpoint& watchpoint) {
        return !watchpoint.key().isStillLive(vm);
    });
}

bool CodeBlock::llintGetByIdWatchpointsHaveDeadWeakReferenceAtGCEnd()
{
    VM& vm = *m_vm;
    return std::ranges::any_of(m_llintGetByIdWatchpointMap, [&](const auto& pair) {
        return isDeadLLIntGetByIdWatchpointEntry(vm, pair);
    });
}

void CodeBlock::reconcileLLIntGetByIdWatchpointsAtGCEnd()
{
    VM& vm = *m_vm;

    // We can't just remove all the sets when we clear the caches since we might have created a watchpoint set
    // then cleared the cache without GCing in between.
    m_llintGetByIdWatchpointMap.removeIf([&] (const StructureWatchpointMap::KeyValuePairType& pair) -> bool {
        auto clear = [&] () {
            BytecodeIndex bytecodeIndex = std::get<1>(pair.key);
            auto& instruction = instructions().at(bytecodeIndex.offset());
            OpcodeID opcode = instruction->opcodeID();
            switch (opcode) {
            case op_get_by_id: {
                dataLogLnIf(Options::verboseOSR(), "Clearing LLInt property access.");
                LLIntPrototypeLoadAdaptiveStructureWatchpoint::clearLLIntGetByIdCache(instruction->as<OpGetById>().metadata(this).m_modeMetadata);
                break;
            }
            case op_get_length: {
                dataLogLnIf(Options::verboseOSR(), "Clearing LLInt property access.");
                LLIntPrototypeLoadAdaptiveStructureWatchpoint::clearLLIntGetByIdCache(instruction->as<OpGetLength>().metadata(this).m_modeMetadata);
                break;
            }
            case op_iterator_open: {
                dataLogLnIf(Options::verboseOSR(), "Clearing LLInt iterator open property access.");
                LLIntPrototypeLoadAdaptiveStructureWatchpoint::clearLLIntGetByIdCache(instruction->as<OpIteratorOpen>().metadata(this).m_modeMetadata);
                break;
            }
            case op_async_iterator_open: {
                dataLogLnIf(Options::verboseOSR(), "Clearing LLInt async iterator open property access.");
                LLIntPrototypeLoadAdaptiveStructureWatchpoint::clearLLIntGetByIdCache(instruction->as<OpAsyncIteratorOpen>().metadata(this).m_modeMetadata);
                break;
            }
            case op_iterator_next: {
                dataLogLnIf(Options::verboseOSR(), "Clearing LLInt iterator next property access.");
                // FIXME: We don't really want to clear both caches here but it's kinda annoying to figure out which one this is referring to...
                // See: https://bugs.webkit.org/show_bug.cgi?id=210693
                auto& metadata = instruction->as<OpIteratorNext>().metadata(this);
                LLIntPrototypeLoadAdaptiveStructureWatchpoint::clearLLIntGetByIdCache(metadata.m_doneModeMetadata);
                LLIntPrototypeLoadAdaptiveStructureWatchpoint::clearLLIntGetByIdCache(metadata.m_valueModeMetadata);
                break;
            }
            case op_instanceof: {
                dataLogLnIf(Options::verboseOSR(), "Clearing LLInt instanceof property access.");
                auto& metadata = instruction->as<OpInstanceof>().metadata(this);
                LLIntPrototypeLoadAdaptiveStructureWatchpoint::clearLLIntGetByIdCache(metadata.m_hasInstanceModeMetadata);
                LLIntPrototypeLoadAdaptiveStructureWatchpoint::clearLLIntGetByIdCache(metadata.m_prototypeModeMetadata);
                break;
            }
            default:
                break;
            }
            return true;
        };

        if (isDeadLLIntGetByIdWatchpointEntry(vm, pair))
            return clear();
        return false;
    });
}

#if ENABLE(JIT)
void CodeBlock::reconcileJITInlineCachesAtGCEnd()
{
#if ENABLE(DFG_JIT)
    if (JSC::JITCode::isOptimizingJIT(jitType())) {
        for (auto* callLinkInfo : m_jitCode->dfgCommon()->m_callLinkInfos)
            callLinkInfo->reconcileWeakReferencesAtGCEnd(vm());
        for (auto* callLinkInfo : m_jitCode->dfgCommon()->m_directCallLinkInfos)
            callLinkInfo->reconcileWeakReferencesAtGCEnd(vm());
        if (auto* jitData = dfgJITData()) {
            for (auto& callLinkInfo : jitData->callLinkInfos())
                callLinkInfo.reconcileWeakReferencesAtGCEnd(vm());
        }
    }
#endif

    forEachPropertyInlineCache([&](PropertyInlineCache& propertyCache) {
        ConcurrentJSLockerBase locker(NoLockingNecessary);
        propertyCache.reconcileWeakReferencesAtGCEnd(locker, this);
        return IterationStatus::Continue;
    });
}

bool CodeBlock::jitInlineCachesHaveDeadWeakReferenceAtGCEnd()
{
    VM& vm = this->vm();
#if ENABLE(DFG_JIT)
    if (JSC::JITCode::isOptimizingJIT(jitType())) {
        for (auto* callLinkInfo : m_jitCode->dfgCommon()->m_callLinkInfos) {
            if (callLinkInfo->hasDeadWeakReferenceAtGCEnd(vm))
                return true;
        }
        for (auto* callLinkInfo : m_jitCode->dfgCommon()->m_directCallLinkInfos) {
            if (callLinkInfo->hasDeadWeakReferenceAtGCEnd(vm))
                return true;
        }
        if (auto* jitData = dfgJITData()) {
            for (auto& callLinkInfo : jitData->callLinkInfos()) {
                if (callLinkInfo.hasDeadWeakReferenceAtGCEnd(vm))
                    return true;
            }
        }
    }
#endif
    bool result = false;
    forEachPropertyInlineCache([&](PropertyInlineCache& propertyCache) {
        if (propertyCache.hasDeadWeakReferenceAtGCEnd(vm)) {
            result = true;
            return IterationStatus::Done;
        }
        return IterationStatus::Continue;
    });
    return result;
}
#endif

bool CodeBlock::llintOrBaselineCallLinkInfosHaveDeadWeakReferenceAtGCEnd()
{
    bool result = false;
    forEachLLIntOrBaselineCallLinkInfo([&](DataOnlyCallLinkInfo& callLinkInfo) {
        if (!result)
            result = callLinkInfo.hasDeadWeakReferenceAtGCEnd(vm());
    });
    return result;
}

#if ENABLE(DFG_JIT)
bool CodeBlock::recordedStatusesHaveStatusToRemoveAtGCEnd()
{
    auto* statuses = m_jitCode->dfgCommon()->recordedStatuses.get();
    return statuses && statuses->hasStatusToRemove(vm());
}
#endif

NEVER_INLINE void CodeBlock::reconcileOwnDataAtGCEnd()
{
    JSC_REMOVABLE_DEFINITION(Interpreter, &CodeBlock::reconcileOwnDataAtGCEnd);
    ASSERT(vm().heap.isInPhase(CollectorPhase::End));
    ASSERT(!m_ownDataReconciledAtGCEnd);
    JITType type = jitType();
    bool couldBeInterpreted = JITCode::couldBeInterpreted(type);
    if (JITCode::isBaselineCode(type))
        updateAllPredictions(Options::useLazyValueProfilePredictions() ? ValueProfileSamples::KeepIfLive : ValueProfileSamples::Record);
    if (couldBeInterpreted)
        reconcileLLIntMetadataAtGCEnd();
    m_callLinkInfosNeedReconciliationAtGCEnd = couldBeInterpreted && llintOrBaselineCallLinkInfosHaveDeadWeakReferenceAtGCEnd();
    m_llintGetByIdWatchpointsNeedReconciliationAtGCEnd = couldBeInterpreted && llintGetByIdWatchpointsHaveDeadWeakReferenceAtGCEnd();
#if ENABLE(JIT)
    m_jitInlineCachesNeedReconciliationAtGCEnd = JITCode::isJIT(type) && jitInlineCachesHaveDeadWeakReferenceAtGCEnd();
#endif
#if ENABLE(DFG_JIT)
    m_recordedStatusesNeedReconciliationAtGCEnd = JITCode::isOptimizingJIT(type) && recordedStatusesHaveStatusToRemoveAtGCEnd();
#endif
#if ASSERT_ENABLED
    m_ownDataReconciledAtGCEnd = true;
#endif
}

NEVER_INLINE void CodeBlock::reconcileWeakReferencesAtGCEnd(VM& vm, CollectionScope)
{
    JSC_REMOVABLE_DEFINITION(Interpreter, &CodeBlock::reconcileWeakReferencesAtGCEnd);
#if ASSERT_ENABLED
    ASSERT(m_ownDataReconciledAtGCEnd);
    m_ownDataReconciledAtGCEnd = false;
#endif

    if (JITCode::couldBeInterpreted(jitType())) {
        if (m_llintGetByIdWatchpointsNeedReconciliationAtGCEnd)
            reconcileLLIntGetByIdWatchpointsAtGCEnd();
        else
            ASSERT(!llintGetByIdWatchpointsHaveDeadWeakReferenceAtGCEnd());
        if (m_callLinkInfosNeedReconciliationAtGCEnd) {
            forEachLLIntOrBaselineCallLinkInfo([&](DataOnlyCallLinkInfo& callLinkInfo) {
                callLinkInfo.reconcileWeakReferencesAtGCEnd(vm);
            });
        } else
            ASSERT(!llintOrBaselineCallLinkInfosHaveDeadWeakReferenceAtGCEnd());
    }

#if ENABLE(JIT)
    if (m_jitInlineCachesNeedReconciliationAtGCEnd)
        reconcileJITInlineCachesAtGCEnd();
    else
        ASSERT(!JITCode::isJIT(jitType()) || !jitInlineCachesHaveDeadWeakReferenceAtGCEnd());
#endif

#if ENABLE(DFG_JIT)
    if (JSC::JITCode::isOptimizingJIT(jitType())) {
        if (m_recordedStatusesNeedReconciliationAtGCEnd)
            m_jitCode->dfgCommon()->recordedStatuses->reconcileWeakReferences(vm);
        else
            ASSERT(!recordedStatusesHaveStatusToRemoveAtGCEnd());

        if (auto* jitData = dfgJITData())
            jitData->reconcileWeakReferencesAtGCEnd();
    }
#endif // ENABLE(DFG_JIT)

    auto updateActivity = [&] {
        if (!VM::useUnlinkedCodeBlockJettisoning())
            return;
#if USE(BUN_JSC_ADDITIONS)
        if (agesByMutatorQuietness()) {
            if (!m_visitChildrenSkippedDueToOldAge)
                m_unlinkedCode->resetAge();
            return;
        }
#endif
        auto* jitCode = m_jitCode.get();
        float count = 0;
        bool alwaysActive = false;
        switch (JSC::JITCode::jitTypeFor(jitCode)) {
        case JITType::None:
        case JITType::HostCallThunk:
            return;
        case JITType::InterpreterThunk:
            count = m_unlinkedCode->llintExecuteCounter().count();
            break;
        case JITType::BaselineJIT:
#if ENABLE(JIT)
            if (auto* jitData = baselineJITData())
                count = jitData->executeCounter().count();
#endif
            break;
        case JITType::DFGJIT:
#if ENABLE(FTL_JIT)
            if (auto* jitData = dfgJITData())
                count = jitData->tierUpCounter().count();
#else
            alwaysActive = true;
#endif
            break;
        case JITType::FTLJIT:
            alwaysActive = true;
            break;
        }
        if (alwaysActive || m_previousCounter < count) {
            // CodeBlock is active right now, so resetting UnlinkedCodeBlock's age.
            m_unlinkedCode->resetAge();
        }
        m_previousCounter = count;
    };
    updateActivity();

    Heap::CodeBlockSpaceAndSet::setFor(*subspace()).remove(this);

    m_callLinkInfosNeedReconciliationAtGCEnd = true;
    m_llintGetByIdWatchpointsNeedReconciliationAtGCEnd = true;
#if ENABLE(JIT)
    m_jitInlineCachesNeedReconciliationAtGCEnd = true;
#endif
#if ENABLE(DFG_JIT)
    m_recordedStatusesNeedReconciliationAtGCEnd = true;
#endif

    // In CodeBlock::shouldVisitStrongly() we may have decided to skip visiting this
    // codeBlock. By the time we get here, we're done with the verifier GC. So, let's
    // reset this flag for the next GC cycle.
    m_visitChildrenSkippedDueToOldAge = false;
}

void CodeBlock::destroy(JSCell* cell)
{
    auto cb = static_cast<CodeBlock*>(cell);
    ASSERT(!cb->wasDestructed());
    cb->~CodeBlock();
#if ASSERT_ENABLED
    cb->m_magic = 0;
#endif
    ASSERT(cb->wasDestructed());
}

void CodeBlock::getICStatusMap(const ConcurrentJSLocker&, ICStatusMap& result)
{
    if (JITCode::couldBeInterpreted(jitType())) {
        forEachLLIntOrBaselineCallLinkInfo([&](DataOnlyCallLinkInfo& callLinkInfo) {
            result.add(callLinkInfo.codeOrigin(), ICStatus()).iterator->value.callLinkInfo = &callLinkInfo;
        });
    }
#if ENABLE(JIT)
    if (JITCode::isJIT(jitType())) {
        forEachPropertyInlineCache([&](PropertyInlineCache& propertyCache) {
            result.add(propertyCache.codeOrigin, ICStatus()).iterator->value.propertyCache = &propertyCache;
            return IterationStatus::Continue;
        });
        if (JSC::JITCode::isOptimizingJIT(jitType())) {
#if ENABLE(DFG_JIT)
            DFG::CommonData* dfgCommon = m_jitCode->dfgCommon();
            for (auto* callLinkInfo : dfgCommon->m_callLinkInfos)
                result.add(callLinkInfo->codeOrigin(), ICStatus()).iterator->value.callLinkInfo = callLinkInfo;
            if (auto* jitData = dfgJITData()) {
                for (auto& callLinkInfo : jitData->callLinkInfos())
                    result.add(callLinkInfo.codeOrigin(), ICStatus()).iterator->value.callLinkInfo = &callLinkInfo;
            }
            if (auto* statuses = dfgCommon->recordedStatuses.get()) {
                for (auto& pair : statuses->calls)
                    result.add(pair.first, ICStatus()).iterator->value.callStatus = pair.second.get();
                for (auto& pair : statuses->gets)
                    result.add(pair.first, ICStatus()).iterator->value.getStatus = pair.second.get();
                for (auto& pair : statuses->puts)
                    result.add(pair.first, ICStatus()).iterator->value.putStatus = pair.second.get();
                for (auto& pair : statuses->ins)
                    result.add(pair.first, ICStatus()).iterator->value.inStatus = pair.second.get();
                for (auto& pair : statuses->deletes)
                    result.add(pair.first, ICStatus()).iterator->value.deleteStatus = pair.second.get();
            }
#endif
        }
    }
#else
    UNUSED_PARAM(result);
#endif
}

void CodeBlock::getICStatusMap(ICStatusMap& result)
{
    ConcurrentJSLocker locker(m_lock);
    getICStatusMap(locker, result);
}

template<typename Visitor>
void CodeBlock::visitOSRExitTargets(const ConcurrentJSLocker&, Visitor& visitor)
{
    // We strongly visit OSR exits targets because we don't want to deal with
    // the complexity of generating an exit target CodeBlock on demand and
    // guaranteeing that it matches the details of the CodeBlock we compiled
    // the OSR exit against.

    visitor.append(m_alternative);

#if ENABLE(DFG_JIT)
    DFG::CommonData* dfgCommon = m_jitCode->dfgCommon();
    if (dfgCommon->inlineCallFrames) {
        for (auto* inlineCallFrame : *dfgCommon->inlineCallFrames) {
            ASSERT(inlineCallFrame->baselineCodeBlock);
            visitor.append(inlineCallFrame->baselineCodeBlock);
        }
    }
#endif
}

template<typename Visitor>
void CodeBlock::stronglyVisitStrongReferences(const ConcurrentJSLocker& locker, Visitor& visitor)
{
    UNUSED_PARAM(locker);
    
    visitor.append(m_globalObject);
    visitor.append(m_ownerExecutable); // This is extra important since it causes the Executable -> CodeBlock edge activated.
    visitor.append(m_unlinkedCode);
    if (m_rareData)
        m_rareData->m_directEvalCodeCache.visitAggregate(visitor);
    visitor.appendValues(m_constantRegisters.span().data(), m_constantRegisters.size());
    for (auto& functionExpr : m_functionExprs)
        visitor.append(functionExpr);
    for (auto& functionDecl : m_functionDecls)
        visitor.append(functionDecl);
    forEachObjectAllocationProfile([&](ObjectAllocationProfile& objectAllocationProfile) {
        objectAllocationProfile.visitAggregate(visitor);
    });
    if (m_metadata) {
        // Strong: optimized code is compiled with these objects as constants.
        m_metadata->forEach<OpNewRegExpShared>([&](auto& metadata) {
            visitor.append(metadata.m_cachedObject);
        });
    }

#if ENABLE(JIT)
    forEachPropertyInlineCache([&](PropertyInlineCache& propertyCache) {
        propertyCache.visitAggregate(visitor);
        return IterationStatus::Continue;
    });
    if (JSC::JITCode::isOptimizingJIT(jitType())) {
#if ENABLE(DFG_JIT)
        DFG::CommonData* dfgCommon = m_jitCode->dfgCommon();
        if (auto* statuses = dfgCommon->recordedStatuses.get())
            statuses->visitAggregate(visitor);
        for (auto& cache : dfgCommon->m_concatKeyAtomStringCaches)
            cache->visitAggregate(visitor);
        visitOSRExitTargets(locker, visitor);
#endif
    }
#endif
}

// Runs from visitChildren, so the CodeBlock is already known live. It is live either
// because something marked it directly, for instance a conservative stack scan finding
// it running, or because all of its code dependencies are still live. In the former case
// we need to ensure those dependencies stay alive, and that is what happens here.
template<typename Visitor>
void CodeBlock::stronglyVisitWeakReferences(const ConcurrentJSLocker&, Visitor& visitor)
{
    UNUSED_PARAM(visitor);

#if ENABLE(DFG_JIT)
    if (!JSC::JITCode::isOptimizingJIT(jitType()))
        return;
    
    DFG::CommonData* dfgCommon = m_jitCode->dfgCommon();

    for (auto& transition : dfgCommon->m_transitions) {
        if (!!transition.m_codeOrigin)
            visitor.append(transition.m_codeOrigin); // Almost certainly not necessary, since the code origin should also be a weak reference. Better to be safe, though.
        visitor.append(transition.m_from);
        visitor.append(transition.m_to);
    }

    for (auto& weakReference : dfgCommon->m_weakReferences)
        visitor.append(weakReference);

    for (StructureID structureID : dfgCommon->m_weakStructureReferences)
        visitor.appendUnbarriered(structureID.decode());
#endif    
}

CodeBlock* CodeBlock::baselineAlternative()
{
#if ENABLE(JIT)
    CodeBlock* result = this;
    if (result->alternative())
        result = result->alternative();
    RELEASE_ASSERT(result);
    RELEASE_ASSERT(JITCode::isBaselineCode(result->jitType()) || result->jitType() == JITType::None);
    return result;
#else
    return this;
#endif
}

CodeBlock* CodeBlock::baselineVersion()
{
#if ENABLE(JIT)
    JITType selfJITType = jitType();
    if (JITCode::isBaselineCode(selfJITType))
        return this;
    CodeBlock* result = replacement();
    if (!result) {
        if (JSC::JITCode::isOptimizingJIT(selfJITType)) {
            // The replacement can be null if we've had a memory clean up and the executable
            // has been purged of its codeBlocks (see ExecutableBase::clearCode()). Regardless,
            // the current codeBlock is still live on the stack, and as an optimizing JIT
            // codeBlock, it will keep its baselineAlternative() alive for us to fetch below.
            result = this;
        } else {
            // This can happen if we're creating the original CodeBlock for an executable.
            // Assume that we're the baseline CodeBlock.
            RELEASE_ASSERT(selfJITType == JITType::None);
            return this;
        }
    }
    result = result->baselineAlternative();
    ASSERT(result);
    return result;
#else
    return this;
#endif
}

#if ENABLE(JIT)
CodeBlock* CodeBlock::optimizedReplacement(JITType typeToReplace)
{
    CodeBlock* replacement = this->replacement();
    if (!replacement)
        return nullptr;
    if (JITCode::isHigherTier(replacement->jitType(), typeToReplace))
        return replacement;
    return nullptr;
}

CodeBlock* CodeBlock::optimizedReplacement()
{
    return optimizedReplacement(jitType());
}

bool CodeBlock::hasOptimizedReplacement(JITType typeToReplace)
{
    return !!optimizedReplacement(typeToReplace);
}

bool CodeBlock::hasOptimizedReplacement()
{
    return hasOptimizedReplacement(jitType());
}
#endif

HandlerInfo* CodeBlock::handlerForBytecodeIndex(BytecodeIndex bytecodeIndex, RequiredHandler requiredHandler)
{
    RELEASE_ASSERT(bytecodeIndex.offset() < instructions().size());
    return handlerForIndex(bytecodeIndex.offset(), requiredHandler);
}

HandlerInfo* CodeBlock::handlerForIndex(unsigned index, RequiredHandler requiredHandler)
{
    if (!m_rareData)
        return nullptr;
    return HandlerInfo::handlerForIndex<HandlerInfo>(m_rareData->m_exceptionHandlers, index, requiredHandler);
}

DisposableCallSiteIndex CodeBlock::newExceptionHandlingCallSiteIndex(CallSiteIndex originalCallSite)
{
#if ENABLE(DFG_JIT)
    RELEASE_ASSERT(JSC::JITCode::isOptimizingJIT(jitType()));
    RELEASE_ASSERT(canGetCodeOrigin(originalCallSite));
    ASSERT(!!handlerForIndex(originalCallSite.bits()));
    CodeOrigin originalOrigin = codeOrigin(originalCallSite);
    return m_jitCode->dfgCommon()->codeOrigins->addDisposableCallSiteIndex(originalOrigin);
#else
    // We never create new on-the-fly exception handling
    // call sites outside the DFG/FTL inline caches.
    UNUSED_PARAM(originalCallSite);
    RELEASE_ASSERT_NOT_REACHED();
    return DisposableCallSiteIndex(0u);
#endif
}



ValueProfileAndVirtualRegisterBuffer* CodeBlock::ensureCatchLivenessIsComputedForBytecodeIndex(BytecodeIndex bytecodeIndex)
{
    ASSERT(JITCode::isBaselineCode(jitType()));
    auto& instruction = instructions().at(bytecodeIndex);
    OpCatch op = instruction->as<OpCatch>();
    auto& metadata = op.metadata(this);
    if (!!metadata.m_buffer)
        return metadata.m_buffer;

    if (Options::useLazyCatchLiveness()) {
        if (!metadata.m_hasExecutedWithoutBuffer) {
            metadata.m_hasExecutedWithoutBuffer = true;
            m_hasCatchThatExecutedWithoutBuffer = true;
        }
        return nullptr;
    }

    return ensureCatchLivenessIsComputedForBytecodeIndexSlow(op, bytecodeIndex);
}

bool CodeBlock::ensureCatchLivenessIsComputedForExecutedCatchesSlow()
{
    ASSERT(!isCompilationThread());
    ASSERT(!JITCode::isOptimizingJIT(jitType()));
    m_hasCatchThatExecutedWithoutBuffer = false;
    bool createdBuffer = false;
    for (size_t i = 0; i < numberOfExceptionHandlers(); ++i) {
        BytecodeIndex bytecodeIndex(exceptionHandler(i).target);
        OpCatch op = instructions().at(bytecodeIndex)->as<OpCatch>(); // every handler targets an op_catch
        auto& metadata = op.metadata(this);
        if (metadata.m_hasExecutedWithoutBuffer && !metadata.m_buffer) {
            ensureCatchLivenessIsComputedForBytecodeIndexSlow(op, bytecodeIndex);
            createdBuffer = true;
        }
    }
    return createdBuffer;
}

ValueProfileAndVirtualRegisterBuffer* CodeBlock::ensureCatchLivenessIsComputedForBytecodeIndexSlow(const OpCatch& op, BytecodeIndex bytecodeIndex)
{
    BytecodeLivenessAnalysis& bytecodeLiveness = livenessAnalysis();

    // We get the live-out set of variables at op_catch, not the live-in. This
    // is because the variables that the op_catch defines might be dead, and
    // we can avoid profiling them and extracting them when doing OSR entry
    // into the DFG.

    auto nextOffset = instructions().at(bytecodeIndex).next().offset();
    FastBitVector liveLocals = bytecodeLiveness.getLivenessInfoAtInstruction(this, BytecodeIndex(nextOffset));
    Vector<VirtualRegister> liveOperands(ReserveCapacityTag { }, liveLocals.bitCount());
    liveLocals.forEachSetBit([&] (unsigned liveLocal) {
        liveOperands.append(virtualRegisterForLocal(liveLocal));
    });

    for (unsigned i = 0; i < numParameters(); ++i)
        liveOperands.append(virtualRegisterForArgumentIncludingThis(i));

    auto* profiles = ValueProfileAndVirtualRegisterBuffer::create(liveOperands.size());
    RELEASE_ASSERT(profiles->size() == liveOperands.size());
    for (unsigned i = 0; i < profiles->size(); ++i)
        profiles->data()[i].m_operand = liveOperands[i];

    createRareDataIfNecessary();

    // The compiler thread will read this pointer value and then proceed to dereference it
    // if it is not null. We need to make sure all above stores happen before this store so
    // the compiler thread reads fully initialized data.
    WTF::storeStoreFence();

    op.metadata(this).m_buffer = profiles;
    return profiles;
}

void CodeBlock::removeExceptionHandlerForCallSite(DisposableCallSiteIndex callSiteIndex)
{
    RELEASE_ASSERT(m_rareData);
    Vector<HandlerInfo>& exceptionHandlers = m_rareData->m_exceptionHandlers;
    unsigned index = callSiteIndex.bits();
    for (size_t i = 0; i < exceptionHandlers.size(); ++i) {
        HandlerInfo& handler = exceptionHandlers[i];
        if (handler.start <= index && handler.end > index) {
            exceptionHandlers.removeAt(i);
            return;
        }
    }

    RELEASE_ASSERT_NOT_REACHED();
}

LineColumn CodeBlock::lineColumnForBytecodeIndex(BytecodeIndex bytecodeIndex) const
{
    RELEASE_ASSERT(bytecodeIndex.offset() < instructions().size());
    SourceProvider& provider = *source().provider();
    return provider.documentLineColumn(m_unlinkedCode->lineColumnInTextForBytecodeIndex(bytecodeIndex, provider, sourceOffset()));
}

LineColumn CodeBlock::lineColumnForBytecodeIndexConcurrently(BytecodeIndex bytecodeIndex) const
{
    return source().provider()->documentLineColumnForOffset(expressionInfoForBytecodeIndex(bytecodeIndex).divot);
}

ExpressionInfo::Entry CodeBlock::expressionInfoForBytecodeIndex(BytecodeIndex bytecodeIndex) const
{
    auto entry = m_unlinkedCode->expressionInfoForBytecodeIndex(bytecodeIndex);
    entry.divot += sourceOffset();
    return entry;
}

bool CodeBlock::hasOpDebugForLineAndColumn(unsigned line, std::optional<unsigned> column)
{
    const auto& instructionStream = instructions();
    for (const auto& it : instructionStream) {
        if (it->is<OpDebug>()) {
            auto lineColumn = lineColumnForBytecodeIndex(it.index());
            if (line == lineColumn.line && (!column || column == lineColumn.column))
                return true;
        }
    }
    return false;
}

void CodeBlock::shrinkToFit(const ConcurrentJSLocker&, ShrinkMode shrinkMode)
{
    UNUSED_PARAM(shrinkMode);
    m_constantRegisters.shrinkToFit();
}

void CodeBlock::linkIncomingCall(JSCell* caller, CallLinkInfoBase* incoming)
{
    if (caller)
        noticeIncomingCall(caller);
    m_incomingCalls.push(incoming);
}

void CodeBlock::unlinkOrUpgradeIncomingCalls(VM& vm, CodeBlock* newCodeBlock)
{
IGNORE_GCC_WARNINGS_BEGIN("dangling-pointer")
    SentinelLinkedList<CallLinkInfoBase, BasicRawSentinelNode<CallLinkInfoBase>> toBeRemoved;
    toBeRemoved.takeFrom(m_incomingCalls);

    // Note that upgrade may relink CallLinkInfo into newCodeBlock, and it is possible that |this| and newCodeBlock are the same.
    // This happens when newCodeBlock is installed by upgrading LLInt to Baseline. In that case, |this|'s m_incomingCalls will
    // be accumulated correctly.
    while (!toBeRemoved.isEmpty())
        toBeRemoved.begin()->unlinkOrUpgrade(vm, this, newCodeBlock);
IGNORE_GCC_WARNINGS_END
}

CodeBlock* CodeBlock::newReplacement()
{
    // The replacement copies this block's constants and function lists (CopyParsedBlock) and is then parsed on a compiler thread.
    baselineVersion()->prepareLazyStateForConcurrentCompilation();
    return ownerExecutable()->newReplacementCodeBlockFor(specializationKind());
}

// See "Lazily materialized state vs. concurrent compilers" in CodeBlock.h.
void CodeBlock::prepareLazyStateForConcurrentCompilationSlow()
{
    VM& vm = this->vm();
    ASSERT(vm.currentThreadIsHoldingAPILock());
    ASSERT(!isCompilationThread());
    ASSERT(!vm.exceptionForInspection());
    DeferGCForAWhile deferGC(vm); // callers hold raw, not yet installed CodeBlock*s across this
    ensureFunctionExecutablesMaterialized();
    if (auto* functionExecutable = dynamicDowncast<FunctionExecutable>(ownerExecutable()))
        functionExecutable->unlinkedExecutable()->materializeDeferredScalarsIfNeeded(); // sourceCodeForTools() / dumpSource() from the compiler thread (bytecode profiler, verbose dumps)
    ASSERT(!vm.exceptionForInspection());
    WTF::storeStoreFence();
    m_isLazyStatePreparedForConcurrentCompilation = true;
}

void CodeBlock::collectProfiledCallees(Vector<std::pair<JSCell*, CodeSpecializationKind>, 16>& out)
{
    ASSERT(vm().heap.isDeferred());
    ConcurrentJSLocker locker(m_lock);
    auto addCallLinkInfo = [&](const CallLinkInfo& callLinkInfo, CodeSpecializationKind kind) {
        callLinkInfo.forEachDependentCell([&](JSCell* callee) {
            out.append({ callee, kind });
        });
    };
    if (JITCode::couldBeInterpreted(jitType())) {
        forEachLLIntOrBaselineCallLinkInfo([&](DataOnlyCallLinkInfo& callLinkInfo) {
            addCallLinkInfo(callLinkInfo, callLinkInfo.specializationKind());
        });
    }
#if ENABLE(JIT)
    if (!JITCode::isJIT(jitType()))
        return;
    // Getter / setter / Proxy-handler callees behind property ICs; GetByStatus & co. hand these to the inliner.
    forEachPropertyInlineCache([&](PropertyInlineCache& propertyCache) {
        auto cases = propertyCache.listedAccessCases(locker);
        for (unsigned i = 0; i < cases.size(); ++i) {
            if (!doesJSCalls(cases[i]->type()))
                continue;
            if (CallLinkInfo* callLinkInfo = propertyCache.callLinkInfoAt(locker, i, *cases[i]))
                addCallLinkInfo(*callLinkInfo, CodeSpecializationKind::CodeForCall);
        }
        return IterationStatus::Continue;
    });
#if ENABLE(DFG_JIT)
    if (!JITCode::isOptimizingJIT(jitType()))
        return;
    DFG::CommonData* dfgCommon = m_jitCode->dfgCommon();
    for (auto* callLinkInfo : dfgCommon->m_callLinkInfos)
        addCallLinkInfo(*callLinkInfo, callLinkInfo->specializationKind());
    if (auto* jitData = dfgJITData()) {
        for (auto& callLinkInfo : jitData->callLinkInfos())
            addCallLinkInfo(callLinkInfo, callLinkInfo.specializationKind());
    }
    if (auto* statuses = dfgCommon->recordedStatuses.get()) {
        auto addVariants = [&](const CallLinkStatus& status, CodeSpecializationKind kind) {
            for (CallVariant variant : status.variants())
                out.append({ variant.rawCalleeCell(), kind });
        };
        for (auto& pair : statuses->calls) {
            // Keyed by CodeOrigin only; the kind is the instruction's, so offer both.
            addVariants(*pair.second, CodeSpecializationKind::CodeForCall);
            addVariants(*pair.second, CodeSpecializationKind::CodeForConstruct);
        }
        for (auto& pair : statuses->gets) {
            for (auto& variant : pair.second->variants()) {
                if (CallLinkStatus* status = variant.callLinkStatus())
                    addVariants(*status, CodeSpecializationKind::CodeForCall);
            }
        }
        for (auto& pair : statuses->puts) {
            for (auto& variant : pair.second->variants()) {
                if (variant.kind() != PutByVariant::Setter && variant.kind() != PutByVariant::Proxy)
                    continue;
                if (CallLinkStatus* status = variant.callLinkStatus())
                    addVariants(*status, CodeSpecializationKind::CodeForCall);
            }
        }
        for (auto& pair : statuses->ins) {
            for (auto& variant : pair.second->variants()) {
                if (CallLinkStatus* status = variant.callLinkStatus())
                    addVariants(*status, CodeSpecializationKind::CodeForCall);
            }
        }
    }
#endif
#endif
}

CodeBlock* CodeBlock::replacement()
{
    const ClassInfo* classInfo = this->classInfo();

    if (classInfo == FunctionCodeBlock::info())
        return uncheckedDowncast<FunctionExecutable>(ownerExecutable())->codeBlockFor(isConstructor() ? CodeSpecializationKind::CodeForConstruct : CodeSpecializationKind::CodeForCall);

    if (classInfo == EvalCodeBlock::info())
        return uncheckedDowncast<EvalExecutable>(ownerExecutable())->codeBlock();

    if (classInfo == ProgramCodeBlock::info())
        return uncheckedDowncast<ProgramExecutable>(ownerExecutable())->codeBlock();

    if (classInfo == ModuleProgramCodeBlock::info())
        return uncheckedDowncast<ModuleProgramExecutable>(ownerExecutable())->codeBlock();

    RELEASE_ASSERT_NOT_REACHED();
    return nullptr;
}

#if ENABLE(JIT)
DFG::CapabilityLevel CodeBlock::computeCapabilityLevel()
{
    const ClassInfo* classInfo = this->classInfo();

    if (classInfo == FunctionCodeBlock::info()) {
        if (isConstructor())
            return DFG::functionForConstructCapabilityLevel(JITType::FTLJIT, this);
        return DFG::functionForCallCapabilityLevel(JITType::FTLJIT, this);
    }

    if (classInfo == EvalCodeBlock::info())
        return DFG::evalCapabilityLevel(this);

    if (classInfo == ProgramCodeBlock::info())
        return DFG::programCapabilityLevel(this);

    if (classInfo == ModuleProgramCodeBlock::info())
        return DFG::programCapabilityLevel(this);

    RELEASE_ASSERT_NOT_REACHED();
    return DFG::CannotCompile;
}

#endif // ENABLE(JIT)

NEVER_INLINE void CodeBlock::jettison(Profiler::JettisonReason reason, ReoptimizationMode mode, const FireDetail* detail)
{
    JSC_REMOVABLE_DEFINITION(Interpreter, &CodeBlock::jettison);
#if !ENABLE(DFG_JIT)
    UNUSED_PARAM(mode);
    UNUSED_PARAM(detail);
#endif

    VM& vm = *m_vm;

    m_isJettisoned = true;

#if ENABLE(JIT) && USE(BUN_JSC_ADDITIONS)
    // Baseline code is cached on the UnlinkedCodeBlock so a re-created CodeBlock can reuse it; when this block dies of
    // old age that cache would keep the machine code alive for as long as the unlinked code lives. Drop it: another
    // CodeBlock still using the same code holds its own reference, and the next baseline compile repopulates it.
    // The same goes for the baseline block an aged-out DFG/FTL block was keeping as its OSR-exit target: it is not
    // jettisoned itself, it just dies unmarked in this collection.
    if (reason == Profiler::JettisonDueToOldAge && Options::useBaselineJITCodeSharing()) {
        CodeBlock* baseline = JSC::JITCode::isOptimizingJIT(jitType()) ? baselineAlternative() : this;
        if (baseline->jitType() == JITType::BaselineJIT && (baseline == this || !vm.heap.isMarked(baseline)) && baseline->unlinkedCodeBlock()->m_unlinkedBaselineCode == baseline->m_jitCode)
            baseline->unlinkedCodeBlock()->m_unlinkedBaselineCode = nullptr;
    }
#endif

#if ENABLE(DFG_JIT)
    if (jitType() == JITType::DFGJIT)
        didDFGJettison(reason);
#endif

#if ENABLE(FTL_JIT)
    if (jitType() == JITType::FTLJIT)
        didFTLJettison(reason);
#endif

    CodeBlock* codeBlock = this; // Placate GCC for use in CODEBLOCK_LOG_EVENT  (does not like this).
    CODEBLOCK_LOG_EVENT(codeBlock, "jettison", ("due to ", reason, ", counting = ", mode == CountReoptimization, ", detail = ", pointerDump(detail)));

    RELEASE_ASSERT(reason != Profiler::NotJettisoned);

#if ENABLE(DFG_JIT)
    if (DFG::shouldDumpDisassembly()) {
        dataLog("Jettisoning ", *this);
        if (mode == CountReoptimization)
            dataLog(" and counting reoptimization");
        dataLog(" due to ", reason);
        if (detail)
            dataLog(", ", *detail);
        dataLog(".\n");
    }
    
    if (reason == Profiler::JettisonDueToWeakReference) {
        if (DFG::shouldDumpDisassembly()) {
            dataLog(*this, " will be jettisoned because of the following dead references:\n");
            DFG::CommonData* dfgCommon = m_jitCode->dfgCommon();
            for (auto& transition : dfgCommon->m_transitions) {
                JSCell* origin = transition.m_codeOrigin.get();
                JSCell* from = transition.m_from.get();
                JSCell* to = transition.m_to.get();
                if ((!origin || vm.heap.isMarked(origin)) && vm.heap.isMarked(from))
                    continue;
                dataLog("    Transition under ", RawPointer(origin), ", ", RawPointer(from), " -> ", RawPointer(to), ".\n");
            }
            for (unsigned i = 0; i < dfgCommon->m_weakReferences.size(); ++i) {
                JSCell* weak = dfgCommon->m_weakReferences[i].get();
                if (vm.heap.isMarked(weak))
                    continue;
                dataLog("    Weak reference ", RawPointer(weak), ".\n");
            }
        }
    }
#endif // ENABLE(DFG_JIT)

    DeferGCForAWhile deferGC(vm);
    
    // We want to accomplish two things here:
    // 1) Make sure that if this CodeBlock is on the stack right now, then if we return to it
    //    we should OSR exit at the top of the next bytecode instruction after the return.
    // 2) Make sure that if we call the owner executable, then we shouldn't call this CodeBlock.

#if ENABLE(DFG_JIT)
    if (JSC::JITCode::isOptimizingJIT(jitType()))
        jitCode()->dfgCommon()->clearWatchpoints();
    
    if (reason != Profiler::JettisonDueToOldAge) {
        Profiler::Compilation* compilation = jitCode()->dfgCommon()->compilation.get();
        if (compilation) [[unlikely]]
            compilation->setJettisonReason(reason, detail);
        
        // This accomplishes (1), and does its own book-keeping about whether it has already happened.
        if (auto* jitData = dfgJITData()) {
            if (jitData->isInvalidated()) {
                // We've already been invalidated.
                RELEASE_ASSERT(this != replacement() || (vm.heap.currentThreadIsDoingGCWork() && !vm.heap.isMarked(ownerExecutable())));
                return;
            }
            jitData->invalidate();
        }
        if (!jitCode()->isUnlinked()) {
            ASSERT(reason != Profiler::JettisonDueToWeakReference || (vm.heap.currentThreadIsDoingGCWork() && !vm.heap.isMarked(this)));
            if (!jitCode()->dfgCommon()->invalidateLinkedCode(reason)) {
                // We've already been invalidated.
                RELEASE_ASSERT(this != replacement() || (vm.heap.currentThreadIsDoingGCWork() && !vm.heap.isMarked(ownerExecutable())));
                return;
            }
        }
    }
    if (DFG::shouldDumpDisassembly())
        dataLog("    Did invalidate ", *this, "\n");

    // Count the reoptimization if that's what the user wanted.
    if (mode == CountReoptimization) {
        // FIXME: Maybe this should call alternative().
        // https://bugs.webkit.org/show_bug.cgi?id=123677
        CodeBlock* baseline = baselineAlternative();

        // An InadequateCoverage exit usually means the function reached code that had not run when it
        // was compiled, not that a speculation failed, and a reoptimization triggered from a Baseline
        // loop after exits in the function's own code recompiles it with those exits and the loop's
        // fresh Baseline profiles. Some of these exits come back on every compile, so the budget is
        // what keeps such a function from thrashing.
        bool isGeneratorBody = isGeneratorOrAsyncFunctionBodyParseMode(baseline->unlinkedCodeBlock()->parseMode());
        auto isUncountableAfterExits = [&] {
            // A generator body's loop runs only between resumptions, so its profiles at the loop
            // trigger can still be missing cases that the back-off gives time to appear.
            if (reason == Profiler::JettisonDueToBaselineLoopReoptimizationTrigger)
                return hasOnlyExitedInOwnCode(isGeneratorBody ? OnlyCoverageExits::Yes : OnlyCoverageExits::No);
            // Functions this large are the ones optimized once their profiles stop filling up, before
            // all of their code has run (see shouldOptimizeNowFromBaseline).
            if (reason == Profiler::JettisonDueToOSRExit && !isGeneratorBody
                && static_cast<int32_t>(baseline->bytecodeCost()) >= Options::valueProfileFillingRateMonitoringBytecodeCost())
                return hasOnlyExitedInOwnCode(OnlyCoverageExits::Yes);
            return false;
        };

        if (baseline->m_uncountedExitReoptimizations < maxUncountedReoptimizations && isUncountableAfterExits()) {
            baseline->m_uncountedExitReoptimizations++;
            baseline->noteUncountedReoptimization();
            dataLogLnIf(Options::verboseOSR(), "Not counting reoptimization of ", *this, " because its exits were all in its own code.");
        } else if (reason == Profiler::JettisonDueToUnprofiledWatchpoint && baseline->m_uncountedWatchpointReoptimizations < maxUncountedReoptimizations) {
            baseline->m_uncountedWatchpointReoptimizations++;
            baseline->noteUncountedReoptimization();
            dataLogLnIf(Options::verboseOSR(), "Not counting reoptimization of ", *this, " because a watchpoint it relied on fired.");
        } else {
            baseline->countReoptimization();
            dataLogLnIf(DFG::shouldDumpDisassembly(), "    Did count reoptimization for ", *this);
        }
    } else if (reason == Profiler::JettisonDueToSingletonInvalidation) {
        baselineAlternative()->noteUncountedReoptimization();
        dataLogLnIf(Options::verboseOSR(), "Not counting reoptimization of ", *this, " because a singleton it relied on was invalidated.");
    }
#endif // ENABLE(DFG_JIT)

    // If this is not true, then this means that we were never the entrypoint. This can happen for OSR entry code blocks.
    if (this == replacement()) {
#if ENABLE(DFG_JIT)
        if (alternative())
            alternative()->optimizeAfterWarmUp();

        if (reason != Profiler::JettisonDueToOldAge && reason != Profiler::JettisonDueToVMTraps)
            tallyFrequentExitSites();
#endif // ENABLE(DFG_JIT)

        // Jettison can happen during GC. We don't want to install code to a dead executable
        // because that would add a dead object to the remembered set.
        if (!vm.heap.currentThreadIsDoingGCWork() || vm.heap.isMarked(ownerExecutable())) {
            // This accomplishes (2).
            ownerExecutable()->installCode(vm, alternative(), codeType(), specializationKind(), reason);
#if ENABLE(DFG_JIT)
            if (DFG::shouldDumpDisassembly())
                dataLog("    Did install baseline version of ", *this, "\n");
#endif // ENABLE(DFG_JIT)
        }
    }

    // Regardless of whether it is used or replaced or upgraded already or not, since this is already jettisoned,
    // there is no reason to keep it linked. Unlink incoming calls.
    unlinkOrUpgradeIncomingCalls(vm, nullptr);
}

JSGlobalObject* CodeBlock::globalObjectFor(CodeOrigin codeOrigin)
{
    auto* inlineCallFrame = codeOrigin.inlineCallFrame();
    if (!inlineCallFrame)
        return globalObject();
    return inlineCallFrame->baselineCodeBlock->globalObject();
}

void CodeBlock::noticeIncomingCall(JSCell* caller)
{
    RELEASE_ASSERT(!m_isJettisoned);

    CodeBlock* callerCodeBlock = dynamicDowncast<CodeBlock>(caller);
    
    dataLogLnIf(Options::verboseCallLink(), "Noticing call link from ", pointerDump(callerCodeBlock), " to ", *this);
}

unsigned CodeBlock::reoptimizationRetryCounter() const
{
#if ENABLE(JIT)
    ASSERT(m_reoptimizationRetryCounter <= Options::reoptimizationRetryCounterMax());
    return m_reoptimizationRetryCounter;
#else
    return 0;
#endif // ENABLE(JIT)
}

#if !ENABLE(C_LOOP)
size_t CodeBlock::llintBaselineCalleeSaveSpaceAsVirtualRegisters()
{
    return WTF::roundUpToMultipleOf<sizeof(Register)>(numberOfLLIntBaselineCalleeSaveRegisters() * sizeof(CPURegister)) / sizeof(Register);
}

size_t CodeBlock::calleeSaveSpaceAsVirtualRegisters(const RegisterAtOffsetList& calleeSaveRegisters)
{
    return WTF::roundUpToMultipleOf<sizeof(Register)>(calleeSaveRegisters.sizeOfAreaInBytes()) / sizeof(Register);
}
#endif

#if ENABLE(JIT)

void CodeBlock::countReoptimization()
{
    m_reoptimizationRetryCounter++;
    if (m_reoptimizationRetryCounter > Options::reoptimizationRetryCounterMax())
        m_reoptimizationRetryCounter = Options::reoptimizationRetryCounterMax();
}

unsigned CodeBlock::numberOfDFGCompiles()
{
    ASSERT(JITCode::isBaselineCode(jitType()));
    unsigned reoptimizations = m_reoptimizationRetryCounter + m_uncountedReoptimizations;
    if (Options::testTheFTL()) {
        if (m_didFailFTLCompilation)
            return 1000000;
        return (m_hasBeenCompiledWithFTL ? 1 : 0) + reoptimizations;
    }
    CodeBlock* replacement = this->replacement();
    return ((replacement && JSC::JITCode::isOptimizingJIT(replacement->jitType())) ? 1 : 0) + reoptimizations;
}

const BaselineExecutionCounter& CodeBlock::baselineExecuteCounter()
{
    if (auto* jitData = baselineJITData())
        return jitData->executeCounter();
    static BaselineExecutionCounter dummy { };
    return dummy;
}

int32_t CodeBlock::codeTypeThresholdMultiplier() const
{
    if (codeType() == EvalCode)
        return Options::evalThresholdMultiplier();
    
    return 1;
}

double CodeBlock::optimizationThresholdScalingFactor() const
{
    // This expression arises from doing a least-squares fit of
    //
    // F[x_] =: a * Sqrt[x + b] + Abs[c * x] + d
    //
    // against the data points:
    //
    //    x       F[x_]
    //    10       0.9          (smallest reasonable code block)
    //   200       1.0          (typical small-ish code block)
    //   320       1.2          (something I saw in 3d-cube that I wanted to optimize)
    //  1268       5.0          (something I saw in 3d-cube that I didn't want to optimize)
    //  4000       5.5          (random large size, used to cause the function to converge to a shallow curve of some sort)
    // 10000       6.0          (similar to above)
    //
    // I achieve the minimization using the following Mathematica code:
    //
    // MyFunctionTemplate[x_, a_, b_, c_, d_] := a*Sqrt[x + b] + Abs[c*x] + d
    //
    // samples = {{10, 0.9}, {200, 1}, {320, 1.2}, {1268, 5}, {4000, 5.5}, {10000, 6}}
    //
    // solution = 
    //     Minimize[Plus @@ ((MyFunctionTemplate[#[[1]], a, b, c, d] - #[[2]])^2 & /@ samples),
    //         {a, b, c, d}][[2]]
    //
    // And the code below (to initialize a, b, c, d) is generated by:
    //
    // Print["const double " <> ToString[#[[1]]] <> " = " <>
    //     If[#[[2]] < 0.00001, "0.0", ToString[#[[2]]]] <> ";"] & /@ solution
    //
    // We've long known the following to be true:
    // - Small code blocks are cheap to optimize and so we should do it sooner rather
    //   than later.
    // - Large code blocks are expensive to optimize and so we should postpone doing so,
    //   and sometimes have a large enough threshold that we never optimize them.
    // - The difference in cost is not totally linear because (a) just invoking the
    //   DFG incurs some base cost and (b) for large code blocks there is enough slop
    //   in the correlation between instruction count and the actual compilation cost
    //   that for those large blocks, the instruction count should not have a strong
    //   influence on our threshold.
    //
    // I knew the goals but I didn't know how to achieve them; so I picked an interesting
    // example where the heuristics were right (code block in 3d-cube with instruction
    // count 320, which got compiled early as it should have been) and one where they were
    // totally wrong (code block in 3d-cube with instruction count 1268, which was expensive
    // to compile and didn't run often enough to warrant compilation in my opinion), and
    // then threw in additional data points that represented my own guess of what our
    // heuristics should do for some round-numbered examples.
    //
    // The expression to which I decided to fit the data arose because I started with an
    // affine function, and then did two things: put the linear part in an Abs to ensure
    // that the fit didn't end up choosing a negative value of c (which would result in
    // the function turning over and going negative for large x) and I threw in a Sqrt
    // term because Sqrt represents my intution that the function should be more sensitive
    // to small changes in small values of x, but less sensitive when x gets large.
    
    // Note that the current fit essentially eliminates the linear portion of the
    // expression (c == 0.0).
    const double a = 0.061504;
    const double b = 1.02406;
    const double c = 0.0;
    const double d = 0.825914;
    
    double bytecodeCost = this->bytecodeCost();
    
    ASSERT(bytecodeCost); // Make sure this is called only after we have an instruction stream; otherwise it'll just return the value of d, which makes no sense.
    
    double result = d + a * sqrt(bytecodeCost + b) + c * bytecodeCost;
    
    result *= codeTypeThresholdMultiplier();
    
    dataLogLnIf(Options::verboseOSR(),
        *this, ": bytecode cost is ", bytecodeCost,
        ", scaling execution counter by ", result, " * ", codeTypeThresholdMultiplier());
    return result;
}

NODELETE static int32_t clipThreshold(double threshold)
{
    if (threshold < 1.0)
        return 1;
    
    if (threshold > static_cast<double>(std::numeric_limits<int32_t>::max()))
        return std::numeric_limits<int32_t>::max();
    
    return static_cast<int32_t>(threshold);
}

int32_t CodeBlock::adjustedCounterValue(int32_t desiredThreshold)
{
    return clipThreshold(
        static_cast<double>(desiredThreshold) *
        optimizationThresholdScalingFactor() *
        (1 << reoptimizationRetryCounter()));
}

bool CodeBlock::checkIfOptimizationThresholdReached()
{
#if ENABLE(DFG_JIT)
    if (JITWorklist* worklist = JITWorklist::existingGlobalWorklistOrNull()) {
        if (worklist->isCompiled(*m_vm, JITCompilationKey(this, JITCompilationMode::DFG))) {
            optimizeNextInvocation();
            return true;
        }
    }
#endif

    if (auto* jitData = baselineJITData()) {
        double startupDeferralScale = vm().startupJITDeferralScale();
#if ENABLE(JIT)
        if (startupDeferralScale != 1 && hasOptimizedReplacement())
            startupDeferralScale = 1; // only spacing OSR-entry retries / reoptimization checks; the compile already happened
#endif
        return jitData->executeCounter().checkIfThresholdCrossedAndSet(this, startupDeferralScale);
    }
    return false;
}

void CodeBlock::optimizeNextInvocation()
{
    dataLogLnIf(Options::verboseOSR(), *this, ": Optimizing next invocation.");
    if (auto* jitData = baselineJITData())
        jitData->executeCounter().setNewThreshold(0, this);
}

void CodeBlock::dontOptimizeAnytimeSoon()
{
    dataLogLnIf(Options::verboseOSR(), *this, ": Not optimizing anytime soon.");
    if (auto* jitData = baselineJITData())
        jitData->executeCounter().deferIndefinitely();
}

template<CodeBlock::QuickTierUpCheck check>
void CodeBlock::optimizeAfterWarmUpImpl()
{
    dataLogLnIf(Options::verboseOSR(), *this, ": Optimizing after warm-up.");
#if ENABLE(DFG_JIT)
    if (auto* jitData = baselineJITData()) {
        int32_t threshold = Options::thresholdForOptimizeAfterWarmUp();
        if constexpr (check == QuickTierUpCheck::Apply) {
            if (unlinkedCodeBlock()->isQuickDFGTierUp()) {
                threshold = static_cast<int32_t>(threshold * Options::quickDFGTierUpThresholdFactor());
                dataLogLnIf(Options::verboseOSR(), *this, ": Quick DFG tier-up enabled and code is stable, bytecodeCost=", bytecodeCost(), ", codeType=", codeType(), ", adjustedThreshold=", threshold, ", finalThreshold=", adjustedCounterValue(threshold), " optimizationDelayCounter=", m_optimizationDelayCounter);
            }
        }
        jitData->executeCounter().setNewThreshold(adjustedCounterValue(threshold), this);
    }
#endif
}

template void CodeBlock::optimizeAfterWarmUpImpl<CodeBlock::QuickTierUpCheck::Apply>();
void CodeBlock::optimizeAfterWarmUp() { optimizeAfterWarmUpImpl<QuickTierUpCheck::Apply>(); }
template void CodeBlock::optimizeAfterWarmUpImpl<CodeBlock::QuickTierUpCheck::Ignore>();
void CodeBlock::optimizeAfterWarmUpIgnoreQuickTierUp() { optimizeAfterWarmUpImpl<QuickTierUpCheck::Ignore>(); }

void CodeBlock::optimizeAfterLongWarmUp()
{
    dataLogLnIf(Options::verboseOSR(), *this, ": Optimizing after long warm-up.");
#if ENABLE(DFG_JIT)
    if (auto* jitData = baselineJITData())
        jitData->executeCounter().setNewThreshold(adjustedCounterValue(Options::thresholdForOptimizeAfterLongWarmUp()), this);
#endif
}

void CodeBlock::optimizeSoon()
{
    dataLogLnIf(Options::verboseOSR(), *this, ": Optimizing soon.");
#if ENABLE(DFG_JIT)
    if (auto* jitData = baselineJITData())
        jitData->executeCounter().setNewThreshold(adjustedCounterValue(Options::thresholdForOptimizeSoon()), this);
#endif
}

void CodeBlock::forceOptimizationSlowPathConcurrently()
{
    dataLogLnIf(Options::verboseOSR(), *this, ": Forcing slow path concurrently.");
    if (auto* jitData = baselineJITData())
        jitData->executeCounter().forceSlowPathConcurrently();
}

#if ENABLE(DFG_JIT)
void CodeBlock::optimizeAfterDeferredCompilationFinishes()
{
    dataLogLnIf(Options::verboseOSR(), *this, ": Optimizing after deferred compilation finishes.");
    auto* jitData = baselineJITData();
    ASSERT(jitData);

    // While the plan is queued or compiling, reaching this threshold only checks on it again. When the
    // plan is ready, forceOptimizationSlowPathConcurrently() forces the slow path, and every slow path
    // call checks whether the plan is ready. The counter already calls into the slow path at least once
    // per checkpoint period, so a longer threshold would not check any less often. Use that period
    // instead of the warm-up threshold.
    jitData->executeCounter().setNewThreshold(maximumExecutionCountsBetweenCheckpoints(CountingForBaseline, this), this);
}

void CodeBlock::setOptimizationThresholdBasedOnCompilationResult(CompilationResult result, ReoptimizationMode mode)
{
    JITType type = jitType();
    if (type != JITType::BaselineJIT) {
        dataLogLn(*this, ": expected to have baseline code but have ", type);
        CRASH_WITH_INFO(std::bit_cast<uintptr_t>(jitCode().get()), static_cast<uint8_t>(type));
    }
    
    CodeBlock* replacement = this->replacement();
    bool hasReplacement = (replacement && replacement != this);
    if ((result == CompilationResult::CompilationSuccessful) != hasReplacement) {
        dataLog(*this, ": we have result = ", result, " but ");
        if (replacement == this)
            dataLog("we are our own replacement.\n");
        else
            dataLog("our replacement is ", pointerDump(replacement), "\n");
        RELEASE_ASSERT_NOT_REACHED();
    }
    
    switch (result) {
    case CompilationResult::CompilationSuccessful:
        RELEASE_ASSERT(replacement && JSC::JITCode::isOptimizingJIT(replacement->jitType()));
        optimizeNextInvocation();
        return;
    case CompilationResult::CompilationFailed:
        dontOptimizeAnytimeSoon();
        didFailDFGCompilation();
        return;
    case CompilationResult::CompilationDeferred:
        // We'd like to do dontOptimizeAnytimeSoon() but we cannot because
        // forceOptimizationSlowPathConcurrently() is inherently racy. It won't
        // necessarily guarantee anything. So, we make sure that even if that
        // function ends up being a no-op, we still eventually retry and realize
        // that we have optimized code ready.
        optimizeAfterDeferredCompilationFinishes();
        return;
    case CompilationResult::CompilationInvalidated:
        // Retry with exponential backoff.
        if (mode == CountReoptimization)
            countReoptimization();
        else
            noteUncountedReoptimization();
        optimizeAfterWarmUp();
        return;
    }
    
    dataLog("Unrecognized result: ", static_cast<int>(result), "\n");
    RELEASE_ASSERT_NOT_REACHED();
}

#endif
    
uint32_t CodeBlock::adjustedExitCountThreshold(uint32_t desiredThreshold)
{
    ASSERT(JSC::JITCode::isOptimizingJIT(jitType()));
    // Compute this the lame way so we don't saturate. This is called infrequently
    // enough that this loop won't hurt us.
    unsigned result = desiredThreshold;
    for (unsigned n = baselineVersion()->reoptimizationRetryCounter(); n--;) {
        unsigned newResult = result << 1;
        if (newResult < result)
            return std::numeric_limits<uint32_t>::max();
        result = newResult;
    }
    return result;
}

uint32_t CodeBlock::exitCountThresholdForReoptimization()
{
    return adjustedExitCountThreshold(Options::osrExitCountForReoptimization() * codeTypeThresholdMultiplier());
}

uint32_t CodeBlock::exitCountThresholdForReoptimizationFromLoop()
{
    return adjustedExitCountThreshold(Options::osrExitCountForReoptimizationFromLoop() * codeTypeThresholdMultiplier());
}

bool CodeBlock::shouldReoptimizeNow()
{
    return osrExitCounter() >= exitCountThresholdForReoptimization();
}

bool CodeBlock::shouldReoptimizeFromLoopNow()
{
    return osrExitCounter() >= exitCountThresholdForReoptimizationFromLoop();
}

void CodeBlock::didInstallDFGCode()
{
#if PLATFORM(MAC)
    // Always reset — allows quick tier-up recovery after reinstall.
    // Enable this only on macOS due to perf regression on iOS.
    unlinkedCodeBlock()->setQuickDFGTierUp(TriState::True);
#else
    // Restore old one-shot behavior — once failed, stays disabled.
    if (!unlinkedCodeBlock()->hasQuickDFGTierUpUpdated())
        unlinkedCodeBlock()->setQuickDFGTierUp(TriState::True);
#endif
}

void CodeBlock::didDFGJettison(Profiler::JettisonReason reason)
{
    if (Profiler::isSpeculationFailure(reason))
        unlinkedCodeBlock()->setQuickDFGTierUp(TriState::False);
}

void CodeBlock::didFailDFGCompilation()
{
    unlinkedCodeBlock()->setQuickDFGTierUp(TriState::False);
}

#if ENABLE(FTL_JIT)
void CodeBlock::didInstallFTLCode()
{
    unlinkedCodeBlock()->setQuickFTLTierUp(true);
}

void CodeBlock::didFTLJettison(Profiler::JettisonReason reason)
{
    if (Profiler::isSpeculationFailure(reason))
        unlinkedCodeBlock()->setQuickFTLTierUp(false);
}

void CodeBlock::didFailFTLCompilation()
{
    unlinkedCodeBlock()->setQuickFTLTierUp(false);
}
#endif

#endif

// The ArrayProfile of op_call, op_call_ignore_result and op_tail_call lives next to the site's CallLinkInfo, once the site has one.
template<typename Metadata>
static ALWAYS_INLINE ArrayProfile* arrayProfileFor(Metadata& metadata)
{
    if constexpr (requires { metadata.m_arrayProfile; })
        return &metadata.m_arrayProfile;
    else
        return metadata.m_callLinkInfo.arrayProfile();
}

ArrayProfile* CodeBlock::getArrayProfile(BytecodeIndex bytecodeIndex)
{
    auto instruction = instructions().at(bytecodeIndex);

    if (instruction->opcodeID() == op_iterator_next)
        return &instruction->as<OpIteratorNext>().metadata(this).m_iterableProfile;

    switch (instruction->opcodeID()) {
#define CASE(Op) \
    case Op::opcodeID: \
        return arrayProfileFor(instruction->as<Op>().metadata(this));

    FOR_EACH_OPCODE_WITH_SIMPLE_ARRAY_PROFILE(CASE)

#undef CASE

    default:
        break;
    }

    return nullptr;
}

#if ENABLE(DFG_JIT)
DFG::CodeOriginPool& CodeBlock::codeOrigins()
{
    return m_jitCode->dfgCommon()->codeOrigins.get();
}

size_t CodeBlock::numberOfDFGIdentifiers() const
{
    if (!JSC::JITCode::isOptimizingJIT(jitType()))
        return 0;
    
    return m_jitCode->dfgCommon()->m_dfgIdentifiers.size();
}

const Identifier& CodeBlock::identifier(int index) const
{
    UnlinkedCodeBlock* unlinkedCode = m_unlinkedCode.get();
    size_t unlinkedIdentifiers = unlinkedCode->numberOfIdentifiers();
    if (static_cast<unsigned>(index) < unlinkedIdentifiers)
        return unlinkedCode->identifier(index);
    ASSERT(JSC::JITCode::isOptimizingJIT(jitType()));
    return m_jitCode->dfgCommon()->m_dfgIdentifiers[index - unlinkedIdentifiers];
}
#endif // ENABLE(DFG_JIT)

#if ASSERT_ENABLED
bool CodeBlock::hasIdentifier(UniquedStringImpl* uid)
{
    UnlinkedCodeBlock* unlinkedCode = m_unlinkedCode.get();
    size_t unlinkedIdentifiers = unlinkedCode->numberOfIdentifiers();
#if ENABLE(DFG_JIT)
    size_t numberOfDFGIdentifiers = this->numberOfDFGIdentifiers();
    size_t numberOfIdentifiers = unlinkedIdentifiers + numberOfDFGIdentifiers;
#else
    size_t numberOfIdentifiers = unlinkedIdentifiers;
#endif

    if (numberOfIdentifiers > 100) {
        if (m_cachedIdentifierUids.size() != numberOfIdentifiers) {
            Locker locker(m_cachedIdentifierUidsLock);
            createRareDataIfNecessary();
            HashSet<UniquedStringImpl*> cachedIdentifierUids;
            cachedIdentifierUids.reserveInitialCapacity(numberOfIdentifiers);
            for (unsigned index = 0; index < unlinkedIdentifiers; ++index) {
                const Identifier& identifier = unlinkedCode->identifier(index);
                cachedIdentifierUids.add(identifier.impl());
            }
#if ENABLE(DFG_JIT)
            if (numberOfDFGIdentifiers) {
                ASSERT(JSC::JITCode::isOptimizingJIT(jitType()));
                auto& dfgIdentifiers = m_jitCode->dfgCommon()->m_dfgIdentifiers;
                for (unsigned index = 0; index < numberOfDFGIdentifiers; ++index) {
                    const Identifier& identifier = dfgIdentifiers[index];
                    cachedIdentifierUids.add(identifier.impl());
                }
            }
#endif
            WTF::storeStoreFence();
            m_cachedIdentifierUids = WTF::move(cachedIdentifierUids);
        }
        return m_cachedIdentifierUids.contains(uid);
    }

    for (unsigned index = 0; index < unlinkedIdentifiers; ++index) {
        const Identifier& identifier = unlinkedCode->identifier(index);
        if (identifier.impl() == uid)
            return true;
    }
#if ENABLE(DFG_JIT)
    ASSERT(JSC::JITCode::isOptimizingJIT(jitType()));
    auto& dfgIdentifiers = m_jitCode->dfgCommon()->m_dfgIdentifiers;
    for (unsigned index = 0; index < numberOfDFGIdentifiers; ++index) {
        const Identifier& identifier = dfgIdentifiers[index];
        if (identifier.impl() == uid)
            return true;
    }
#endif
    return false;
}
#endif

bool CodeBlock::valueProfilePredictionsAreNeverRead()
{
    // Only the optimizing compilers read them, and they never see code that is too large for them (DFG::mightCompile*).
    return !Options::useDFGJIT() || bytecodeCost() > Options::maximumOptimizationCandidateBytecodeCost();
}

bool CodeBlock::keepsValueProfileSamplesInBuckets()
{
    // The predictions of the value profiles cost as much as their buckets. Code that has run a couple of times and may
    // never run again only gets them when a compiler asks; until then a collection leaves the samples where they are.
    if (!m_metadata || m_metadata->valueProfilePredictions())
        return false;
    if (valueProfilePredictionsAreNeverRead())
        return true;
    if (jitType() != JITType::InterpreterThunk)
        return false;
    return m_unlinkedCode->llintExecuteCounter().count() < Options::thresholdForValueProfilePredictions();
}

void CodeBlock::updateAllNonLazyValueProfilePredictionsAndCountLiveness(unsigned& numberOfLiveNonArgumentValueProfiles, unsigned& numberOfSamplesInProfiles, ValueProfileSamples samples)
{
    numberOfLiveNonArgumentValueProfiles = 0;
    numberOfSamplesInProfiles = 0;

    unsigned index = 0;
    UnlinkedCodeBlock* unlinkedCodeBlock = this->unlinkedCodeBlock();
    bool isBuiltinFunction = unlinkedCodeBlock->isBuiltinFunction();
    auto* unlinkedProfiles = isBuiltinFunction ? nullptr : unlinkedCodeBlock->valueAndArrayProfiles();
    auto unlinkedValueProfiles = unlinkedProfiles ? unlinkedProfiles->valueProfiles() : std::span<UnlinkedValueProfile> { };
    if (samples != ValueProfileSamples::Record && !keepsValueProfileSamplesInBuckets())
        samples = ValueProfileSamples::Record;
    else if (samples == ValueProfileSamples::Record && Options::useLazyValueProfilePredictions() && m_metadata && !m_metadata->valueProfilePredictions() && valueProfilePredictionsAreNeverRead())
        samples = ValueProfileSamples::Keep; // The Baseline plan asks for them whatever the code is.
    forEachValueProfile([&](auto& profile, bool isArgument) {
        using Profile = std::remove_reference_t<decltype(profile)>;
        static_assert(Profile::numberOfBuckets == 1);
        if constexpr (std::is_same_v<Profile, ValueProfileRef>) {
            if (samples != ValueProfileSamples::Record) {
                // Nothing marks the cell in a bucket. Once it is dead the sample has to go.
                if (samples == ValueProfileSamples::KeepIfLive) {
                    JSValue value = JSValue::decodeConcurrent(profile.m_buckets);
                    if (value && value.isCell() && !vm().heap.isMarked(value.asCell()))
                        updateEncodedJSValueConcurrent(*profile.m_buckets, JSValue::encode(JSValue()));
                }
                ++index;
                return;
            }
        }
        bool wasLive = profile.computeUpdatedPrediction() != SpecNone;
        if (wasLive) {
            ++numberOfSamplesInProfiles;
            if (!isArgument)
                ++numberOfLiveNonArgumentValueProfiles;
        }
        if (unlinkedProfiles) {
            ASSERT(index < unlinkedValueProfiles.size());
            unlinkedValueProfiles[index].update(profile);
        }
        ++index;
    });

    if (m_metadata) {
        m_metadata->forEach<OpCatch>([&](auto& metadata) {
            if (metadata.m_buffer) {
                metadata.m_buffer->forEach([&](ValueProfileAndVirtualRegister& profile) {
                    profile.computeUpdatedPrediction();
                });
            }
        });
    }
}

void CodeBlock::updateAllNonLazyValueProfilePredictions(ValueProfileSamples samples)
{
    unsigned ignoredValue1, ignoredValue2;
    updateAllNonLazyValueProfilePredictionsAndCountLiveness(ignoredValue1, ignoredValue2, samples);
}

void CodeBlock::updateAllLazyValueProfilePredictions()
{
#if ENABLE(DFG_JIT)
    lazyValueProfiles().computeUpdatedPredictions(this);
#endif
}

void CodeBlock::updateAllArrayProfilePredictions()
{
    if (!m_metadata)
        return;

    unsigned index = 0;
    UnlinkedCodeBlock* unlinkedCodeBlock = this->unlinkedCodeBlock();
    bool isBuiltinFunction = unlinkedCodeBlock->isBuiltinFunction();
    auto* unlinkedProfiles = isBuiltinFunction ? nullptr : unlinkedCodeBlock->valueAndArrayProfiles();
    auto unlinkedArrayProfiles = unlinkedProfiles ? unlinkedProfiles->arrayProfiles() : std::span<UnlinkedArrayProfile> { };
    auto process = [&] (ArrayProfile* profile) {
        if (profile) {
            profile->computeUpdatedPrediction(this);
            if (unlinkedProfiles) {
                ASSERT(index < unlinkedArrayProfiles.size());
                unlinkedArrayProfiles[index].update(*profile);
            }
        }
        ++index;
    };

#define VISIT(__op) \
    m_metadata->forEach<__op>([&] (auto& metadata) { process(arrayProfileFor(metadata)); });

    FOR_EACH_OPCODE_WITH_SIMPLE_ARRAY_PROFILE(VISIT)

#undef VISIT

    m_metadata->forEach<OpIteratorNext>([&] (auto& metadata) {
        process(&metadata.m_iterableProfile);
    });
}

void CodeBlock::updateAllArrayAllocationProfilePredictions()
{
    forEachArrayAllocationProfile([&](ArrayAllocationProfile& profile) {
        profile.updateProfile();
    });
}

// Folds each profile's sampled value into a pointer-free SpeculatedType and clears the sample.
// The samples are untraced JSValues and StructureIDs, so this only runs while they are still
// readable, which means any time from marking up to the sweep that would free them.
NEVER_INLINE void CodeBlock::updateAllPredictions(ValueProfileSamples samples)
{
    JSC_REMOVABLE_DEFINITION(Interpreter, &CodeBlock::updateAllPredictions);
    updatePredictionsConcurrently(samples);
    // This reads a butterfly's vector length, which is safe only from the mutator or while the world is stopped.
    updateAllArrayAllocationProfilePredictions();
}

NEVER_INLINE void CodeBlock::updatePredictionsConcurrently(ValueProfileSamples samples)
{
    JSC_REMOVABLE_DEFINITION(Interpreter, &CodeBlock::updatePredictionsConcurrently);
    updateAllNonLazyValueProfilePredictions(samples);
    updateAllLazyValueProfilePredictions();
    updateAllArrayProfilePredictions();
}

bool CodeBlock::shouldOptimizeNowFromBaseline(BytecodeIndex bytecodeIndex)
{
    dataLogLnIf(Options::verboseOSR(), "Considering optimizing ", *this, "...");

    if (m_optimizationDelayCounter >= Options::maximumOptimizationDelay())
        return true;
    
    unsigned numberOfLiveNonArgumentValueProfiles;
    unsigned numberOfSamplesInProfiles;
    updateAllNonLazyValueProfilePredictionsAndCountLiveness(numberOfLiveNonArgumentValueProfiles, numberOfSamplesInProfiles);
    updateAllLazyValueProfilePredictions();
    updateAllArrayProfilePredictions();
    updateAllArrayAllocationProfilePredictions();

    double livenessRate = 1.0;
    if (numberOfNonArgumentValueProfiles())
        livenessRate = static_cast<double>(numberOfLiveNonArgumentValueProfiles) / numberOfNonArgumentValueProfiles();
    double fullnessRate = 1.0;
    if (totalNumberOfValueProfiles())
        fullnessRate = static_cast<double>(numberOfSamplesInProfiles) / ValueProfile::numberOfBuckets / totalNumberOfValueProfiles();

    if (Options::verboseOSR()) {
        dataLogF(
            "Profile hotness: %lf (%u / %u), %lf (%u / %u)\n",
            livenessRate,
            numberOfLiveNonArgumentValueProfiles, numberOfNonArgumentValueProfiles(),
            fullnessRate,
            numberOfSamplesInProfiles, ValueProfile::numberOfBuckets * numberOfNonArgumentValueProfiles());
    }

    double requiredLivenessRate = Options::desiredProfileLivenessRate();
    double requiredFullnessRate = Options::desiredProfileFullnessRate();

    if (unlinkedCodeBlock()->isQuickDFGTierUp()) {
        requiredLivenessRate *= Options::relaxedProfileCoverageFactorForQuickDFGTierUp();
        requiredFullnessRate *= Options::relaxedProfileCoverageFactorForQuickDFGTierUp();
    }

    if (livenessRate >= requiredLivenessRate && fullnessRate >= requiredFullnessRate && static_cast<unsigned>(m_optimizationDelayCounter) + 1 >= Options::minimumOptimizationDelay())
        return true;

#if ENABLE(DFG_JIT)
    if (auto* jitCode = m_jitCode.get(); jitCode && JITCode::isBaselineCode(jitCode->jitType())) {
        // Large functions are optimized once profile coverage stops growing, since the rest may not run
        // soon. One that dispatches over many kinds of input can see one kind for a while, so larger ones
        // must go longer without growth, except at a loop, where waiting only keeps the loop in Baseline.
        auto* baselineJITCode = static_cast<BaselineJITCode*>(jitCode);
        double previousLivenessRate = baselineJITCode->livenessRate();
        double previousFullnessRate = baselineJITCode->fullnessRate();
        if (previousLivenessRate && previousFullnessRate && previousLivenessRate == livenessRate && previousFullnessRate == fullnessRate)
            baselineJITCode->noteCheckWithoutProfileGrowth();
        else
            baselineJITCode->resetChecksWithoutProfileGrowth();

        int32_t bytecodeCost = static_cast<int32_t>(this->bytecodeCost());
        if (static_cast<unsigned>(m_optimizationDelayCounter) + 1 >= Options::minimumOptimizationDelay()
            && bytecodeCost >= Options::valueProfileFillingRateMonitoringBytecodeCost()) {
            unsigned requiredChecks = 1;
            if (int32_t highCost = Options::highCostBaselineProfilingFunctionBytecodeCost(); !bytecodeIndex.offset() && highCost > 0)
                requiredChecks += bytecodeCost / highCost;
            if (baselineJITCode->checksWithoutProfileGrowth() >= requiredChecks)
                return true;
        }
        baselineJITCode->setLivenessRate(livenessRate);
        baselineJITCode->setFullnessRate(fullnessRate);
    }
#else
    UNUSED_PARAM(bytecodeIndex);
#endif

    auto* codeBlock = this;
    CODEBLOCK_LOG_EVENT(codeBlock, "delayOptimizeToDFG", ("insufficient profiling (", livenessRate,  " / ", fullnessRate, ") for ", numberOfNonArgumentValueProfiles(), " ", totalNumberOfValueProfiles()));

    ASSERT(m_optimizationDelayCounter < std::numeric_limits<uint8_t>::max());
    m_optimizationDelayCounter++;
    optimizeAfterWarmUp();
    return false;
}

#if ENABLE(DFG_JIT)
void CodeBlock::tallyFrequentExitSites()
{
    ASSERT(JSC::JITCode::isOptimizingJIT(jitType()));
    ASSERT(JITCode::isBaselineCode(alternative()->jitType()));
    
    CodeBlock* profiledBlock = alternative();
    
    switch (jitType()) {
    case JITType::DFGJIT: {
        auto* jitCode = m_jitCode->dfg();
        if (auto* jitData = dfgJITData()) {
            for (auto& stub : jitData->exitStubs())
                jitCode->m_osrExits.at(stub.exitIndex).considerAddingAsFrequentExitSite(profiledBlock);
        }
        break;
    }

#if ENABLE(FTL_JIT)
    case JITType::FTLJIT: {
        auto* jitCode = m_jitCode->ftl();
        for (auto& stub : jitCode->m_osrExitStubs)
            jitCode->osrExit(stub.exitIndex).considerAddingAsFrequentExitSite(profiledBlock);
        break;
    }
#endif
        
    default:
        RELEASE_ASSERT_NOT_REACHED();
        break;
    }
}

bool CodeBlock::hasOnlyExitedInOwnCode(OnlyCoverageExits onlyCoverageExits)
{
    // Exiting into an inlined callee does not necessarily refresh the predictions the next
    // compile reads from that callee, so such an exit keeps the reoptimization counted.
    bool sawExit = false;
    auto considerExit = [&](const DFG::OSRExitBase& exit) {
        if (!exitKindMayJettison(exit.m_kind))
            return true;
        sawExit = true;
        if (onlyCoverageExits == OnlyCoverageExits::Yes && exit.m_kind != InadequateCoverage)
            return false;
        return !exit.m_codeOriginForExitProfile.inlineCallFrame();
    };
    switch (jitType()) {
    case JITType::DFGJIT: {
        auto* jitCode = m_jitCode->dfg();
        if (auto* jitData = dfgJITData()) {
            for (auto& stub : jitData->exitStubs()) {
                if (!considerExit(jitCode->m_osrExits.at(stub.exitIndex)))
                    return false;
            }
        }
        break;
    }
#if ENABLE(FTL_JIT)
    case JITType::FTLJIT: {
        auto* jitCode = m_jitCode->ftl();
        for (auto& stub : jitCode->m_osrExitStubs) {
            if (!considerExit(jitCode->osrExit(stub.exitIndex)))
                return false;
        }
        break;
    }
#endif
    default:
        break;
    }
    return sawExit;
}
#endif // ENABLE(DFG_JIT)

void CodeBlock::notifyLexicalBindingUpdate()
{
    JSGlobalObject* globalObject = m_globalObject.get();
    JSGlobalLexicalEnvironment* globalLexicalEnvironment = uncheckedDowncast<JSGlobalLexicalEnvironment>(globalObject->globalScope());
    SymbolTable* symbolTable = globalLexicalEnvironment->symbolTable();

    ConcurrentJSLocker locker(m_lock);

    auto isShadowed = [&] (UniquedStringImpl* uid) {
        ConcurrentJSLocker locker(symbolTable->m_lock);
        return symbolTable->contains(locker, uid);
    };

    const auto& instructionStream = instructions();
    for (const auto& instruction : instructionStream) {
        OpcodeID opcodeID = instruction->opcodeID();
        switch (opcodeID) {
        case op_resolve_scope: {
            auto bytecode = instruction->as<OpResolveScope>();
            auto& metadata = bytecode.metadata(this);
            ResolveType originalResolveType = metadata.m_resolveType;
            if (originalResolveType == GlobalProperty || originalResolveType == GlobalPropertyWithVarInjectionChecks) {
                const Identifier& ident = identifier(bytecode.m_var);
                if (isShadowed(ident.impl()))
                    metadata.m_globalLexicalBindingEpoch = 0;
                else
                    metadata.m_globalLexicalBindingEpoch = globalObject->globalLexicalBindingEpoch();
            }
            break;
        }
        default:
            break;
        }
    }
}

#if ENABLE(VERBOSE_VALUE_PROFILE)
void CodeBlock::dumpValueProfiles()
{
    dataLog("ValueProfile for ", *this, ":\n");
    forEachValueProfile([](auto& profile, bool isArgument) {
        if (isArgument)
            dataLogF("   arg: ");
        else
            dataLogF("   bc: ");
        if (!profile.numberOfSamples() && profile.prediction() == SpecNone) {
            dataLogF("<empty>\n");
            continue;
        }
        profile.dump(WTF::dataFile());
        dataLogF("\n");
    });
}
#endif // ENABLE(VERBOSE_VALUE_PROFILE)

unsigned CodeBlock::frameRegisterCount()
{
    switch (jitType()) {
    case JITType::InterpreterThunk:
        return LLInt::frameRegisterCountFor(this);

#if ENABLE(JIT)
    case JITType::BaselineJIT:
        return JIT::frameRegisterCountFor(this->unlinkedCodeBlock());
#endif // ENABLE(JIT)

#if ENABLE(DFG_JIT)
    case JITType::DFGJIT:
    case JITType::FTLJIT:
        return jitCode()->dfgCommon()->frameRegisterCount;
#endif // ENABLE(DFG_JIT)
        
    default:
        RELEASE_ASSERT_NOT_REACHED();
        return 0;
    }
}

int CodeBlock::stackPointerOffset()
{
    return virtualRegisterForLocal(frameRegisterCount() - 1).offset();
}

size_t CodeBlock::predictedMachineCodeSize()
{
    VM* vm = m_vm;
    // This will be called from CodeBlock::CodeBlock before either m_vm or the
    // instructions have been initialized. It's OK to return 0 because what will really
    // matter is the recomputation of this value when the slow path is triggered.
    if (!vm)
        return 0;
    
    if (!*vm->machineCodeBytesPerBytecodeWordForBaselineJIT)
        return 0; // It's as good of a prediction as we'll get.
    
    // Be conservative: return a size that will be an overestimation 84% of the time.
    double multiplier = vm->machineCodeBytesPerBytecodeWordForBaselineJIT->mean() +
        vm->machineCodeBytesPerBytecodeWordForBaselineJIT->standardDeviation();
    
    // Be paranoid: silently reject bogus multipiers. Silently doing the "wrong" thing
    // here is OK, since this whole method is just a heuristic.
    if (multiplier < 0 || multiplier > 1000)
        return 0;
    
    double doubleResult = multiplier * bytecodeCost();
    
    // Be even more paranoid: silently reject values that won't fit into a size_t. If
    // the function is so huge that we can't even fit it into virtual memory then we
    // should probably have some other guards in place to prevent us from even getting
    // to this point.
    if (doubleResult >= maxPlusOne<size_t>)
        return 0;
    
    return static_cast<size_t>(doubleResult);
}

String CodeBlock::nameForRegister(VirtualRegister virtualRegister)
{
    for (auto& constantRegister : m_constantRegisters) {
        if (constantRegister.get().isEmpty())
            continue;
        if (SymbolTable* symbolTable = dynamicDowncast<SymbolTable>(constantRegister.get())) {
            ConcurrentJSLocker locker(symbolTable->m_lock);
            auto end = symbolTable->end(locker);
            for (auto ptr = symbolTable->begin(locker); ptr != end; ++ptr) {
                if (ptr->value.varOffset() == VarOffset(virtualRegister)) {
                    // FIXME: This won't work from the compilation thread.
                    // https://bugs.webkit.org/show_bug.cgi?id=115300
                    return ptr->key.get();
                }
            }
        }
    }
    StringPrintStream out;
    out.print(virtualRegister);
    return out.toString();
}

ValueProfileRef CodeBlock::tryGetValueProfileForBytecodeIndex(BytecodeIndex bytecodeIndex)
{
    auto instruction = instructions().at(bytecodeIndex);
    switch (instruction->opcodeID()) {

#define CASE(Op) \
    case Op::opcodeID: \
        return m_metadata->valueProfileForOffset(instruction->as<Op>().m_valueProfile);

        FOR_EACH_OPCODE_WITH_VALUE_PROFILE(CASE)

#undef CASE

    case op_iterator_open:
        return m_metadata->valueProfileForOffset(valueProfileOffsetFor(instruction->as<OpIteratorOpen>(), bytecodeIndex.checkpoint()));
    case op_async_iterator_open:
        return m_metadata->valueProfileForOffset(valueProfileOffsetFor(instruction->as<OpAsyncIteratorOpen>(), bytecodeIndex.checkpoint()));
    case op_iterator_next:
        return m_metadata->valueProfileForOffset(valueProfileOffsetFor(instruction->as<OpIteratorNext>(), bytecodeIndex.checkpoint()));
    case op_instanceof:
        return m_metadata->valueProfileForOffset(valueProfileOffsetFor(instruction->as<OpInstanceof>(), bytecodeIndex.checkpoint()));

    default:
        return { };

    }
}

SpeculatedType CodeBlock::valueProfilePredictionForBytecodeIndex(BytecodeIndex bytecodeIndex, JSValue* specFailValue)
{
    if (ValueProfileRef valueProfile = tryGetValueProfileForBytecodeIndex(bytecodeIndex)) {
        if (specFailValue)
            valueProfile.computeUpdatedPredictionForExtraValue(*specFailValue);
        return valueProfile.computeUpdatedPrediction();
    }
    return SpecNone;
}

ValueProfileRef CodeBlock::valueProfileForBytecodeIndex(BytecodeIndex bytecodeIndex)
{
    ValueProfileRef profile = tryGetValueProfileForBytecodeIndex(bytecodeIndex);
    ASSERT(profile);
    return profile;
}

void CodeBlock::validate()
{
    BytecodeLivenessAnalysis liveness(this); // Compute directly from scratch so it doesn't effect CodeBlock footprint.
    
    FastBitVector liveAtHead = liveness.getLivenessInfoAtInstruction(this, BytecodeIndex(0));
    
    if (liveAtHead.numBits() != static_cast<size_t>(m_numCalleeLocals)) {
        beginValidationDidFail();
        dataLog("    Wrong number of bits in result!\n");
        dataLog("    Result: ", liveAtHead, "\n");
        dataLog("    Bit count: ", liveAtHead.numBits(), "\n");
        endValidationDidFail();
    }
    
    for (unsigned i = m_numCalleeLocals; i--;) {
        VirtualRegister reg = virtualRegisterForLocal(i);
        
        if (liveAtHead[i]) {
            beginValidationDidFail();
            dataLog("    Variable ", reg, " is expected to be dead.\n");
            dataLog("    Result: ", liveAtHead, "\n");
            endValidationDidFail();
        }
    }

    const auto& instructionStream = instructions();
    for (const auto& instruction : instructionStream) {
        OpcodeID opcode = instruction->opcodeID();
        if (!!baselineAlternative()->handlerForBytecodeIndex(BytecodeIndex(instruction.offset()))) {
            if (opcode == op_catch || opcode == op_enter) {
                // op_catch/op_enter logically represent an entrypoint. Entrypoints are not allowed to be
                // inside of a try block because they are responsible for bootstrapping state. And they
                // are never allowed throw an exception because of this. We rely on this when compiling
                // in the DFG. Because an entrypoint never throws, the bytecode generator will never
                // allow once inside a try block.
                beginValidationDidFail();
                dataLog("    entrypoint not allowed inside a try block.");
                endValidationDidFail();
            }
        }
    }
}

void CodeBlock::beginValidationDidFail()
{
    dataLog("Validation failure in ", *this, ":\n");
    dataLog("\n");
}

void CodeBlock::endValidationDidFail()
{
    dataLog("\n");
    dumpBytecode();
    dataLog("\n");
    dataLog("Validation failure.\n");
    RELEASE_ASSERT_NOT_REACHED();
}

void CodeBlock::addBreakpoint(unsigned numBreakpoints)
{
    m_numBreakpoints += numBreakpoints;
    ASSERT(m_numBreakpoints);
    if (JSC::JITCode::isOptimizingJIT(jitType()))
        jettison(Profiler::JettisonDueToDebuggerBreakpoint);
}

void CodeBlock::setSteppingMode(CodeBlock::SteppingMode mode)
{
    m_steppingMode = mode;
    if (mode == SteppingModeEnabled && JSC::JITCode::isOptimizingJIT(jitType()))
        jettison(Profiler::JettisonDueToDebuggerStepping);
}

int CodeBlock::outOfLineJumpOffset(const JSInstruction* pc)
{
    int offset = bytecodeOffset(pc);
    return m_unlinkedCode->outOfLineJumpOffset(offset);
}

const JSInstruction* CodeBlock::outOfLineJumpTarget(const JSInstruction* pc)
{
    int offset = bytecodeOffset(pc);
    int target = m_unlinkedCode->outOfLineJumpOffset(offset);
    return instructions().at(offset + target).ptr();
}

BinaryArithProfile* CodeBlock::binaryArithProfileForBytecodeIndex(BytecodeIndex bytecodeIndex)
{
    return binaryArithProfileForPC(instructions().at(bytecodeIndex.offset()).ptr());
}

UnaryArithProfile* CodeBlock::unaryArithProfileForBytecodeIndex(BytecodeIndex bytecodeIndex)
{
    return unaryArithProfileForPC(instructions().at(bytecodeIndex.offset()).ptr());
}

BinaryArithProfile* CodeBlock::binaryArithProfileForPC(const JSInstruction* pc)
{
    switch (pc->opcodeID()) {

#define CASE(Op) \
    case Op::opcodeID: \
        return &unlinkedCodeBlock()->binaryArithProfile(pc->as<Op>().m_profileIndex);

        FOR_EACH_OPCODE_WITH_BINARY_ARITH_PROFILE(CASE)

#undef CASE

    default:
        break;
    }

    return nullptr;
}

UnaryArithProfile* CodeBlock::unaryArithProfileForPC(const JSInstruction* pc)
{
    switch (pc->opcodeID()) {

#define CASE(Op) \
    case Op::opcodeID: \
        return &unlinkedCodeBlock()->unaryArithProfile(pc->as<Op>().m_profileIndex);

        FOR_EACH_OPCODE_WITH_UNARY_ARITH_PROFILE(CASE)

#undef CASE

    default:
        return nullptr;

    }
}

#if ENABLE(JIT)
DFG::CapabilityLevel CodeBlock::capabilityLevel()
{
    DFG::CapabilityLevel result = capabilityLevelState();
    if (result != DFG::CapabilityLevelNotSet)
        return result;

    result = computeCapabilityLevel();
    m_capabilityLevelState = result;
    return result;
}
#endif

void CodeBlock::insertBasicBlockBoundariesForControlFlowProfiler()
{
    if (!unlinkedCodeBlock()->hasOpProfileControlFlowBytecodeOffsets())
        return;
    const FixedVector<JSInstructionStream::Offset>& bytecodeOffsets = unlinkedCodeBlock()->opProfileControlFlowBytecodeOffsets();

    size_t offsetsLength = bytecodeOffsets.size();
    auto bytecodeAt = [&](size_t i) {
        auto instruction = instructions().at(bytecodeOffsets[i]);
        RELEASE_ASSERT(instruction->opcodeID() == op_profile_control_flow);
        return instruction->as<OpProfileControlFlow>();
    };

    // Basic blocks nest as the source does: the one of the code block has all of it, and each of the others is a gap in those it is in.
    Vector<BasicBlockLocation::Gap> basicBlocks(offsetsLength, [&](size_t i) {
        auto bytecode = bytecodeAt(i);
        int basicBlockStartOffset = bytecode.m_textOffset;
        int basicBlockEndOffset = bytecode.m_textEndOffset ? bytecode.m_textEndOffset - 1 : sourceOffset() + ownerExecutable()->source().length() - 1;
        // A program with no token starts after its end.
        return BasicBlockLocation::Gap { std::min(basicBlockStartOffset, basicBlockEndOffset), basicBlockEndOffset };
    });

    struct Range {
        int startOffset;
        int endOffset;
        bool isFunction;
    };
    Vector<Range> ranges(offsetsLength, [&](size_t i) {
        return Range { basicBlocks[i].first, basicBlocks[i].second, false };
    });

    // In the original source text of a JavaScript program, function literals form new basic blocks boundaries,
    // but they aren't represented inside the CodeBlock's instruction stream.
    auto appendFunction = [&](const WriteBarrier<FunctionExecutable>& functionExecutable) {
        const UnlinkedFunctionExecutable* executable = functionExecutable->unlinkedExecutable();
        if (executable->hasFunctionRangeInParentSource())
            ranges.append(Range { static_cast<int>(executable->unlinkedFunctionStart()), static_cast<int>(executable->unlinkedFunctionEnd()), true });
    };
    for (const WriteBarrier<FunctionExecutable>& executable : m_functionDecls)
        appendFunction(executable);
    for (const WriteBarrier<FunctionExecutable>& executable : m_functionExprs)
        appendFunction(executable);

    // Of two that start together, the one that the other is in is first.
    std::ranges::sort(ranges, [](const Range& a, const Range& b) {
        return a.startOffset != b.startOffset ? a.startOffset < b.startOffset : a.endOffset > b.endOffset;
    });

    for (size_t i = 0; i < offsetsLength; i++) {
        auto bytecode = bytecodeAt(i);
        auto [basicBlockStartOffset, basicBlockEndOffset] = basicBlocks[i];

        BasicBlockLocation* basicBlockLocation = vm().controlFlowProfiler()->getBasicBlockLocation(ownerExecutable()->sourceID(), basicBlockStartOffset, basicBlockEndOffset);

        Vector<BasicBlockLocation::Gap> gaps;
        auto inner = std::ranges::lower_bound(ranges, basicBlockStartOffset, { }, &Range::startOffset);
        while (inner != ranges.end() && inner->startOffset <= basicBlockEndOffset) {
            if (!inner->isFunction && inner->startOffset == basicBlockStartOffset && inner->endOffset == basicBlockEndOffset) {
                ++inner;
                continue;
            }
            gaps.append({ inner->startOffset, inner->endOffset });
            // What is in a gap is not another one: with each `else if` in the one before it, there would be a gap for each two of them.
            inner = std::ranges::upper_bound(inner, ranges.end(), inner->endOffset, { }, &Range::startOffset);
        }
        basicBlockLocation->insertGaps(gaps);
        basicBlockLocation->setIsInLoopHeader(bytecode.m_isInLoopHeader);

        bytecode.metadata(this).m_basicBlockLocation = basicBlockLocation;
    }
}

#if ENABLE(JIT)
std::optional<CodeOrigin> CodeBlock::findPC(void* pc)
{
    // The sampling profiler can read a stale stack slot that holds a CodeBlock whose compilation has not finished.
    if (!m_jitCode)
        return std::nullopt;

    if (auto* pcToCodeOriginMap = m_jitCode->pcToCodeOriginMap()) {
        if (std::optional<CodeOrigin> codeOrigin = pcToCodeOriginMap->findPC(pc))
            return codeOrigin;
    }

    {
        ConcurrentJSLocker locker(m_lock);
        std::optional<CodeOrigin> result;
        forEachPropertyInlineCache([&](PropertyInlineCache& propertyCache) {
            if (propertyCache.containsPC(pc)) {
                result = propertyCache.codeOrigin;
                return IterationStatus::Done;
            }
            return IterationStatus::Continue;
        });
        if (result)
            return result;
    }

    return m_jitCode->findPC(this, pc);
}
#endif // ENABLE(JIT)

std::optional<BytecodeIndex> CodeBlock::bytecodeIndexFromCallSiteIndex(CallSiteIndex callSiteIndex)
{
    std::optional<BytecodeIndex> bytecodeIndex;
    JITType jitType = this->jitType();
    if (jitType == JITType::InterpreterThunk || jitType == JITType::BaselineJIT)
        bytecodeIndex = callSiteIndex.bytecodeIndex();
    else if (jitType == JITType::DFGJIT || jitType == JITType::FTLJIT) {
#if ENABLE(DFG_JIT)
        RELEASE_ASSERT(canGetCodeOrigin(callSiteIndex));
        CodeOrigin origin = codeOrigin(callSiteIndex);
        bytecodeIndex = origin.bytecodeIndex();
#else
        RELEASE_ASSERT_NOT_REACHED();
#endif
    }

    return bytecodeIndex;
}

bool CodeBlock::checkIfJITThresholdReached()
{
#if ENABLE(JIT)
    if (JITWorklist* worklist = JITWorklist::existingGlobalWorklistOrNull()) {
        if (worklist->isCompiled(*m_vm, JITCompilationKey(m_unlinkedCode.get(), JITCompilationMode::Baseline)))
            return true;
    }
#endif
    return m_unlinkedCode->llintExecuteCounter().checkIfThresholdCrossedAndSet(this, jitType() == JITType::BaselineJIT ? 1 : vm().startupJITDeferralScale());
}

void CodeBlock::jitSoon()
{
    m_unlinkedCode->llintExecuteCounter().setNewThreshold(unlinkedCodeBlock()->thresholdForJIT(Options::thresholdForJITSoon()), this);
}

void CodeBlock::jitNextInvocation()
{
    m_unlinkedCode->llintExecuteCounter().setNewThreshold(0, this);
}

CodePtr<JSEntryPtrTag> CodeBlock::addressForCallConcurrently(const ConcurrentJSLocker&, ArityCheckMode arityCheck) const
{
    if (!m_jitCode)
        return nullptr;
    return m_jitCode->addressForCall(arityCheck);
}

#if ENABLE(FTL_JIT)
static unsigned approximateBytecodeCostForFTLNodes(unsigned numberOfCompiledDFGNodes)
{
    return numberOfCompiledDFGNodes * Options::ratioFTLNodesToBytecodeCost();
}
#endif

unsigned CodeBlock::bytecodeCost() const
{
#if ENABLE(FTL_JIT)
    if (jitType() == JITType::FTLJIT) {
        if (auto* jitCode = static_cast<FTL::JITCode*>(m_jitCode.get()))
            return std::min(approximateBytecodeCostForFTLNodes(jitCode->numberOfCompiledDFGNodes()), m_bytecodeCost);
    }
#endif
    return m_bytecodeCost;
}

unsigned CodeBlock::bytecodeCostForFTLInlining() const
{
#if ENABLE(FTL_JIT)
    if (jitType() == JITType::FTLJIT)
        return bytecodeCost();

    const CodeBlock* baseline = m_alternative ? m_alternative.get() : this;
    if (baseline->jitType() == JITType::BaselineJIT) {
        if (unsigned numberOfCompiledFTLNodes = static_cast<BaselineJITCode*>(baseline->m_jitCode.get())->numberOfCompiledFTLNodes())
            return std::min(approximateBytecodeCostForFTLNodes(numberOfCompiledFTLNodes), m_bytecodeCost);
    }
#endif
    return m_bytecodeCost;
}

bool CodeBlock::hasInstalledVMTrapsBreakpoints() const
{
#if ENABLE(SIGNAL_BASED_VM_TRAPS)
    // This function may be called from a signal handler. We need to be
    // careful to not call anything that is not signal handler safe, e.g.
    // we should not perturb the refCount of m_jitCode.
    if (!canInstallVMTrapBreakpoints())
        return false;
    return m_jitCode->dfgCommon()->hasInstalledVMTrapsBreakpoints();
#else
    return false;
#endif
}

bool CodeBlock::canInstallVMTrapBreakpoints() const
{
#if ENABLE(SIGNAL_BASED_VM_TRAPS)
    // This function may be called from a signal handler. We need to be
    // careful to not call anything that is not signal handler safe, e.g.
    // we should not perturb the refCount of m_jitCode.
    if (!JSC::JITCode::isOptimizingJIT(jitType()))
        return false;
    if (m_jitCode->isUnlinked())
        return false;
    return true;
#else
    return false;
#endif
}

bool CodeBlock::installVMTrapBreakpoints()
{
#if ENABLE(SIGNAL_BASED_VM_TRAPS)
    // This function may be called from a signal handler. We need to be
    // careful to not call anything that is not signal handler safe, e.g.
    // we should not perturb the refCount of m_jitCode.
    if (!canInstallVMTrapBreakpoints())
        return false;
    auto& commonData = *m_jitCode->dfgCommon();
    commonData.installVMTrapBreakpoints(this);
    return true;
#else
    UNREACHABLE_FOR_PLATFORM();
    return false;
#endif
}

void CodeBlock::dumpMathICStats()
{
#if ENABLE(MATH_IC_STATS)
    double numAdds = 0.0;
    double totalAddSize = 0.0;
    double numMuls = 0.0;
    double totalMulSize = 0.0;
    double numNegs = 0.0;
    double totalNegSize = 0.0;
    double numSubs = 0.0;
    double totalSubSize = 0.0;

    auto countICs = [&] (CodeBlock*) {
        // FIXME: We need to re-implement this using JITCode.
    };
    heap()->forEachCodeBlock(countICs);

    dataLog("Num Adds: ", numAdds, "\n");
    dataLog("Total Add size in bytes: ", totalAddSize, "\n");
    dataLog("Average Add size: ", totalAddSize / numAdds, "\n");
    dataLog("\n");
    dataLog("Num Muls: ", numMuls, "\n");
    dataLog("Total Mul size in bytes: ", totalMulSize, "\n");
    dataLog("Average Mul size: ", totalMulSize / numMuls, "\n");
    dataLog("\n");
    dataLog("Num Negs: ", numNegs, "\n");
    dataLog("Total Neg size in bytes: ", totalNegSize, "\n");
    dataLog("Average Neg size: ", totalNegSize / numNegs, "\n");
    dataLog("\n");
    dataLog("Num Subs: ", numSubs, "\n");
    dataLog("Total Sub size in bytes: ", totalSubSize, "\n");
    dataLog("Average Sub size: ", totalSubSize / numSubs, "\n");

    dataLog("-----------------------\n");
#endif
}

void setPrinter(Printer::PrintRecord& record, CodeBlock* codeBlock)
{
    Printer::setPrinter(record, toUTF8CString(codeBlock));
}

} // namespace JSC

namespace WTF {
    
void printInternal(PrintStream& out, JSC::CodeBlock* codeBlock)
{
    if (!codeBlock) [[unlikely]] {
        out.print("<null codeBlock>");
        return;
    }
    out.print(*codeBlock);
}
    
} // namespace WTF

WTF_ALLOW_UNSAFE_BUFFER_USAGE_END
