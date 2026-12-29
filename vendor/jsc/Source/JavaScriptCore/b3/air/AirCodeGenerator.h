/*
 * Copyright (C) 2026 Apple Inc. All rights reserved.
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

#pragma once

#if ENABLE(B3_JIT)

#include "AirBasicBlock.h"
#include "AirCode.h"
#include "AirCustom.h"
#include "AirGenerate.h"
#include "AirGenerationContext.h"
#include "AirInst.h"
#include "AirOpcode.h"
#include "AirOpcodeUtils.h"
#include "B3PCToOriginMap.h"
#include "B3Procedure.h"
#include "CCallHelpers.h"
#include <array>
#include <span>
#include <wtf/Compiler.h>
#include <wtf/MathExtras.h>
#include <wtf/StdLibExtras.h>

namespace JSC::B3::Air {

#if HAVE(MUST_TAIL_CALL)
#define AIR_GENERATE_PRESERVE_NONE PRESERVE_NONE
struct GenerateDispatchTable;
using GenerateHandler = void (AIR_GENERATE_PRESERVE_NONE *)(std::span<Inst>, CCallHelpers&, GenerationContext&, const GenerateDispatchTable&);
#define AIR_GENERATE_HANDLER_PARAMS std::span<Inst> insts, CCallHelpers& jit, GenerationContext& context, const GenerateDispatchTable& dispatchTable
#define AIR_GENERATE_UNUSED_DISPATCH_PARAMS() do { UNUSED_PARAM(dispatchTable); } while (false)
#define AIR_GENERATE_NEXT() do { \
    if (insts.size() <= 1) [[unlikely]] \
        MUST_TAIL_CALL return CodeGenerator::generateEndOfSpan(insts, jit, context, dispatchTable); \
    insts = insts.subspan(1); \
    MUST_TAIL_CALL return dispatchTable[insts.front().kind.opcode](insts, jit, context, dispatchTable); \
} while (false)
#else
#define AIR_GENERATE_PRESERVE_NONE
using GenerateHandler = void (*)(std::span<Inst>, CCallHelpers&, GenerationContext&);
#define AIR_GENERATE_HANDLER_PARAMS std::span<Inst> insts, CCallHelpers& jit, GenerationContext& context
#define AIR_GENERATE_UNUSED_DISPATCH_PARAMS() do { } while (false)
#define AIR_GENERATE_NEXT() do { UNUSED_PARAM(insts); return; } while (false)
#endif

#define AIR_GENERATE_GOTO_NEXT() do { \
    if (opgenHiddenTruth()) \
        goto dispatchNext; \
} while (false)

struct GenerateDispatchTable {
    // Power-of-two size so dispatch masks the opcode bitfield into range instead of emitting
    // a hardened std::array bounds check and trap on every tail-call dispatch.
    static constexpr size_t size = roundUpToPowerOfTwo(numOpcodes);
    std::array<GenerateHandler, size> handlers;

    ALWAYS_INLINE GenerateHandler operator[](Opcode opcode) const { return handlers[static_cast<size_t>(opcode) & (size - 1)]; }
};

struct CodeGenerator {
    static const GenerateDispatchTable s_dispatchTable;

    static ALWAYS_INLINE Arg* inlineArgsData(Inst& inst LIFETIME_BOUND) { return inst.inlineArgsData(); }
    static ALWAYS_INLINE Arg* outOfLineArgsData(Inst& inst LIFETIME_BOUND) { return inst.outOfLineArgsData(); }
    static ALWAYS_INLINE Arg* argsData(Inst& inst LIFETIME_BOUND) { return inst.argsData(); }

    static NEVER_INLINE NO_RETURN_DUE_TO_CRASH AIR_GENERATE_PRESERVE_NONE void generateUnreachable(AIR_GENERATE_HANDLER_PARAMS)
    {
        UNUSED_PARAM(insts);
        UNUSED_PARAM(jit);
        UNUSED_PARAM(context);
        AIR_GENERATE_UNUSED_DISPATCH_PARAMS();
        RELEASE_ASSERT_NOT_REACHED();
    }

#if HAVE(MUST_TAIL_CALL)
    static ALWAYS_INLINE Origin originOf(const Inst& inst)
    {
        return inst.origin ? inst.origin->origin() : Origin();
    }

    static ALWAYS_INLINE void recordOrigin(Inst& inst, CCallHelpers& jit, GenerationContext& context)
    {
        context.code->proc().pcToOriginMap().appendItem(jit.labelIgnoringWatchpoints(), originOf(inst));
    }

    static ALWAYS_INLINE void linkJump(GenerationContext& context, CCallHelpers& jit, const CCallHelpers::Jump& jump, BasicBlock* target)
    {
        if (context.blockLabels[target]->isSet()) {
            jump.linkTo(*context.blockLabels[target], &jit);
            return;
        }
        context.blockJumps[target].append(jump);
    }

    static NEVER_INLINE void linkTerminalJump(GenerationContext& context, CCallHelpers& jit, const CCallHelpers::Jump& jump)
    {
        BasicBlock* block = context.currentBlock;
        switch (block->numSuccessors()) {
        case 1:
            linkJump(context, jit, jump, block->successorBlock(0));
            break;
        case 2:
            linkJump(context, jit, jump, block->successorBlock(0));
            if (block->successorBlock(1) != context.nextBlock)
                linkJump(context, jit, jit.jump(), block->successorBlock(1));
            break;
        default:
            RELEASE_ASSERT_NOT_REACHED();
            break;
        }
    }

    static NEVER_INLINE void generatePrologue(Code& code, unsigned entrypointIndex, CCallHelpers& jit, GenerationContext& context)
    {
        Ref { code.prologueGeneratorForEntrypoint(entrypointIndex) }->run(jit, code, context);
    }

    static NEVER_INLINE AIR_GENERATE_PRESERVE_NONE void generateNextBlock(AIR_GENERATE_HANDLER_PARAMS)
    {
        UNUSED_PARAM(insts);
        BasicBlock* block = context.nextBlock;
        if (!block) [[unlikely]] {
            AIR_GENERATE_UNUSED_DISPATCH_PARAMS();
            return;
        }
        Code& code = *context.code;
        context.currentBlock = block;
        context.nextBlock = code.findNextBlock(block);
        context.indexInBlock = UINT_MAX;
        context.blockJumps[block].link(&jit);
        *context.blockLabels[block] = jit.label();
        if (std::optional<unsigned> entrypointIndex = code.entrypointIndex(block)) [[unlikely]] {
            ASSERT(code.isEntrypoint(block));
            generatePrologue(code, *entrypointIndex, jit, context);
        } else
            ASSERT(!code.isEntrypoint(block));
        std::span<Inst> blockInsts = block->insts().mutableSpan();
        MUST_TAIL_CALL return dispatchTable[blockInsts.front().kind.opcode](blockInsts, jit, context, dispatchTable);
    }

    static NEVER_INLINE AIR_GENERATE_PRESERVE_NONE void generateEndOfSpan(AIR_GENERATE_HANDLER_PARAMS)
    {
        if (context.currentBlock && context.currentBlock->size() && insts.data() == &context.currentBlock->last()) [[unlikely]]
            RELEASE_ASSERT_NOT_REACHED();
        UNUSED_PARAM(jit);
        AIR_GENERATE_UNUSED_DISPATCH_PARAMS();
    }

    static AIR_GENERATE_PRESERVE_NONE void generateOp_Jump(AIR_GENERATE_HANDLER_PARAMS)
    {
        BasicBlock* block = context.currentBlock;
        if (block->successorBlock(0) != context.nextBlock)
            linkJump(context, jit, jit.jump(), block->successorBlock(0));
        MUST_TAIL_CALL return generateNextBlock(insts, jit, context, dispatchTable);
    }

    static AIR_GENERATE_PRESERVE_NONE void generateOp_JumpWithOrigins(AIR_GENERATE_HANDLER_PARAMS)
    {
        BasicBlock* block = context.currentBlock;
        if (block->successorBlock(0) != context.nextBlock) {
            recordOrigin(*insts.data(), jit, context);
            linkJump(context, jit, jit.jump(), block->successorBlock(0));
        }
        MUST_TAIL_CALL return generateNextBlock(insts, jit, context, dispatchTable);
    }

    static AIR_GENERATE_PRESERVE_NONE void generateOp_Return(AIR_GENERATE_HANDLER_PARAMS)
    {
        context.code->emitEpilogue(jit);
        MUST_TAIL_CALL return generateNextBlock(insts, jit, context, dispatchTable);
    }

    static AIR_GENERATE_PRESERVE_NONE void generateOp_Oops(AIR_GENERATE_HANDLER_PARAMS)
    {
        jit.oops();
        MUST_TAIL_CALL return generateNextBlock(insts, jit, context, dispatchTable);
    }

    static AIR_GENERATE_PRESERVE_NONE void generateOp_TerminalBranch(AIR_GENERATE_HANDLER_PARAMS)
    {
        BasicBlock* block = context.currentBlock;
        context.indexInBlock = block->size() - 1;
        CCallHelpers::Jump jump = insts.data()->generate(jit, context);
        ASSERT(jump.isSet());
        linkTerminalJump(context, jit, jump);
        MUST_TAIL_CALL return generateNextBlock(insts, jit, context, dispatchTable);
    }

    static NEVER_INLINE AIR_GENERATE_PRESERVE_NONE void generateRecordOriginSlowAndDispatch(AIR_GENERATE_HANDLER_PARAMS)
    {
        context.code->proc().pcToOriginMap().appendItemSlow(jit.labelIgnoringWatchpoints(), originOf(*insts.data()));
        MUST_TAIL_CALL return s_dispatchTable[insts.data()->kind.opcode](insts, jit, context, dispatchTable);
    }

    static NEVER_INLINE AIR_GENERATE_PRESERVE_NONE void generateRecordOriginAndDispatch(AIR_GENERATE_HANDLER_PARAMS)
    {
        if (!context.code->proc().pcToOriginMap().tryAppendItemFast(jit.labelIgnoringWatchpoints(), originOf(*insts.data()))) [[unlikely]]
            MUST_TAIL_CALL return generateRecordOriginSlowAndDispatch(insts, jit, context, dispatchTable);
        MUST_TAIL_CALL return s_dispatchTable[insts.data()->kind.opcode](insts, jit, context, dispatchTable);
    }
#endif

    static AIR_GENERATE_PRESERVE_NONE void generateOp_Patch(AIR_GENERATE_HANDLER_PARAMS)
    {
        BasicBlock* block = context.currentBlock;
        ASSERT(block);
        context.indexInBlock = block->size() - insts.size();
        CCallHelpers::Jump jump = PatchCustom::generate(*insts.data(), jit, context);
#if HAVE(MUST_TAIL_CALL)
        if (insts.size() == 1) [[unlikely]] {
            if (jump.isSet()) [[unlikely]]
                linkTerminalJump(context, jit, jump);
            MUST_TAIL_CALL return generateNextBlock(insts, jit, context, dispatchTable);
        }
#endif
        ASSERT_UNUSED(jump, !jump.isSet());
        AIR_GENERATE_NEXT();
    }

    static NEVER_INLINE CCallHelpers::Jump generateNonTerminal(Inst& inst, CCallHelpers& jit, GenerationContext& context)
    {
#if HAVE(MUST_TAIL_CALL)
        s_dispatchTable[inst.kind.opcode](singleElementSpan(inst), jit, context, s_dispatchTable);
#else
        s_dispatchTable[inst.kind.opcode](singleElementSpan(inst), jit, context);
#endif
        return CCallHelpers::Jump();
    }
};

#if HAVE(MUST_TAIL_CALL)
constexpr GenerateDispatchTable makeGenerateWithOriginsDispatchTable()
{
    GenerateDispatchTable table { };
    for (unsigned i = 0; i < numOpcodes; ++i)
        table.handlers[i] = CodeGenerator::generateRecordOriginAndDispatch;
    for (unsigned i = numOpcodes; i < GenerateDispatchTable::size; ++i)
        table.handlers[i] = CodeGenerator::generateUnreachable;
    table.handlers[Opcode::Jump] = CodeGenerator::generateOp_JumpWithOrigins;
    return table;
}

inline constexpr GenerateDispatchTable g_generateWithOriginsDispatchTable = makeGenerateWithOriginsDispatchTable();
#endif

} // namespace JSC::B3::Air

#endif // ENABLE(B3_JIT)
