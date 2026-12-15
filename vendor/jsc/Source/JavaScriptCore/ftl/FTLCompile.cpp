/*
 * Copyright (C) 2015-2021 Apple Inc. All rights reserved.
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
#include "FTLCompile.h"

#if ENABLE(FTL_JIT)

#include "AirCode.h"
#include "AirDisassembler.h"
#include "AirStackSlot.h"
#include "B3Generate.h"
#include "B3Value.h"
#include "B3ValueInlines.h"
#include "CodeBlockWithJITType.h"
#include "CCallHelpers.h"
#include "DFGGraph.h"
#include "DFGGraphSafepoint.h"
#include "DFGNode.h"
#include "FTLJITCode.h"
#include "InlineCallFrame.h"
#include "JITThunks.h"
#include "LLIntEntrypoint.h"
#include "LLIntThunks.h"
#include "LinkBuffer.h"
#include "Options.h"
#include "PCToCodeOriginMap.h"
#include "ThunkGenerators.h"

namespace JSC::FTL {

using namespace DFG;

static void collectIRDumpDebugInfo(State& state, DFG::Graph& graph, CodeBlock* codeBlock)
{
    if (!Options::useIRDump() || !state.proc->needsPCToOriginMap())
        return;

    auto debugInfo = makeUnique<IRDumpDebugInfo>(codeBlock->inferredName());
    auto nodeToLineIndex = graph.collectIRDumpDebugInfo(*debugInfo);

    auto& originMap = state.proc->pcToOriginMap();
    void* codeStart = state.b3CodeLinkBuffer->entrypoint<DisassemblyPtrTag>().untaggedPtr();

    DFG::Node* current = nullptr;
    uint32_t currentLineIndex = 0;
    std::optional<uint32_t> currentCodeOffset;
    auto flush = [&] {
        if (currentCodeOffset)
            debugInfo->codeEntries.append({ currentCodeOffset.value(), currentLineIndex });
        current = nullptr;
        currentLineIndex = 0;
        currentCodeOffset = std::nullopt;
    };

    auto append = [&](DFG::Node* node, uint32_t codeOffset, uint32_t lineIndex) {
        if (current != node)
            flush();
        current = node;
        currentLineIndex = lineIndex;
        if (!currentCodeOffset)
            currentCodeOffset = codeOffset;
    };

    for (auto& range : originMap.ranges()) {
        auto origin = range.origin;
        if (!origin || !origin.isDFGOrigin())
            continue;
        DFG::Node* node = origin.dfgOrigin();
        if (!node)
            continue;

        auto it = nodeToLineIndex.find(node);
        if (it == nodeToLineIndex.end())
            continue;

        auto location = state.b3CodeLinkBuffer->locationOf<DisassemblyPtrTag>(range.label);
        uint32_t codeOffset = static_cast<uint32_t>(location.dataLocation<uintptr_t>() - reinterpret_cast<uintptr_t>(codeStart));
        append(node, codeOffset, it->value);
    }
    flush();

    state.b3CodeLinkBuffer->setIRDumpDebugInfo(WTF::move(debugInfo));
}

static void collectSourceCodeDumpDebugInfo(State& state, CodeBlock* codeBlock)
{
    if (!Options::useSourceCodeDump() || !state.proc->needsPCToOriginMap())
        return;

    auto debugInfo = makeUnique<SourceCodeDumpDebugInfo>(codeBlock->inferredName());

    auto& originMap = state.proc->pcToOriginMap();
    void* codeStart = state.b3CodeLinkBuffer->entrypoint<DisassemblyPtrTag>().untaggedPtr();

    CodeOrigin currentOrigin;
    std::optional<uint32_t> currentCodeOffset;
    LineColumn currentLineColumn;
    SourceProvider* currentProvider = nullptr;
    auto flush = [&] {
        if (currentCodeOffset && currentProvider)
            debugInfo->codeEntries.append({ currentCodeOffset.value(), currentLineColumn, *currentProvider });
        currentOrigin = CodeOrigin();
        currentCodeOffset = std::nullopt;
        currentLineColumn = { };
        currentProvider = nullptr;
    };

    for (auto& range : originMap.ranges()) {
        auto origin = range.origin;
        if (!origin || !origin.isDFGOrigin())
            continue;
        DFG::Node* node = origin.dfgOrigin();
        if (!node)
            continue;

        CodeOrigin codeOrigin = node->origin.semantic;
        if (!codeOrigin.isSet())
            continue;

        if (currentOrigin == codeOrigin)
            continue;

        flush();

        InlineCallFrame* inlineCallFrame = codeOrigin.inlineCallFrame();
        CodeBlock* originCodeBlock = inlineCallFrame
            ? inlineCallFrame->baselineCodeBlock.get()
            : codeBlock;
        if (!originCodeBlock)
            continue;

        BytecodeIndex bytecodeIndex = codeOrigin.bytecodeIndex();
        if (bytecodeIndex.offset() >= originCodeBlock->instructionsSize())
            continue;

        currentOrigin = codeOrigin;
        currentLineColumn = originCodeBlock->lineColumnForBytecodeIndexConcurrently(bytecodeIndex);
        currentProvider = originCodeBlock->ownerExecutable()->source().provider();

        auto location = state.b3CodeLinkBuffer->locationOf<DisassemblyPtrTag>(range.label);
        currentCodeOffset = static_cast<uint32_t>(location.dataLocation<uintptr_t>() - reinterpret_cast<uintptr_t>(codeStart));
    }
    flush();

    state.b3CodeLinkBuffer->setSourceCodeDumpDebugInfo(WTF::move(debugInfo));
}

void compile(State& state, Safepoint::Result& safepointResult)
{
    Graph& graph = state.graph;
    CodeBlock* codeBlock = graph.m_codeBlock;
    VM& vm = graph.m_vm;

    if (shouldDumpDisassembly() || vm.m_perBytecodeProfiler)
        state.proc->code().setDisassembler(makeUniqueWithoutFastMallocCheck<B3::Air::Disassembler>());

    if (!shouldDumpDisassembly() && !verboseCompilationEnabled() && !Options::verboseValidationFailure() && !graph.compilation() && !state.proc->needsPCToOriginMap())
        graph.freeDFGIRAfterLowering();

    {
        GraphSafepoint safepoint(state.graph, safepointResult);
        B3::prepareForGeneration(*state.proc);
    }
    if (safepointResult.didGetCancelled())
        return;
    RELEASE_ASSERT(!state.graph.m_vm.heap.worldIsStopped());
    
    if (state.allocationFailed)
        return;
    
    RegisterAtOffsetList registerOffsets = state.proc->calleeSaveRegisterAtOffsetList();
    dataLogLnIf(shouldDumpDisassembly(), tierName, "Unwind info for ", CodeBlockWithJITType(codeBlock, JITType::FTLJIT), ": ", registerOffsets);
    state.jitCode->m_calleeSaveRegisters = RegisterAtOffsetList(WTF::move(registerOffsets));
    ASSERT(!(state.proc->frameSize() % sizeof(EncodedJSValue)));
    state.jitCode->common.frameRegisterCount = state.proc->frameSize() / sizeof(EncodedJSValue);

    int localsOffset =
        state.capturedValue->offsetFromFP() / sizeof(EncodedJSValue) + graph.m_nextMachineLocal;
    dataLogLnIf(shouldDumpDisassembly(),
        tierName,
        "localsOffset = ", localsOffset, " for stack slot: ",
        pointerDump(state.capturedValue), " at ", RawPointer(state.capturedValue));
    
    for (unsigned i = graph.m_inlineVariableData.size(); i--;) {
        InlineCallFrame* inlineCallFrame = graph.m_inlineVariableData[i].inlineCallFrame;
        
        if (inlineCallFrame->argumentCountRegister.isValid())
            inlineCallFrame->argumentCountRegister += localsOffset;
        
        for (unsigned argument = inlineCallFrame->m_argumentsWithFixup.size(); argument-- > 1;) {
            inlineCallFrame->m_argumentsWithFixup[argument] =
                inlineCallFrame->m_argumentsWithFixup[argument].withLocalsOffset(localsOffset);
        }
        
        if (inlineCallFrame->isClosureCall) {
            inlineCallFrame->calleeRecovery =
                inlineCallFrame->calleeRecovery.withLocalsOffset(localsOffset);
        }

    }

    // Note that the scope register could be invalid here if the original code had CallDirectEval but it
    // got killed. That's because it takes the CallDirectEval to cause the scope register to be kept alive
    // unless the debugger is also enabled.
    if (graph.needsScopeRegister() && codeBlock->scopeRegister().isValid())
        codeBlock->setScopeRegister(codeBlock->scopeRegister() + localsOffset);

    state.jitCode->setOSRExitLocalsOffset(localsOffset);
    for (OSRExitDescriptor& descriptor : state.jitCode->osrExitDescriptors) {
        for (ExitTimeObjectMaterialization* materialization : descriptor.m_materializations)
            materialization->accountForLocalsOffset(localsOffset);
    }

    // We will add exception handlers while generating.
    codeBlock->clearExceptionHandlers();

    CCallHelpers jit(codeBlock);
    {
        GraphSafepoint safepoint(state.graph, safepointResult, true);
        B3::generate(*state.proc, jit);
    }
    if (safepointResult.didGetCancelled())
        return;

    // Emit the exception handler.
    *state.exceptionHandler = jit.label();
    jit.jumpThunk(CodeLocationLabel(vm.getCTIStub(CommonJITThunkID::HandleException).template retaggedCode<NoPtrTag>()));

    CCallHelpers::Label mainPathLabel = state.proc->code().entrypointLabel(0);
    CCallHelpers::Label entryLabel = mainPathLabel;
    CCallHelpers::Label arityCheckLabel = mainPathLabel;

    // Generating entrypoints.
    switch (state.graph.m_plan.mode()) {
    case JITCompilationMode::FTL: {
        bool requiresArityFixup = codeBlock->numParameters() != 1;
        if (codeBlock->codeType() == FunctionCode && requiresArityFixup) {
            CCallHelpers::JumpList mainPathJumps;

            arityCheckLabel = jit.label();
            jit.load32(CCallHelpers::calleeFrameLowWordSlot(CallFrameSlot::argumentCountIncludingThis).withOffset(sizeof(CallerFrameAndPC) - prologueStackPointerDelta()), GPRInfo::argumentGPR2);
            mainPathJumps.append(jit.branch32(CCallHelpers::AboveOrEqual, GPRInfo::argumentGPR2, CCallHelpers::TrustedImm32(codeBlock->numParameters())));

            unsigned numberOfParameters = codeBlock->numParameters();
            CCallHelpers::JumpList stackOverflowWithEntry;
            jit.getArityPadding(vm, numberOfParameters, GPRInfo::argumentGPR2, GPRInfo::argumentGPR0, GPRInfo::argumentGPR1, GPRInfo::argumentGPR3, stackOverflowWithEntry);

#if CPU(X86_64)
            jit.pop(GPRInfo::argumentGPR1);
#else
            jit.tagPtr(NoPtrTag, CCallHelpers::linkRegister);
            jit.move(CCallHelpers::linkRegister, GPRInfo::argumentGPR1);
#endif
            jit.nearCallThunk(CodeLocationLabel { LLInt::arityFixup() });
#if CPU(X86_64)
            jit.push(GPRInfo::argumentGPR1);
#else
            jit.move(GPRInfo::argumentGPR1, CCallHelpers::linkRegister);
            jit.untagPtr(NoPtrTag, CCallHelpers::linkRegister);
            jit.validateUntaggedPtr(CCallHelpers::linkRegister, GPRInfo::argumentGPR0);
#endif
            mainPathJumps.append(jit.jump());

            stackOverflowWithEntry.link(&jit);
            jit.emitFunctionPrologue();
            jit.jumpThunk(CodeLocationLabel(vm.getCTIStub(CommonJITThunkID::ThrowStackOverflowAtPrologue).retaggedCode<NoPtrTag>()));
            mainPathJumps.linkTo(mainPathLabel, &jit);
        }
        break;
    }

    case JITCompilationMode::FTLForOSREntry: {
        // We jump to here straight from DFG code, after having boxed up all of the
        // values into the scratch buffer. Everything should be good to go - at this
        // point we've even done the stack check. Basically we just have to make the
        // call to the B3-generated code.
        entryLabel = jit.label();
        arityCheckLabel = entryLabel;
        jit.emitFunctionEpilogue();
        jit.untagReturnAddress();
        jit.jump().linkTo(mainPathLabel, &jit);
        break;
    }

    default:
        RELEASE_ASSERT_NOT_REACHED();
        break;
    }

    state.b3CodeLinkBuffer = makeUnique<LinkBuffer>(jit, codeBlock, LinkBuffer::Profile::FTL, JITCompilationCanFail);

    if (state.b3CodeLinkBuffer->didFailToAllocate()) {
        state.allocationFailed = true;
        return;
    }

    collectIRDumpDebugInfo(state, graph, codeBlock);
    collectSourceCodeDumpDebugInfo(state, codeBlock);

    // The VM may have begun to ask for the mapping after this procedure was generated without one.
    if (state.proc->needsPCToOriginMap() && vm.shouldBuilderPCToCodeOriginMapping()) {
        B3::PCToOriginMap originMap = state.proc->releasePCToOriginMap();
        state.jitCode->common.m_pcToCodeOriginMap = makeUnique<PCToCodeOriginMap>(PCToCodeOriginMapBuilder(PCToCodeOriginMapBuilder::JSCodeOriginMap, vm, WTF::move(originMap)), *state.b3CodeLinkBuffer);
    }

    state.jitCode->initializeAddressForCall(state.b3CodeLinkBuffer->locationOf<JSEntryPtrTag>(entryLabel));
    state.jitCode->initializeAddressForArityCheck(state.b3CodeLinkBuffer->locationOf<JSEntryPtrTag>(arityCheckLabel));
    state.jitCode->initializeB3Byproducts(state.proc->releaseByproducts());

    for (auto pair : state.graph.m_entrypointIndexToCatchBytecodeIndex) {
        BytecodeIndex catchBytecodeIndex = pair.value;
        unsigned entrypointIndex = pair.key;
        Vector<FlushFormat> argumentFormats = state.graph.m_argumentFormats[entrypointIndex];
        state.graph.appendCatchEntrypoint(catchBytecodeIndex, state.b3CodeLinkBuffer->locationOf<ExceptionHandlerPtrTag>(state.proc->code().entrypointLabel(entrypointIndex)), WTF::move(argumentFormats));
    }
    state.jitCode->common.finalizeCatchEntrypoints(WTF::move(state.graph.m_catchEntrypoints));

    if (shouldDumpDisassembly())
        state.dumpDisassembly(WTF::dataFile(), *state.b3CodeLinkBuffer);

    Profiler::Compilation* compilation = graph.compilation();
    if (compilation) [[unlikely]] {
        compilation->addDescription(
            Profiler::OriginStack(),
            toUTF8CString("Generated FTL DFG IR for ", CodeBlockWithJITType(codeBlock, JITType::FTLJIT), ", instructions size = ", graph.m_codeBlock->instructionsSize(), ":\n"));

        graph.ensureSSADominators();
        graph.ensureSSANaturalLoops();

        constexpr auto prefix = "    "_s;

        DumpContext dumpContext;
        StringPrintStream out;
        DFG::Node* lastNode = nullptr;
        for (size_t blockIndex = 0; blockIndex < graph.numBlocks(); ++blockIndex) {
            DFG::BasicBlock* block = graph.block(blockIndex);
            if (!block)
                continue;

            graph.dumpBlockHeader(out, prefix, block, Graph::DumpLivePhisOnly, &dumpContext);
            compilation->addDescription(Profiler::OriginStack(), out.toUTF8CString());
            out.reset();

            for (size_t nodeIndex = 0; nodeIndex < block->size(); ++nodeIndex) {
                DFG::Node* node = block->at(nodeIndex);

                Profiler::OriginStack stack;

                if (node->origin.semantic.isSet()) {
                    stack = Profiler::OriginStack(
                        *vm.m_perBytecodeProfiler, codeBlock, node->origin.semantic);
                }

                if (graph.dumpCodeOrigin(out, prefix, lastNode, node, &dumpContext)) {
                    compilation->addDescription(stack, out.toUTF8CString());
                    out.reset();
                }

                graph.dump(out, prefix, node, &dumpContext);
                compilation->addDescription(stack, out.toUTF8CString());
                out.reset();

                if (node->origin.semantic.isSet())
                    lastNode = node;
            }
        }

        dumpContext.dump(out, prefix);
        compilation->addDescription(Profiler::OriginStack(), out.toUTF8CString());
        out.reset();

        out.print("\n\n\n    FTL B3/Air Disassembly:\n");
        compilation->addDescription(Profiler::OriginStack(), out.toUTF8CString());
        out.reset();

        state.dumpDisassembly(out, *state.b3CodeLinkBuffer, [&] (DFG::Node*) {
            compilation->addDescription({ }, out.toUTF8CString());
            out.reset();
        });
        compilation->addDescription({ }, out.toUTF8CString());
        out.reset();

        state.jitCode->common.compilation = compilation;
    }

}

} // namespace JSC::FTL

#endif // ENABLE(FTL_JIT)

