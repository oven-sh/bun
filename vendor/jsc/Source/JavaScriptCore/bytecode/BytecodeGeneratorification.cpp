/*
 * Copyright (C) 2016 Yusuke Suzuki <utatane.tea@gmail.com>
 * Copyright (C) 2016-2021 Apple Inc. All rights reserved.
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
 * THIS SOFTWARE IS PROVIDED BY APPLE INC. AND ITS CONTRIBUTORS ``AS IS''
 * AND ANY EXPRESS OR IMPLIED WARRANTIES, INCLUDING, BUT NOT LIMITED TO,
 * THE IMPLIED WARRANTIES OF MERCHANTABILITY AND FITNESS FOR A PARTICULAR
 * PURPOSE ARE DISCLAIMED. IN NO EVENT SHALL APPLE INC. OR ITS CONTRIBUTORS
 * BE LIABLE FOR ANY DIRECT, INDIRECT, INCIDENTAL, SPECIAL, EXEMPLARY, OR
 * CONSEQUENTIAL DAMAGES (INCLUDING, BUT NOT LIMITED TO, PROCUREMENT OF
 * SUBSTITUTE GOODS OR SERVICES; LOSS OF USE, DATA, OR PROFITS; OR BUSINESS
 * INTERRUPTION) HOWEVER CAUSED AND ON ANY THEORY OF LIABILITY, WHETHER IN
 * CONTRACT, STRICT LIABILITY, OR TORT (INCLUDING NEGLIGENCE OR OTHERWISE)
 * ARISING IN ANY WAY OUT OF THE USE OF THIS SOFTWARE, EVEN IF ADVISED OF
 * THE POSSIBILITY OF SUCH DAMAGE.
 */

#include "config.h"
#include "BytecodeGeneratorification.h"

#include "AbstractModuleRecord.h"
#include "BytecodeDumper.h"
#include "BytecodeGeneratorInlines.h"
#include "BytecodeLivenessAnalysisInlines.h"
#include "BytecodeRewriter.h"
#include "BytecodeStructs.h"
#include "BytecodeUseDef.h"
#include "JSAsyncFunctionGenerator.h"
#include "JSAsyncGenerator.h"
#include "JSGenerator.h"
#include "Label.h"
#include "StrongInlines.h"
#include "UnlinkedCodeBlockGenerator.h"
#include "UnlinkedMetadataTableInlines.h"
#include <wtf/HashMap.h>
#include <wtf/PriorityQueue.h>

namespace JSC {

static unsigned firstGeneratorFrameSlotIndex(SourceParseMode parseMode)
{
    switch (parseMode) {
    case SourceParseMode::GeneratorBodyMode:
        return JSGenerator::firstFrameSlotIndex;
    case SourceParseMode::AsyncGeneratorBodyMode:
        return JSAsyncGenerator::firstFrameSlotIndex;
    case SourceParseMode::AsyncFunctionBodyMode:
    case SourceParseMode::AsyncArrowFunctionBodyMode:
        return JSAsyncFunctionGenerator::firstFrameSlotIndex;
    default:
        RELEASE_ASSERT_NOT_REACHED();
        return 0;
    }
}

unsigned numberOfGeneratorFrameSlots(UnlinkedCodeBlock* codeBlock)
{
    unsigned result = 0;
    for (const auto& instruction : codeBlock->instructions()) {
        if (instruction->is<OpSaveGeneratorLocals>())
            result = std::max(result, instruction->as<OpSaveGeneratorLocals>().m_numberOfSlots);
    }
    return result;
}

struct YieldData {
    JSInstructionStream::Offset point { 0 };
    VirtualRegister argument { 0 };
    FastBitVector liveness;
    bool found { false }; // The bytecode optimizer may have removed an unreachable op_yield, leaving a hole in the numbering.
    unsigned numberOfSlots { 0 };
};

class BytecodeGeneratorification {
public:
    typedef Vector<YieldData> Yields;

    BytecodeGeneratorification(BytecodeGenerator& bytecodeGenerator, UnlinkedCodeBlockGenerator* codeBlock, JSInstructionStreamWriter& instructions, SymbolTable* moduleEnvironmentSymbolTable)
        : m_bytecodeGenerator(bytecodeGenerator)
        , m_codeBlock(codeBlock)
        , m_instructions(instructions)
        , m_graph(m_codeBlock, m_instructions)
        , m_moduleEnvironmentSymbolTable(codeBlock->vm(), moduleEnvironmentSymbolTable)
    {
        for (const auto& instruction : m_instructions) {
            switch (instruction->opcodeID()) {
            case op_enter: {
                m_enterPoint = instruction.offset();
                break;
            }

            case op_yield: {
                auto bytecode = instruction->as<OpYield>();
                unsigned liveCalleeLocalsIndex = bytecode.m_yieldPoint;
                if (liveCalleeLocalsIndex >= m_yields.size())
                    m_yields.grow(liveCalleeLocalsIndex + 1);
                YieldData& data = m_yields[liveCalleeLocalsIndex];
                data.point = instruction.offset();
                data.argument = bytecode.m_argument;
                data.found = true;
                break;
            }

            default:
                break;
            }
        }
    }

    void run();

    NODELETE BytecodeGraph& graph() LIFETIME_BOUND { return m_graph; }

    NODELETE const Yields& yields() const LIFETIME_BOUND
    {
        return m_yields;
    }

    NODELETE Yields& yields() LIFETIME_BOUND
    {
        return m_yields;
    }

    NODELETE JSInstructionStream::Ref enterPoint() const
    {
        return m_instructions.at(m_enterPoint);
    }

    NODELETE const JSInstructionStream& instructions() const
    {
        return m_instructions;
    }

private:
    // The handler of the instructions from here to the next range.
    struct HandlerRange {
        unsigned start;
        UnlinkedHandlerInfo* handler;
    };
    Vector<HandlerRange> findHandlerRanges();

    BytecodeGenerator& m_bytecodeGenerator;
    JSInstructionStream::Offset m_enterPoint;
    UnlinkedCodeBlockGenerator* m_codeBlock;
    JSInstructionStreamWriter& m_instructions;
    BytecodeGraph m_graph;
    Yields m_yields;
    Strong<SymbolTable> m_moduleEnvironmentSymbolTable;
};

class GeneratorLivenessAnalysis : public BytecodeLivenessPropagation {
public:
    GeneratorLivenessAnalysis(BytecodeGeneratorification& generatorification)
        : m_generatorification(generatorification)
    {
    }

    void run(UnlinkedCodeBlockGenerator* codeBlock, JSInstructionStreamWriter& instructions)
    {
        // Perform modified liveness analysis to determine which locals are live at the merge points.
        // This produces the conservative results for the question, "which variables should be saved and resumed?".

        runLivenessFixpoint(codeBlock, instructions, m_generatorification.graph());

        for (YieldData& data : m_generatorification.yields()) {
            if (!data.found)
                continue;
            data.liveness = getLivenessInfoAtInstruction(codeBlock, instructions, m_generatorification.graph(), BytecodeIndex(m_generatorification.instructions().at(data.point).next().offset()));
        }
    }

private:
    BytecodeGeneratorification& m_generatorification;
};

auto BytecodeGeneratorification::findHandlerRanges() -> Vector<HandlerRange>
{
    Vector<unsigned> handlersByStart;
    Vector<unsigned> boundaries;
    for (unsigned i = 0; i < m_codeBlock->numberOfExceptionHandlers(); ++i) {
        UnlinkedHandlerInfo& handler = m_codeBlock->exceptionHandler(i);
        if (handler.start >= handler.end)
            continue;
        handlersByStart.append(i);
        boundaries.append(handler.start);
        boundaries.append(handler.end);
    }
    std::ranges::sort(handlersByStart, { }, [&](unsigned i) {
        return m_codeBlock->exceptionHandler(i).start;
    });
    std::ranges::sort(boundaries);

    Vector<HandlerRange> ranges;
    // Of the handlers that cover an instruction, the first one listed is the innermost.
    PriorityQueue<unsigned, std::greater<unsigned>> openHandlers;
    size_t next = 0;
    for (unsigned boundary : boundaries) {
        for (; next < handlersByStart.size() && m_codeBlock->exceptionHandler(handlersByStart[next]).start <= boundary; ++next)
            openHandlers.enqueue(handlersByStart[next]);
        while (!openHandlers.isEmpty() && m_codeBlock->exceptionHandler(openHandlers.peek()).end <= boundary)
            openHandlers.dequeue();
        UnlinkedHandlerInfo* handler = openHandlers.isEmpty() ? nullptr : &m_codeBlock->exceptionHandler(openHandlers.peek());
        if (ranges.isEmpty() || ranges.last().handler != handler)
            ranges.append({ boundary, handler });
    }
    return ranges;
}

void BytecodeGeneratorification::run()
{
    // We calculate the liveness at each merge point. This gives us the information which registers should be saved and resumed conservatively.

    {
        GeneratorLivenessAnalysis pass(*this);
        pass.run(m_codeBlock, m_instructions);
    }

    {
        Vector<YieldData*> yieldsBySlots;
        for (YieldData& data : m_yields) {
            if (!data.found)
                continue;
            data.numberOfSlots = data.liveness.bitCount();
            if (data.numberOfSlots)
                yieldsBySlots.append(&data);
        }
        std::ranges::stable_sort(yieldsBySlots, [](const YieldData* a, const YieldData* b) {
            return a->numberOfSlots > b->numberOfSlots;
        });

        Vector<HandlerRange> handlerRanges;
        if (!yieldsBySlots.isEmpty())
            handlerRanges = findHandlerRanges();

        Vector<unsigned> worklist;
        FastBitVector visited(m_graph.size());
        auto visit = [&](unsigned blockIndex) {
            if (visited[blockIndex])
                return;
            visited[blockIndex] = true;
            worklist.append(blockIndex);
        };
        auto scan = [&](JSBytecodeBasicBlock& block, unsigned offset, unsigned slotsInUse) {
            unsigned end = block.leaderOffset() + block.totalLength();
            auto nextRange = std::ranges::upper_bound(handlerRanges, offset, { }, &HandlerRange::start);
            if (nextRange != handlerRanges.begin())
                --nextRange;
            while (offset < end) {
                auto instruction = m_instructions.at(offset);
                for (; nextRange != handlerRanges.end() && nextRange->start <= offset; ++nextRange) {
                    if (nextRange->handler)
                        visit(m_graph.findBasicBlockWithLeaderOffset(nextRange->handler->target)->index());
                }
                if (instruction->is<OpYield>()) {
                    YieldData& data = m_yields[instruction->as<OpYield>().m_yieldPoint];
                    data.numberOfSlots = std::max(data.numberOfSlots, slotsInUse);
                    return;
                }
                offset += instruction->size();
            }
            for (unsigned successor : block.successors())
                visit(successor);
        };

        for (YieldData* data : yieldsBySlots) {
            unsigned liveLocals = data->liveness.bitCount();
            scan(*m_graph.findBasicBlockForBytecodeOffset(data->point), data->point + m_instructions.at(data->point)->size(), liveLocals);
            while (!worklist.isEmpty()) {
                JSBytecodeBasicBlock& block = m_graph[worklist.takeLast()];
                scan(block, block.leaderOffset(), liveLocals);
            }
        }
    }

    BytecodeRewriter rewriter(m_bytecodeGenerator, m_graph, m_codeBlock, m_instructions);

    // Setup the global switch for the generator.
    {
        auto nextToEnterPoint = enterPoint().next();
        unsigned switchTableIndex = m_codeBlock->numberOfUnlinkedSwitchJumpTables();
        VirtualRegister state = virtualRegisterForArgumentIncludingThis(static_cast<int32_t>(JSGenerator::Argument::State));
        auto& jumpTable = m_codeBlock->addUnlinkedSwitchJumpTable();
        jumpTable.m_min = 0;
        jumpTable.m_branchOffsets = FixedVector<int32_t>(m_yields.size() + 1);
        std::ranges::fill(jumpTable.m_branchOffsets, 0);
        jumpTable.add(0, nextToEnterPoint.offset());
        // A yield the bytecode optimizer removed as unreachable can never be resumed at; give its state the default
        // target so the table has no holes (a 0 entry would be rebased into a jump to op_enter).
        for (unsigned i = 0; i < m_yields.size(); ++i)
            jumpTable.add(i + 1, m_yields[i].found ? m_yields[i].point : nextToEnterPoint.offset());
        jumpTable.m_defaultOffset = nextToEnterPoint.offset();

        rewriter.insertFragmentBefore(nextToEnterPoint, [&] (BytecodeRewriter::Fragment& fragment) {
            fragment.appendInstruction<OpSwitchImm>(switchTableIndex, state);
        });

    }
    VirtualRegister frame;
    unsigned firstSlot = 0;
    if (m_moduleEnvironmentSymbolTable) {
        unsigned maxLiveLocals = 0;
        for (const YieldData& data : m_yields)
            maxLiveLocals = std::max<unsigned>(maxLiveLocals, data.liveness.bitCount());
        frame = virtualRegisterForArgumentIncludingThis(static_cast<int32_t>(AbstractModuleRecord::Argument::Frame));
        firstSlot = m_moduleEnvironmentSymbolTable->scopeSize();
        if (maxLiveLocals)
            m_moduleEnvironmentSymbolTable->didUseScopeOffset(ScopeOffset(firstSlot + maxLiveLocals - 1));
    } else {
        frame = virtualRegisterForArgumentIncludingThis(static_cast<int32_t>(JSGenerator::Argument::Generator));
        firstSlot = firstGeneratorFrameSlotIndex(m_codeBlock->parseMode());
    }

    HashMap<BitVector, unsigned> bitVectorIndices;
    for (const YieldData& data : m_yields) {
        if (!data.found)
            continue;
        auto instruction = m_instructions.at(data.point);
        unsigned liveLocals = data.liveness.bitCount();
        unsigned liveLocalsIndex = 0;
        unsigned firstValueProfile = 0;
        if (data.numberOfSlots) {
            BitVector liveness(data.liveness);
            liveLocalsIndex = bitVectorIndices.ensure(liveness, [&] {
                return m_codeBlock->addBitVector(BitVector(liveness));
            }).iterator->value;
        }
        // Bun: asked for as one run, so that a table whose operations share one profile (UnlinkedMetadataTable::addValueProfiles())
        // has a bucket for each local that op_restore_generator_locals profiles.
        if (liveLocals)
            firstValueProfile = m_bytecodeGenerator.nextValueProfileIndices(liveLocals);

        rewriter.insertFragmentBefore(instruction, [&](BytecodeRewriter::Fragment& fragment) {
            if (data.numberOfSlots)
                fragment.appendInstruction<OpSaveGeneratorLocals>(frame, liveLocalsIndex, firstSlot, data.numberOfSlots);
            fragment.appendInstruction<OpRet>(data.argument);
        });

        rewriter.replaceBytecodeWithFragment(instruction, [&] (BytecodeRewriter::Fragment& fragment) {
            if (liveLocals)
                fragment.appendInstruction<OpRestoreGeneratorLocals>(frame, liveLocalsIndex, firstSlot, firstValueProfile);
        });
    }


    rewriter.execute();
}

void performGeneratorification(BytecodeGenerator& bytecodeGenerator, UnlinkedCodeBlockGenerator* codeBlock, JSInstructionStreamWriter& instructions, SymbolTable* moduleEnvironmentSymbolTable)
{
    if (Options::dumpBytecodesBeforeGeneratorification()) [[unlikely]] {
        dataLogLn("Bytecodes before generatorification");
        CodeBlockBytecodeDumper<UnlinkedCodeBlockGenerator>::dumpBlock(codeBlock, instructions, WTF::dataFile());
    }

    BytecodeGeneratorification pass(bytecodeGenerator, codeBlock, instructions, moduleEnvironmentSymbolTable);
    pass.run();

    if (Options::dumpBytecodesBeforeGeneratorification()) [[unlikely]] {
        dataLogLn("Bytecodes after generatorification");
        CodeBlockBytecodeDumper<UnlinkedCodeBlockGenerator>::dumpBlock(codeBlock, instructions, WTF::dataFile());
    }
}

} // namespace JSC
