/*
 * Copyright (C) 2015-2026 Apple Inc. All rights reserved.
 * Copyright (C) 2014-2026 the V8 project authors. All rights reserved.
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
#include "B3LowerToAir.h"

#if ENABLE(B3_JIT)

#include "AirBlockEntryClobberSpecial.h"
#include "AirBlockInsertionSet.h"
#include "AirCCallSpecial.h"
#include "AirCCallingConvention.h"
#include "AirCode.h"
#include "AirEmitShuffle.h"
#include "AirExtendedForms.h"
#include "AirFixSpillsAfterTerminals.h"
#include "AirHelpers.h"
#include "AirInsertionSet.h"
#include "AirInstInlines.h"
#include "AirPrintSpecial.h"
#include "B3ArgumentRegValue.h"
#include "B3AtomicValue.h"
#include "B3BlockWorklist.h"
#include "B3CCallValue.h"
#include "B3CheckSpecial.h"
#include "B3Commutativity.h"
#include "B3CompareChains.h"
#include "B3Dominators.h"
#include "B3ExtractValue.h"
#include "B3FenceValue.h"
#include "B3ImmediateForms.h"
#include "B3MemoryValueInlines.h"
#include "B3PatchpointSpecial.h"
#include "B3PatchpointValue.h"
#include "B3PhaseScope.h"
#include "B3PhiChildren.h"
#include "B3Procedure.h"
#include "B3ProcedureInlines.h"
#include "B3SlotBaseValue.h"
#include "B3UpsilonValue.h"
#include "B3UseCounts.h"
#include "B3ValueInlines.h"
#include "B3Variable.h"
#include "B3VariableValue.h"
#include "B3WasmAddressValue.h"
#include "SIMDShuffle.h"
#include <wtf/IndexMap.h>
#include <wtf/IndexSet.h>
#include <wtf/Scope.h>
#include <wtf/StdLibExtras.h>
#include <wtf/TZoneMallocInlines.h>

// On Windows, there's macros for these which interfere with the opcodes. The
// undefs have to follow every #include: <windows.h> defines them, so anything
// that pulls it in later would put them back.
#pragma push_macro("RotateLeft32")
#pragma push_macro("RotateLeft64")
#pragma push_macro("RotateRight32")
#pragma push_macro("RotateRight64")
#pragma push_macro("StoreFence")
#pragma push_macro("LoadFence")
#pragma push_macro("MemoryFence")

#undef RotateLeft32
#undef RotateLeft64
#undef RotateRight32
#undef RotateRight64
#undef StoreFence
#undef LoadFence
#undef MemoryFence

#if !ASSERT_ENABLED
IGNORE_RETURN_TYPE_WARNINGS_BEGIN
#endif

WTF_ALLOW_UNSAFE_BUFFER_USAGE_BEGIN

namespace JSC::B3 {

namespace {

namespace B3LowerToAirInternal {
static constexpr bool verbose = false;
}

using Arg = Air::Arg;
using Inst = Air::Inst;
using Code = Air::Code;
using Tmp = Air::Tmp;

using Air::moveForType;
using Air::relaxedMoveForType;

// FIXME: We wouldn't need this if Air supported Width modifiers in Air::Kind.
// https://bugs.webkit.org/show_bug.cgi?id=169247
#define OPCODE_FOR_WIDTH(opcode, width) ( \
    (width) == Width8 ? Air::opcode ## 8 : \
    (width) == Width16 ? Air::opcode ## 16 :    \
    (width) == Width32 ? Air::opcode ## 32 :    \
    Air::opcode ## 64)
#define OPCODE_FOR_CANONICAL_WIDTH(opcode, width) ( \
    (width) == Width64 ? Air::opcode ## 64 : Air::opcode ## 32)

class LowerToAir {
public:
    LowerToAir(Procedure& procedure)
        : m_valueToTmp(procedure.values().size())
        , m_phiToTmp(procedure.values().size())
        , m_blockToBlock(procedure.size())
        , m_useCounts(procedure)
        , m_dominators(procedure.dominators())
        , m_procedure(procedure)
        , m_code(procedure.code())
        , m_blockInsertionSet(m_code)
#if CPU(X86_64)
        , m_eax(X86Registers::eax)
        , m_ecx(X86Registers::ecx)
        , m_edx(X86Registers::edx)
#endif
    {
    }

    void run()
    {
        using namespace Air;
        for (B3::BasicBlock* block : m_procedure)
            m_blockToBlock[block] = m_code.addBlock(block->frequency());

        auto ensureTupleTmps = [&] (Value* tupleValue, auto& hashTable) {
            hashTable.ensure(tupleValue, [&] {
                const auto tuple = m_procedure.tupleForType(tupleValue->type());
                Vector<Tmp> tmps(tuple.size());

                for (unsigned i = 0; i < tuple.size(); ++i)
                    tmps[i] = tmpForType(tuple[i]);
                return tmps;
            });
        };

        for (Value* value : m_procedure.values()) {
            switch (value->opcode()) {
            case Phi: {
                if (value->type().isTuple()) {
                    ensureTupleTmps(value, m_tuplePhiToTmps);
                    ensureTupleTmps(value, m_tupleValueToTmps);
                    break;
                }

                m_phiToTmp[value] = m_code.newTmp(value->resultBank());
                if (B3LowerToAirInternal::verbose)
                    dataLog("Phi tmp for ", *value, ": ", m_phiToTmp[value], "\n");
                break;
            }
            case Patchpoint:
            case B3::CCall:
            case BottomTuple: {
                if (value->type().isTuple())
                    ensureTupleTmps(value, m_tupleValueToTmps);
                break;
            }
            case ArgumentReg: {
                Reg reg = value->as<ArgumentRegValue>()->argumentReg();
                if (m_procedure.policy().addressing.namesPinnedRegistersDirectly && reg.isGPR() && m_code.isPinned(reg) && reg != Reg(MacroAssembler::framePointerRegister))
                    m_valueToTmp[value] = Tmp(reg);
                break;
            }
            default:
                break;
            }
        }

        RELEASE_ASSERT(m_procedure.variables().isEmpty());

        if (m_procedure.policy().selection.extendsInstructionSelection)
            findPhisKeptZeroExtended();

        // Figure out which blocks are not rare.
        m_fastWorklist.push(m_procedure[0]);
        while (B3::BasicBlock* block = m_fastWorklist.pop()) {
            for (B3::FrequentedBlock& successor : block->successors()) {
                if (!successor.isRare())
                    m_fastWorklist.push(successor.block());
            }
        }

        m_procedure.resetValueOwners(); // Used by crossesInterference().

        // Lower defs before uses on a global level. This is a good heuristic to lock down a
        // hoisted address expression before we duplicate it back into the loop.
        for (B3::BasicBlock* block : m_procedure.cachedBlocksInPreOrder()) {
            m_block = block;

            m_isRare = !m_fastWorklist.saw(block);

            if (B3LowerToAirInternal::verbose)
                dataLog("Lowering Block ", *block, ":\n");
            
            // Make sure that the successors are set up correctly.
            for (B3::FrequentedBlock successor : block->successors()) {
                m_blockToBlock[block]->successors().append(
                    Air::FrequentedBlock(m_blockToBlock[successor.block()], successor.frequency()));
            }

            // Process blocks in reverse order so we see uses before defs. That's what allows us
            // to match patterns effectively.
            for (unsigned i = block->size(); i--;) {
                m_index = i;
                m_value = block->at(i);
                if (m_locked.contains(m_value))
                    continue;
                m_insts.beginGroup();
                if (B3LowerToAirInternal::verbose)
                    dataLog("Lowering ", deepDump(m_procedure, m_value), ":\n");
                lower();
                if (B3LowerToAirInternal::verbose) {
                    for (Inst& inst : m_insts.last().mutableSpan().subspan(m_insts.starts.last()))
                        dataLog("    ", inst, "\n");
                }
            }

            finishAppendingInstructions(m_blockToBlock[block]);
        }

        insertBlockEntryClobbers();

        m_blockInsertionSet.execute();

        Air::InsertionSet insertionSet(m_code);
        for (Inst& inst : m_prologue)
            insertionSet.insertInst(0, WTF::move(inst));
        insertionSet.execute(m_code[0]);
    }

private:
    void insertBlockEntryClobbers()
    {
        if (!m_procedure.hasEverAdded(Patchpoint))
            return;
        IndexMap<B3::BasicBlock*, RegisterSet> clobbersAtEntry(m_procedure.size());
        bool hasClobbers = false;
        for (B3::BasicBlock* block : m_procedure) {
            auto* patchpoint = block->last()->as<PatchpointValue>();
            if (!patchpoint || !patchpoint->numberOfSuccessorClobbers())
                continue;
            for (unsigned i = 0; i < block->numSuccessors(); ++i) {
                RegisterSet clobbers = patchpoint->lateClobberedOnSuccessor(i);
                if (clobbers.isEmpty())
                    continue;
                clobbersAtEntry[block->successorBlock(i)].merge(clobbers);
                hasClobbers = true;
            }
        }
        if (!hasClobbers)
            return;
        Air::InsertionSet insertionSet(m_code);
        Vector<std::pair<RegisterSet, Air::Special*>, 2> specials;
        auto specialFor = [&](const RegisterSet& clobbers) {
            for (auto& [registers, special] : specials) {
                if (registers == clobbers)
                    return special;
            }
            Air::Special* special = m_code.addSpecial(makeUnique<Air::BlockEntryClobberSpecial>(clobbers));
            specials.append({ clobbers, special });
            return special;
        };
        for (B3::BasicBlock* block : m_procedure) {
            if (clobbersAtEntry[block].isEmpty())
                continue;
            Inst inst(Air::Patch, block->at(0), Arg::special(specialFor(clobbersAtEntry[block])));
            inst.fillForms();
            insertionSet.insertInst(0, WTF::move(inst));
            insertionSet.execute(m_blockToBlock[block]);
        }
    }

    NODELETE bool shouldCopyPropagate(Value* value)
    {
        switch (value->opcode()) {
        case Trunc:
        case Identity:
        case Opaque:
            return true;
        case VectorExtractLane: {
            // If VectorExtractLane meets the following conditions,
            //   1. an operand is f32x4 or f64x2
            //   2. extracting lane is 0
            // this is effectively the same to Trunc for V128.
            SIMDValue* simdValue = value->as<SIMDValue>();
            auto lane = simdValue->simdLane();
            return simdValue->immediate() == 0 && (lane == SIMDLane::f32x4 || lane == SIMDLane::f64x2);
        }
        default:
            return false;
        }
    }

    template<typename... Arguments>
    bool isValidForm(Air::Opcode opcode, Arguments... kinds) const
    {
        if (!m_procedure.policy().selection.extendsInstructionSelection && Air::isExtendedForm(opcode, kinds...))
            return false;
        return Air::isValidForm(m_code.targetFeatures(), opcode, kinds...);
    }

    class ArgPromise {
        WTF_MAKE_NONCOPYABLE(ArgPromise);
    public:
        ArgPromise() { }

        ArgPromise(const Arg& arg, Value* valueToLock = nullptr)
            : m_arg(arg)
            , m_value(valueToLock)
        {
        }
        
        NODELETE void swap(ArgPromise& other)
        {
            std::swap(m_arg, other.m_arg);
            std::swap(m_value, other.m_value);
            std::swap(m_wasConsumed, other.m_wasConsumed);
            std::swap(m_wasWrapped, other.m_wasWrapped);
            std::swap(m_traps, other.m_traps);
            std::swap(m_trapOrigin, other.m_trapOrigin);
        }
        
        ArgPromise(ArgPromise&& other)
        {
            swap(other);
        }
        
        NODELETE ArgPromise& operator=(ArgPromise&& other)
        {
            swap(other);
            return *this;
        }
        
        ~ArgPromise()
        {
            if (m_wasConsumed)
                RELEASE_ASSERT(m_wasWrapped);
        }
        
        NODELETE void setTraps(bool value)
        {
            m_traps = value;
        }

        void setTrapOrigin(Value* value)
        {
            m_trapOrigin = value;
        }

        NODELETE static ArgPromise tmp(Value* value)
        {
            ArgPromise result;
            result.m_value = value;
            return result;
        }

        explicit operator bool() const { return m_arg || m_value; }

        NODELETE Arg::Kind kind() const
        {
            if (!m_arg && m_value)
                return Arg::Tmp;
            return m_arg.kind();
        }

        NODELETE const Arg& peek() const
        {
            return m_arg;
        }

        Arg consume(LowerToAir& lower)
        {
            m_wasConsumed = true;
            if (!m_arg && m_value)
                return lower.tmp(m_value);
            if (m_value)
                lower.commitInternal(m_value);
            return m_arg;
        }
        
        template<typename... Args>
        Inst inst(Args&&... args)
        {
            Inst result(std::forward<Args>(args)...);
            result.kind.effects |= m_traps;
            if (m_trapOrigin)
                result.origin = m_trapOrigin;
            m_wasWrapped = true;
            return result;
        }
        
    private:
        // Three forms:
        // Everything null: invalid.
        // Arg non-null, value null: just use the arg, nothing special.
        // Arg null, value non-null: it's a tmp, pin it when necessary.
        // Arg non-null, value non-null: use the arg, lock the value.
        Arg m_arg;
        Value* m_value { nullptr };
        bool m_wasConsumed { false };
        bool m_wasWrapped { false };
        bool m_traps { false };
        Value* m_trapOrigin { nullptr };
    };

    // Consider using tmpPromise() in cases where you aren't sure that you want to pin the value yet.
    // Here are three canonical ways of using tmp() and tmpPromise():
    //
    // Idiom #1: You know that you want a tmp() and you know that it will be valid for the
    // instruction you're emitting.
    //
    //     append(Foo, tmp(bar));
    //
    // Idiom #2: You don't know if you want to use a tmp() because you haven't determined if the
    // instruction will accept it, so you query first. Note that the call to tmp() happens only after
    // you are sure that you will use it.
    //
    //     if (isValidForm(Foo, Arg::Tmp))
    //         append(Foo, tmp(bar))
    //
    // Idiom #3: Same as Idiom #2, but using tmpPromise. Notice that this calls consume() only after
    // it's sure it will use the tmp. That's deliberate. Also note that you're required to pass any
    // Inst you create with consumed promises through that promise's inst() function.
    //
    //     ArgPromise promise = tmpPromise(bar);
    //     if (isValidForm(Foo, promise.kind()))
    //         append(promise.inst(Foo, promise.consume(*this)))
    //
    // In both idiom #2 and idiom #3, we don't pin the value to a temporary except when we actually
    // emit the instruction. Both tmp() and tmpPromise().consume(*this) will pin it. Pinning means
    // that we will henceforth require that the value of 'bar' is generated as a separate
    // instruction. We don't want to pin the value to a temporary if we might change our minds, and
    // pass an address operand representing 'bar' to Foo instead.
    //
    // Because tmp() pins, the following is not an idiom you should use:
    //
    //     Tmp tmp = this->tmp(bar);
    //     if (isValidForm(Foo, tmp.kind()))
    //         append(Foo, tmp);
    //
    // That's because if isValidForm() returns false, you will have already pinned the 'bar' to a
    // temporary. You might later want to try to do something like loadPromise(), and that will fail.
    // This arises in operations that have both a Addr,Tmp and Tmp,Addr forms. The following code
    // seems right, but will actually fail to ever match the Tmp,Addr form because by then, the right
    // value is already pinned.
    //
    //     auto tryThings = [this] (const Arg& left, const Arg& right) {
    //         if (isValidForm(Foo, left.kind(), right.kind()))
    //             return Inst(Foo, m_value, left, right);
    //         return Inst();
    //     };
    //     if (Inst result = tryThings(loadAddr(left), tmp(right)))
    //         return result;
    //     if (Inst result = tryThings(tmp(left), loadAddr(right))) // this never succeeds.
    //         return result;
    //     return Inst(Foo, m_value, tmp(left), tmp(right));
    //
    // If you imagine that loadAddr(value) is just loadPromise(value).consume(*this), then this code
    // will run correctly - it will generate OK code - but the second form is never matched.
    // loadAddr(right) will never succeed because it will observe that 'right' is already pinned.
    // Of course, it's exactly because of the risky nature of such code that we don't have a
    // loadAddr() helper and require you to balance ArgPromise's in code like this. Such code will
    // work fine if written as:
    //
    //     auto tryThings = [this] (ArgPromise& left, ArgPromise& right) {
    //         if (isValidForm(Foo, left.kind(), right.kind()))
    //             return left.inst(right.inst(Foo, m_value, left.consume(*this), right.consume(*this)));
    //         return Inst();
    //     };
    //     if (Inst result = tryThings(loadPromise(left), tmpPromise(right)))
    //         return result;
    //     if (Inst result = tryThings(tmpPromise(left), loadPromise(right)))
    //         return result;
    //     return Inst(Foo, m_value, tmp(left), tmp(right));
    //
    // Notice that we did use tmp in the fall-back case at the end, because by then, we know for sure
    // that we want a tmp. But using tmpPromise in the tryThings() calls ensures that doing so
    // doesn't prevent us from trying loadPromise on the same value.
    Tmp tmp(Value* value)
    {
        Tmp& tmp = m_valueToTmp[value];
        if (!tmp) {
            while (shouldCopyPropagate(value))
                value = value->child(0);

            if (value->opcode() == FramePointer)
                return Tmp(GPRInfo::callFrameRegister);

            Tmp& realTmp = m_valueToTmp[value];
            if (!realTmp) {
                realTmp = m_code.newTmp(value->resultBank());
                if (m_procedure.isFastConstant(value->key()))
                    m_code.addFastTmp(realTmp);
                if (B3LowerToAirInternal::verbose)
                    dataLog("Tmp for ", *value, ": ", realTmp, "\n");
            }
            tmp = realTmp;
        }
        return tmp;
    }

    NODELETE ArgPromise tmpPromise(Value* value)
    {
        return ArgPromise::tmp(value);
    }

    NODELETE Tmp tmpForType(Type type)
    {
        return m_code.newTmp(bankForType(type));
    }

    const Vector<Tmp>& tmpsForTuple(Value* tupleValue)
    {
        ASSERT(tupleValue->type().isTuple());

        switch (tupleValue->opcode()) {
        case Phi:
        case Patchpoint:
        case B3::CCall:
        case BottomTuple: {
            return m_tupleValueToTmps.find(tupleValue)->value;
        }
        default:
            break;
        }
        RELEASE_ASSERT_NOT_REACHED();
    }

    NODELETE bool canBeInternal(Value* value)
    {
        // If one of the internal things has already been computed, then we don't want to cause
        // it to be recomputed again.
        if (m_valueToTmp[value])
            return false;
        
        // We require internals to have only one use - us. It's not clear if this should be numUses() or
        // numUsingInstructions(). Ideally, it would be numUsingInstructions(), except that it's not clear
        // if we'd actually do the right thing when matching over such a DAG pattern. For now, it simply
        // doesn't matter because we don't implement patterns that would trigger this.
        if (m_useCounts.numUses(value) != 1)
            return false;

        return true;
    }

    // If you ask canBeInternal() and then construct something from that, and you commit to emitting
    // that code, then you must commitInternal() on that value. This is tricky, and you only need to
    // do it if you're pattern matching by hand rather than using the patterns language. Long story
    // short, you should avoid this by using the pattern matcher to match patterns.
    void commitInternal(Value* value)
    {
        if (value)
            m_locked.add(value);
    }

    Tmp tmpForLowWord(Value* extension)
    {
        Value* operand = extension->child(0);
        bool extensionFoldsOperand = operand->opcode() == Load && canBeInternal(operand);
        if (m_procedure.policy().selection.extendsInstructionSelection && extensionFoldsOperand && !canBeInternal(extension))
            return tmp(extension);
        return tmp(operand);
    }

    bool tryAppendBranchOnInt32Overflow()
    {
        if (!m_procedure.policy().selection.extendsInstructionSelection)
            return false;
        Value* comparison = m_value->child(0);
        if (comparison->opcode() != Equal && comparison->opcode() != NotEqual)
            return false;
        for (unsigned i = 0; i < 2; ++i) {
            Value* extended = comparison->child(i);
            Value* exact = comparison->child(1 - i);
            if (extended->opcode() != SExt32 || extended->child(0)->opcode() != Trunc || extended->child(0)->child(0) != exact)
                continue;
            if ((exact->opcode() != Add && exact->opcode() != Sub && exact->opcode() != Mul) || exact->type() != Int64)
                continue;
            Value* low = extended->child(0);
            Value* left = exact->child(0);
            Value* right = exact->child(1);
            bool rightIsConstant = right->hasInt64() && right->asInt64() == static_cast<int32_t>(right->asInt64()) && isSelectedAsImmediate(exact, right);
            if (left->opcode() != SExt32 || (right->opcode() != SExt32 && !rightIsConstant))
                continue;
            if (extended->owner != m_block || low->owner != m_block || exact->owner != m_block)
                continue;
            if (!canBeInternal(extended) || m_useCounts.numUses(exact) != 2 || m_valueToTmp[exact] || m_locked.contains(exact) || m_locked.contains(low) || m_locked.contains(extended))
                continue;
            bool hasOtherUserInBlock = false;
            for (Value* value : *m_block) {
                if (value == extended)
                    continue;
                for (Value* child : value->children())
                    hasOtherUserInBlock |= child == low;
            }
            if (hasOtherUserInBlock)
                continue;

            auto commitLowWord = [&] (Value* extension) {
                if (canBeInternal(extension))
                    commitInternal(extension);
                return tmpForLowWord(extension);
            };
            Tmp result = tmp(low);
            Tmp leftWord = commitLowWord(left);
            Arg rightWord = rightIsConstant ? Arg::imm(right->asInt64()) : Arg(commitLowWord(right));
            Arg overflow = Arg::resCond(MacroAssembler::Overflow);
            Air::Opcode opcode = exact->opcode() == Add ? Air::BranchAdd32 : exact->opcode() == Sub ? Air::BranchSub32 : Air::BranchMul32;
            if (!rightIsConstant && isValidForm(opcode, Arg::ResCond, Arg::Tmp, Arg::Tmp, Arg::Tmp))
                append(opcode, overflow, leftWord, rightWord, result);
            else {
                append(Air::Move32, leftWord, result);
                append(opcode, overflow, rightWord, result);
            }
            commitInternal(comparison);
            commitInternal(extended);
            commitInternal(low);
            commitInternal(exact);
            if (comparison->opcode() == Equal) {
                auto& successors = m_blockToBlock[m_block]->successors();
                std::swap(successors[0], successors[1]);
            }
            return true;
        }
        return false;
    }

    bool tryAppendBranchOnInt32OverflowInMemory()
    {
        if (!isX86() || !m_procedure.policy().selection.extendsInstructionSelection)
            return false;
        Value* comparison = m_value->child(0);
        if (comparison->opcode() != Equal && comparison->opcode() != NotEqual)
            return false;
        for (unsigned i = 0; i < 2; ++i) {
            Value* extended = comparison->child(i);
            Value* exact = comparison->child(1 - i);
            if (extended->opcode() != SExt32 || extended->child(0)->opcode() != Trunc || extended->child(0)->child(0) != exact)
                continue;
            if ((exact->opcode() != Add && exact->opcode() != Sub) || exact->type() != Int64)
                continue;
            Value* low = extended->child(0);
            Value* left = exact->child(0);
            Value* right = exact->child(1);
            bool rightIsConstant = right->hasInt64() && right->asInt64() == static_cast<int32_t>(right->asInt64()) && isSelectedAsImmediate(exact, right);
            if (left->opcode() != SExt32 || (right->opcode() != SExt32 && !rightIsConstant))
                continue;
            auto* load = left->child(0)->as<MemoryValue>();
            if (!load || load->opcode() != Load || load->hasFence() || load->traps() || load->owner != m_block)
                continue;

            MemoryValue* store = nullptr;
            bool canMoveAccesses = false;
            for (unsigned index = m_index; index--;) {
                Value* value = m_block->at(index);
                if (value == load) {
                    canMoveAccesses = true;
                    break;
                }
                auto* memory = value->as<MemoryValue>();
                if (!store && memory && memory->opcode() == Store && memory->child(0) == low) {
                    store = memory;
                    continue;
                }
                Effects effects = value->effects();
                if (effects.writes || effects.fence || effects.exitsSideways || effects.reads.overlaps(load->range()))
                    break;
            }
            if (!canMoveAccesses || !store || store->hasFence() || store->traps() || store->lastChild() != load->lastChild() || store->offset() != load->offset())
                continue;

            if (!canBeInternal(extended) || !canBeInternal(left) || !canBeInternal(load) || m_locked.contains(store))
                continue;
            if (m_useCounts.numUses(exact) != 2 || m_valueToTmp[exact] || m_locked.contains(exact) || m_useCounts.numUses(low) != 2 || m_valueToTmp[low] || m_locked.contains(low))
                continue;
            if (extended->owner != m_block || low->owner != m_block || exact->owner != m_block || left->owner != m_block)
                continue;

            Air::Opcode opcode = exact->opcode() == Add ? Air::BranchAdd32 : Air::BranchSub32;
            Arg address = addr(store);
            if (!isValidForm(opcode, Arg::ResCond, rightIsConstant ? Arg::Imm : Arg::Tmp, address.kind()))
                continue;

            Arg rightWord = Arg::imm(0);
            if (rightIsConstant)
                rightWord = Arg::imm(right->asInt64());
            else {
                if (canBeInternal(right))
                    commitInternal(right);
                rightWord = tmpForLowWord(right);
            }
            append(opcode, Arg::resCond(MacroAssembler::Overflow), rightWord, address);
            commitInternal(comparison);
            commitInternal(extended);
            commitInternal(low);
            commitInternal(exact);
            commitInternal(left);
            commitInternal(load);
            commitInternal(store);
            if (comparison->opcode() == Equal) {
                auto& successors = m_blockToBlock[m_block]->successors();
                std::swap(successors[0], successors[1]);
            }
            return true;
        }
        return false;
    }

    // A word in memory is added to or subtracted from, and the branch asks whether that carried or borrowed.
    bool tryAppendBranchOnCarryInMemory()
    {
        if (!isX86() || !m_procedure.policy().selection.extendsInstructionSelection)
            return false;
        Value* comparison = m_value->child(0);
        if (comparison->opcode() != Below || comparison->child(1)->type() != Int32)
            return false;
        Value* compared = comparison->child(0);
        Value* amount = comparison->child(1);
        bool adds = compared->opcode() == Add;
        auto* load = (adds ? compared->child(0) : compared)->as<MemoryValue>();
        if (!load || load->opcode() != Load || load->hasFence() || load->traps() || load->owner != m_block)
            return false;
        auto isChangedWord = [&] (Value* value) {
            if (value->opcode() != (adds ? Add : Sub) || value->child(0) != load || value->owner != m_block || (adds && value != compared))
                return false;
            return value->child(1) == amount || (amount->hasInt32() && value->child(1)->isInt32(amount->asInt32()));
        };

        MemoryValue* store = nullptr;
        bool canMoveAccesses = false;
        for (unsigned index = m_index; index--;) {
            Value* value = m_block->at(index);
            if (value == load) {
                canMoveAccesses = true;
                break;
            }
            auto* memory = value->as<MemoryValue>();
            if (!store && memory && memory->opcode() == Store && isChangedWord(memory->child(0))) {
                store = memory;
                continue;
            }
            Effects effects = value->effects();
            if (effects.writes || effects.fence || effects.exitsSideways || effects.reads.overlaps(load->range()))
                break;
        }
        if (!canMoveAccesses || !store || store->hasFence() || store->traps() || store->lastChild() != load->lastChild() || store->offset() != load->offset())
            return false;
        Value* changedWord = store->child(0);
        auto isUsedOnlyHere = [&] (Value* value, unsigned numberOfUses) {
            return m_useCounts.numUses(value) == numberOfUses && !m_valueToTmp[value] && !m_locked.contains(value);
        };
        if (m_locked.contains(store) || !isUsedOnlyHere(changedWord, adds ? 2 : 1) || !isUsedOnlyHere(load, adds ? 1 : 2))
            return false;

        Air::Opcode opcode = adds ? Air::BranchAdd32 : Air::BranchSub32;
        Arg address = addr(store);
        bool amountIsConstant = amount->hasInt32() && isSelectedAsImmediate(comparison, amount);
        if (!isValidForm(opcode, Arg::ResCond, amountIsConstant ? Arg::Imm : Arg::Tmp, address.kind()))
            return false;
        append(opcode, Arg::resCond(MacroAssembler::Carry), amountIsConstant ? Arg::imm(amount->asInt32()) : Arg(tmp(amount)), address);
        commitInternal(comparison);
        commitInternal(changedWord);
        commitInternal(load);
        commitInternal(store);
        return true;
    }

    bool crossesInterference(Value* value)
    {
        // If it's in a foreign block, then be conservative. We could handle this if we were
        // willing to do heavier analysis. For example, if we had liveness, then we could label
        // values as "crossing interference" if they interfere with anything that they are live
        // across. But, it's not clear how useful this would be.
        if (value->owner != m_value->owner)
            return true;
        if (m_procedure.policy().validation.ignoresWritesBetweenLoadsAndUsers) [[unlikely]]
            return false;

        if (m_blockWithNextInterference == m_block) {
            bool result = m_nextInterference[value] < m_index;
            if (shouldValidateIRAtEachPhase(m_procedure)) [[unlikely]]
                RELEASE_ASSERT(result == findsInterferenceBefore(value));
            return result;
        }

        if (m_blockWithInterferenceSearches != m_block) {
            m_blockWithInterferenceSearches = m_block;
            m_valuesVisitedByInterferenceSearches = 0;
        }
        bool result = findsInterferenceBefore(value);
        if (m_valuesVisitedByInterferenceSearches / 16 > m_block->size())
            computeNextInterference();
        return result;
    }

    bool findsInterferenceBefore(Value* value)
    {
        Effects effects = value->effects();
        const HeapRange& heapInFrontOfWhichLoadsStay = m_procedure.heapThatLoadsStayInFrontOf();
        bool staysInFront = heapInFrontOfWhichLoadsStay && effects.reads;

        for (unsigned i = m_index; i--;) {
            Value* otherValue = m_block->at(i);
            if (otherValue == value)
                return false;
            ++m_valuesVisitedByInterferenceSearches;
            Effects otherEffects = otherValue->effects();
            if (effects.interferes(otherEffects) || (staysInFront && otherEffects.writes.overlaps(heapInFrontOfWhichLoadsStay)))
                return true;
        }

        ASSERT_NOT_REACHED();
        return true;
    }

    // Maps ranges of leaves to the lowest index added for any range that overlaps them.
    class LowestOverlappingIndex {
    public:
        static constexpr unsigned none = UINT_MAX;

        explicit LowestOverlappingIndex(unsigned numberOfLeaves)
            : m_numberOfLeaves(roundUpToPowerOfTwo(std::max(numberOfLeaves, 1u)))
            , m_coversNode(FillWith { }, 2 * m_numberOfLeaves, none)
            , m_touchesNode(FillWith { }, 2 * m_numberOfLeaves, none)
        {
        }

        void add(unsigned begin, unsigned end, unsigned index)
        {
            if (begin >= end)
                return;
            forEachAncestor(begin, end, [&](unsigned node) {
                m_touchesNode[node] = std::min(m_touchesNode[node], index);
            });
            forEachCoveredNode(begin, end, [&](unsigned node) {
                m_coversNode[node] = std::min(m_coversNode[node], index);
                m_touchesNode[node] = std::min(m_touchesNode[node], index);
            });
        }

        unsigned find(unsigned begin, unsigned end) const
        {
            unsigned result = none;
            if (begin >= end)
                return result;
            forEachAncestor(begin, end, [&](unsigned node) {
                result = std::min(result, m_coversNode[node]);
            });
            forEachCoveredNode(begin, end, [&](unsigned node) {
                result = std::min(result, m_touchesNode[node]);
            });
            return result;
        }

    private:
        template<typename Func>
        void forEachAncestor(unsigned begin, unsigned end, const Func& func) const
        {
            for (unsigned node = begin + m_numberOfLeaves; node; node >>= 1)
                func(node);
            for (unsigned node = end - 1 + m_numberOfLeaves; node; node >>= 1)
                func(node);
        }

        template<typename Func>
        void forEachCoveredNode(unsigned begin, unsigned end, const Func& func) const
        {
            for (unsigned left = begin + m_numberOfLeaves, right = end + m_numberOfLeaves; left < right; left >>= 1, right >>= 1) {
                if (left & 1)
                    func(left++);
                if (right & 1)
                    func(--right);
            }
        }

        unsigned m_numberOfLeaves;
        Vector<unsigned> m_coversNode;
        Vector<unsigned> m_touchesNode;
    };

    // For each value of m_block: the index of the first later value whose effects interfere with its own.
    void computeNextInterference()
    {
        constexpr unsigned none = LowestOverlappingIndex::none;
        unsigned size = m_block->size();
        Vector<Effects> effectsAtIndex(size, [&](size_t index) { return m_block->at(index)->effects(); });

        Vector<unsigned> boundaries;
        for (const Effects& effects : effectsAtIndex) {
            for (const HeapSet* set : { &effects.reads, &effects.writes }) {
                for (const HeapRange& range : set->ranges()) {
                    boundaries.append(range.begin());
                    boundaries.append(range.end());
                }
            }
        }
        std::ranges::sort(boundaries);
        boundaries.shrink(std::ranges::unique(boundaries).begin() - boundaries.begin());
        auto leafAt = [&](unsigned boundary) -> unsigned {
            return std::ranges::lower_bound(boundaries, boundary) - boundaries.begin();
        };

        LowestOverlappingIndex reads(boundaries.size());
        LowestOverlappingIndex writes(boundaries.size());
        auto addTo = [&](LowestOverlappingIndex& indexes, const HeapSet& set, unsigned index) {
            for (const HeapRange& range : set.ranges())
                indexes.add(leafAt(range.begin()), leafAt(range.end()), index);
        };
        auto findIn = [&](const LowestOverlappingIndex& indexes, const HeapSet& set) {
            unsigned result = none;
            for (const HeapRange& range : set.ranges())
                result = std::min(result, indexes.find(leafAt(range.begin()), leafAt(range.end())));
            return result;
        };

        unsigned nextTerminal = none;
        unsigned nextExitsSideways = none;
        unsigned nextControlDependent = none;
        unsigned nextWritesLocalState = none;
        unsigned nextReadsLocalState = none;
        unsigned nextWritesPinned = none;
        unsigned nextReadsPinned = none;
        unsigned nextFence = none;
        unsigned nextWrites = none;
        unsigned nextWriteThatLoadsStayInFrontOf = none;
        const HeapRange& heapInFrontOfWhichLoadsStay = m_procedure.heapThatLoadsStayInFrontOf();

        m_nextInterference.resize(m_procedure.values().size());
        for (unsigned index = size; index--;) {
            const Effects& effects = effectsAtIndex[index];
            bool isOrderedWithExits = effects.controlDependent || effects.writes || effects.writesPinned;

            unsigned next = none;
            auto considerIf = [&](bool applies, unsigned other) {
                if (applies)
                    next = std::min(next, other);
            };
            considerIf(effects.terminal, std::min({ nextTerminal, nextControlDependent, nextWritesLocalState, nextWrites, nextWritesPinned }));
            considerIf(effects.terminal || effects.writesLocalState || isOrderedWithExits, nextTerminal);
            considerIf(effects.exitsSideways, std::min({ nextControlDependent, nextWrites, nextWritesPinned }));
            considerIf(isOrderedWithExits, nextExitsSideways);
            considerIf(effects.writesLocalState, std::min(nextWritesLocalState, nextReadsLocalState));
            considerIf(effects.readsLocalState, nextWritesLocalState);
            considerIf(effects.writesPinned, std::min(nextWritesPinned, nextReadsPinned));
            considerIf(effects.readsPinned, nextWritesPinned);
            considerIf(effects.fence, nextFence);
            considerIf(!!effects.reads, nextWriteThatLoadsStayInFrontOf);
            next = std::min({ next, findIn(writes, effects.writes), findIn(reads, effects.writes), findIn(writes, effects.reads) });
            m_nextInterference[m_block->at(index)] = next;

            auto noteIf = [&](bool applies, unsigned& nearest) {
                if (applies)
                    nearest = index;
            };
            noteIf(effects.terminal, nextTerminal);
            noteIf(effects.exitsSideways, nextExitsSideways);
            noteIf(effects.controlDependent, nextControlDependent);
            noteIf(effects.writesLocalState, nextWritesLocalState);
            noteIf(effects.readsLocalState, nextReadsLocalState);
            noteIf(effects.writesPinned, nextWritesPinned);
            noteIf(effects.readsPinned, nextReadsPinned);
            noteIf(effects.fence, nextFence);
            noteIf(!!effects.writes, nextWrites);
            noteIf(heapInFrontOfWhichLoadsStay && effects.writes.overlaps(heapInFrontOfWhichLoadsStay), nextWriteThatLoadsStayInFrontOf);
            addTo(reads, effects.reads, index);
            addTo(writes, effects.writes, index);
        }
        m_blockWithNextInterference = m_block;
    }

    NODELETE bool isMergeableValue(Value* v, B3::Opcode b3Opcode)
    { 
        if (v->opcode() != b3Opcode)
            return false;
        if (m_locked.contains(v->child(0)))
            return false;
        return true;
    }

    template<IsLegalOffset Int>
    Arg indexArg(Tmp base, Value* index, unsigned scale, Int offset)
    {
#if CPU(ARM64)
        // Maybe, the ideal approach is to introduce a decorator (Index@EXT) to the Air operand 
        // to provide an extension opportunity for the specific form under the Air opcode.
        if (isMergeableValue(index, ZExt32))
            return Arg::index(base, tmpForLowWord(index), scale, offset, MacroAssembler::Extend::ZExt32);
        if (isMergeableValue(index, SExt32))
            return Arg::index(base, tmpForLowWord(index), scale, offset, MacroAssembler::Extend::SExt32);
#endif
        return Arg::index(base, tmp(index), scale, offset);
    }

    template<IsLegalOffset Int>
    NODELETE std::optional<unsigned> scaleForShl(Value* shl, Int offset, std::optional<Width> width = std::nullopt)
    {
        if (shl->opcode() != Shl)
            return std::nullopt;
        if (!shl->child(1)->hasInt32())
            return std::nullopt;
        unsigned logScale = shl->child(1)->asInt32();
        if (shl->type() == Int32)
            logScale &= 31;
        else
            logScale &= 63;
        // Use 64-bit math to perform the shift so that <<32 does the right thing, but then switch
        // to signed since that's what all of our APIs want.
        int64_t bigScale = static_cast<uint64_t>(1) << static_cast<uint64_t>(logScale);
        if (!isRepresentableAs<int32_t>(bigScale))
            return std::nullopt;
        unsigned scale = static_cast<int32_t>(bigScale);
        if (!Arg::isValidIndexForm(scale, offset, width))
            return std::nullopt;
        return scale;
    }

    // This turns the given operand into an address.
    template<IsLegalOffset Int>
    Arg effectiveAddr(Value* address, Int offset, Width width)
    {
        // This function currently is currently only used for loads/stores, so
        // using Air::Move is appropriate.
        ASSERT(Arg::isValidAddrForm(Air::Move, offset, width));
        
        auto fallback = [&] () -> Arg {
            return Arg::addr(tmp(address), offset);
        };
        
        if (address->opcode() == SlotBase && m_procedure.policy().selection.extendsInstructionSelection)
            return Arg::stack(address->as<SlotBaseValue>()->slot(), offset);

        if (address->opcode() == WasmAddress && address->child(0)->hasInt64() && m_procedure.policy().selection.extendsInstructionSelection) {
            CheckedInt32 displacement = CheckedInt32 { offset } + address->child(0)->asInt64();
            if (!displacement.hasOverflowed() && Arg::isValidAddrForm(Air::Move, displacement.value(), width))
                return Arg::addr(Tmp(address->as<WasmAddressValue>()->pinnedGPR()), displacement.value());
        }

        static constexpr unsigned lotsOfUses = 10; // This is arbitrary and we should tune it eventually.

        // Only match if the address value isn't used in some large number of places.
        if (m_useCounts.numUses(address) > lotsOfUses)
            return fallback();
        
        switch (address->opcode()) {
        case Add: {
            Value* left = address->child(0);
            Value* right = address->child(1);

            auto tryIndex = [&] (Value* index, Value* base) -> Arg {
                std::optional<unsigned> scale = scaleForShl(index, offset, width);
                if (!scale)
                    return Arg();
                if (m_locked.contains(index->child(0)) || m_locked.contains(base))
                    return Arg();
                return indexArg(tmp(base), index->child(0), *scale, offset);
            };

            if (Arg result = tryIndex(left, right))
                return result;
            if (Arg result = tryIndex(right, left))
                return result;

            if (m_locked.contains(left) || m_locked.contains(right)
                || !Arg::isValidIndexForm(1, offset, width))
                return fallback();

            if (isMergeableValue(left, ZExt32) || isMergeableValue(left, SExt32))
                return indexArg(tmp(right), left, 1, offset);
            return indexArg(tmp(left), right, 1, offset);
        }

        case Shl: {
            Value* left = address->child(0);

            // We'll never see child(1)->isInt32(0), since that would have been reduced. If the shift
            // amount is greater than 1, then there isn't really anything smart that we could do here.
            // We avoid using baseless indexes because their encoding isn't particularly efficient.
            if (m_locked.contains(left) || !address->child(1)->isInt32(1)
                || !Arg::isValidIndexForm(1, offset, width))
                return fallback();

            return indexArg(tmp(left), left, 1, offset);
        }

        case FramePointer:
            return Arg::addr(Tmp(GPRInfo::callFrameRegister), offset);

        case SlotBase:
            return Arg::stack(address->as<SlotBaseValue>()->slot(), offset);

        case WasmAddress: {
            WasmAddressValue* wasmAddress = address->as<WasmAddressValue>();
            Value* pointer = wasmAddress->child(0);
            Tmp base = Tmp(wasmAddress->pinnedGPR());
            if (pointer->hasInt64() && !sumOverflows<int64_t>(pointer->asInt64(), offset)) {
                int64_t constantOffset = pointer->asInt64() + offset;
                if (isRepresentableAs<Int>(constantOffset) && Arg::isValidAddrForm(Air::Move, static_cast<Int>(constantOffset), width))
                    return Arg::addr(base, static_cast<Int>(constantOffset));
            }

            // Why don't we need to check m_locked for the WasmAddressValue itself? It is purely used for address computation,
            // which is different from the other operations. And we already know that numUses(address) is below the threshold.
            // If we ensure that all use of WasmAddress gets indexArg form, we do not need to have WasmAddressValue's instruction actually.
            if (!Arg::isValidIndexForm(1, offset, width))
                return fallback();

            std::optional<unsigned> scale = scaleForShl(pointer, offset, width);
            if (scale && !m_locked.contains(pointer->child(0)))
                return indexArg(base, pointer->child(0), *scale, offset);

            return indexArg(base, pointer, 1, offset);
        }

        default:
            return fallback();
        }
    }

    enum class AddrRequestMode : uint8_t {
        NoRestriction,
        PreferSimpleAddr,
    };

    // This gives you the address of the given Load or Store. If it's not a Load or Store, then
    // it returns Arg().
    Arg addr(Value* memoryValue, AddrRequestMode mode = AddrRequestMode::NoRestriction)
    {
        MemoryValue* value = memoryValue->as<MemoryValue>();
        if (!value)
            return Arg();
        
        if (value->requiresSimpleAddr())
            return Arg::simpleAddr(tmp(value->lastChild()));

        Value::OffsetType offset = value->offset();
        Width width = value->accessWidth();

        if (mode == AddrRequestMode::PreferSimpleAddr) {
            if (!offset)
                return Arg::simpleAddr(tmp(value->lastChild()));
        }

        Arg result = effectiveAddr(value->lastChild(), offset, width);
        // Whoever handles the trap finds what was dereferenced in one register: the base, or the index beside a pinned base.
        bool namesDereferencedValue = !result.isIndex() || (result.base().isReg() && m_code.isPinned(result.base().reg()));
        if (value->traps() && m_procedure.policy().selection.attributesTrapsToAccesses && !namesDereferencedValue)
            result = Arg::addr(tmp(value->lastChild()), offset);
        RELEASE_ASSERT(result.isValidForm(Air::Move, width));

        return result;
    }
    
    template<typename... Args>
    Inst trappingInst(bool traps, Args&&... args)
    {
        Inst result(std::forward<Args>(args)...);
        result.kind.effects |= traps;
        return result;
    }
    
    template<typename... Args>
    Inst trappingInst(Value* value, Args&&... args)
    {
        return trappingInst(value->traps(), std::forward<Args>(args)...);
    }
    
    Arg addressOfPinnedConstant(Value* value)
    {
        if (!m_procedure.policy().addressing.findPinnedConstant)
            return Arg();
        auto* load = value->as<MemoryValue>();
        if (!load || load->opcode() != Load || load->readsMutability() != Mutability::Immutable || load->controlDependent() || load->traps() || load->hasFence())
            return Arg();
        Tmp base = m_valueToTmp[load->lastChild()];
        if (!base.isReg() || !m_code.isPinned(base.reg()))
            return Arg();
        Arg address = Arg::addr(base, load->offset());
        return address.isValidForm(Air::Move, load->accessWidth()) ? address : Arg();
    }

    ArgPromise loadPromiseAnyOpcode(Value* loadValue, AddrRequestMode mode = AddrRequestMode::NoRestriction)
    {
        RELEASE_ASSERT(loadValue->as<MemoryValue>());
        if (!canBeInternal(loadValue))
            return Arg();
        if (crossesInterference(loadValue))
            return Arg();
        // On x86, all loads have fences. Doing this kind of instruction selection will move the load,
        // but that's fine because our interference analysis stops the motion of fences around other
        // fences. So, any load motion we introduce here would not be observable.
        if (!isX86() && loadValue->as<MemoryValue>()->hasFence())
            return Arg();
        bool attributesTrap = loadValue->traps() && m_procedure.policy().selection.attributesTrapsToAccesses;
        bool patchKeepsCheckAsOrigin = m_value->opcode() == Check;
        if (attributesTrap && patchKeepsCheckAsOrigin)
            return Arg();
        Arg loadAddr = addr(loadValue, mode);
        RELEASE_ASSERT(loadAddr);
        ArgPromise result(loadAddr, loadValue);
        if (loadValue->traps())
            result.setTraps(true);
        if (attributesTrap)
            result.setTrapOrigin(loadValue);
        return result;
    }

    ArgPromise loadPromise(Value* loadValue, B3::Opcode loadOpcode, AddrRequestMode mode = AddrRequestMode::NoRestriction)
    {
        if (loadValue->opcode() != loadOpcode)
            return Arg();
        return loadPromiseAnyOpcode(loadValue, mode);
    }

    ArgPromise loadPromise(Value* loadValue)
    {
        return loadPromise(loadValue, Load, AddrRequestMode::NoRestriction);
    }

    // An instruction that reads fewer bytes than the load does not trap where only the other bytes are out of bounds.
    bool canReadInPlace(Value* value, Width width)
    {
        if (!value->traps())
            return true;
        auto* memory = value->as<MemoryValue>();
        return !memory || memory->accessWidth() <= width;
    }

    static bool isWithinOneByte(uint32_t mask)
    {
        return !(mask & ~0xffu) || !(mask & ~0xff00u) || !(mask & ~0xff0000u) || !(mask & ~0xff000000u);
    }

    static Width maxWidthRead(Air::Opcode opcode)
    {
        switch (opcode) {
        case Air::ZeroExtend8To32:
        case Air::SignExtend8To32:
            return Width8;
        case Air::ZeroExtend16To32:
        case Air::SignExtend16To32:
            return Width16;
        default:
            return Width128;
        }
    }

    Arg imm(int64_t intValue)
    {
        if (Arg::isValidImmForm(intValue))
            return Arg::imm(intValue);
        return Arg();
    }

    Arg imm(Value* value)
    {
        if (value->hasInt())
            return imm(value->asInt());
        return Arg();
    }

    Arg bitImm(Value* value)
    {
        if (value->hasInt()) {
            int64_t intValue = value->asInt();
            if (Arg::isValidBitImmForm(intValue))
                return Arg::bitImm(intValue);
        }
        return Arg();
    }

    NODELETE Arg bitImm64(Value* value)
    {
        if (value->hasInt()) {
            int64_t intValue = value->asInt();
            if (Arg::isValidBitImm64Form(intValue))
                return Arg::bitImm64(intValue);
        }
        return Arg();
    }

    Arg fpImm32(Value* value)
    {
        if (value->hasInt()) {
            int64_t intValue = value->asInt();
            if (Arg::isValidFPImm32Form(intValue))
                return Arg::fpImm32(intValue);
        }
        return Arg();
    }

    NODELETE Arg fpImm64(Value* value)
    {
        if (value->hasInt()) {
            int64_t intValue = value->asInt();
            if (Arg::isValidFPImm64Form(intValue))
                return Arg::fpImm64(intValue);
        }
        return Arg();
    }

    NODELETE Arg fpImm128(Value* value)
    {
        if (value->hasV128()) {
            auto v128Value = value->asV128();
            if (Arg::isValidFPImm128Form(v128Value))
                return Arg::fpImm128(v128Value);
        }
        return Arg();
    }

    NODELETE Arg zeroReg()
    {
        return Arg::zeroReg();
    }

    Arg immOrTmpOrZeroReg(Value* value)
    {
        if (Arg result = imm(value)) {
            if (isARM64()) {
                if (!result.value())
                    return zeroReg();
            }
            return result;
        }
        return tmp(value);
    }

    Arg immOrTmp(Value* value)
    {
        if (Arg result = imm(value))
            return result;
        return tmp(value);
    }

    template<typename Functor>
    void forEachImmOrTmp(Value* value, NOESCAPE const Functor& func)
    {
        ASSERT(value->type() != Void);
        if (!value->type().isTuple()) {
            func(immOrTmp(value), value->type(), 0);
            return;
        }

        const Vector<Type>& tuple = m_procedure.tupleForType(value->type());
        const auto& tmps = tmpsForTuple(value);
        for (unsigned i = 0; i < tuple.size(); ++i)
            func(tmps[i], tuple[i], i);
    }

    // Whether the upper half of the Tmp may hold something. What an instruction of 32 bits computes has zeros there.
    bool mayHaveUpperHalf(Value* value) const
    {
        switch (value->opcode()) {
        case Phi:
            return !m_phisKeptZeroExtended.contains(value);
        case Identity:
        case Opaque:
            return mayHaveUpperHalf(value->child(0));
        case Trunc:
        case ArgumentReg:
        case Patchpoint:
        case B3::CCall:
        case Extract:
        case Select:
            return true;
        default:
            return false;
        }
    }

    // The counter of a loop is widened for every address that it is part of. That is a copy on every turn unless every value that the Phi is handed is known to have zeros in its
    // upper half: then the register allocator gives both one register. So such a Phi is handed its values by moves of 32 bits. A move from a value that has zeros there anyway is no
    // instruction in the end. One from a value that was cut off 64 bits is, and there is one on each way in, so the Phi must be widened more than twice as often as it is handed such values.
    void findPhisKeptZeroExtended()
    {
        struct Candidate {
            Value* phi { nullptr };
            double frequencyOfExtensions { 0 };
        };
        Vector<Candidate, 8> candidates;
        Vector<std::pair<UpsilonValue*, double>, 16> upsilons;
        IndexMap<Value*, unsigned> candidateOfPhi(m_procedure.values().size());
        for (B3::BasicBlock* block : m_procedure) {
            for (Value* value : *block) {
                if (value->opcode() != ZExt32 || value->child(0)->opcode() != Phi)
                    continue;
                unsigned& index = candidateOfPhi[value->child(0)];
                if (!index) {
                    candidates.append({ value->child(0), 0 });
                    index = candidates.size();
                }
                candidates[index - 1].frequencyOfExtensions += block->frequency();
            }
        }
        if (candidates.isEmpty())
            return;
        for (B3::BasicBlock* block : m_procedure) {
            for (Value* value : *block) {
                auto* upsilon = value->as<UpsilonValue>();
                if (upsilon && candidateOfPhi[upsilon->phi()])
                    upsilons.append({ upsilon, block->frequency() });
            }
        }
        // Those of one candidate follow one another, in the order of the blocks, so that no candidate goes through the Upsilons of all.
        std::ranges::stable_sort(upsilons, { }, [&](const auto& upsilon) { return candidateOfPhi[upsilon.first->phi()]; });
        // A Phi that is kept so hands zeros on to the next.
        for (bool changed = true; changed;) {
            changed = false;
            auto rest = upsilons.span();
            for (const Candidate& candidate : candidates) {
                size_t count = std::ranges::find_if(rest, [&](const auto& upsilon) { return upsilon.first->phi() != candidate.phi; }) - rest.begin();
                auto upsilonsOfCandidate = rest.first(count);
                rest = rest.subspan(count);
                if (m_phisKeptZeroExtended.contains(candidate.phi))
                    continue;
                double frequencyOfMoves = 0;
                for (auto [upsilon, frequency] : upsilonsOfCandidate) {
                    if (upsilon->child(0) != candidate.phi && mayHaveUpperHalf(upsilon->child(0)))
                        frequencyOfMoves += frequency;
                }
                if (candidate.frequencyOfExtensions > 2 * frequencyOfMoves) {
                    m_phisKeptZeroExtended.add(candidate.phi);
                    changed = true;
                }
            }
        }
    }

    void moveToTmp(Air::Opcode opcode, Air::Arg source, Air::Tmp dest)
    {
        switch (opcode) {
        case Air::Move:
            break;
        case Air::MoveFloat:
            if (source.isZeroReg()) {
                append(Air::MoveFloat, Arg::fpImm32(0), dest);
                return;
            }
            break;
        case Air::MoveDouble:
            if (source.isZeroReg()) {
                append(Air::MoveDouble, Arg::fpImm64(0), dest);
                return;
            }
            break;
        case Air::MoveVector:
            if (source.isZeroReg()) {
                append(Air::MoveVector, Arg::fpImm128(v128_t { }), dest);
                return;
            }
            break;
        default:
            RELEASE_ASSERT_NOT_REACHED();
            break;
        }
        append(opcode, source, dest);
    }

    // By convention, we use Oops to mean "I don't know".
    NODELETE Air::Opcode tryOpcodeForType(
        Air::Opcode opcode32, Air::Opcode opcode64, Air::Opcode opcodeDouble, Air::Opcode opcodeFloat, Type type)
    {
        Air::Opcode opcode;
        switch (type.kind()) {
        case Int32:
            opcode = opcode32;
            break;
        case Int64:
            opcode = opcode64;
            break;
        case Float:
            opcode = opcodeFloat;
            break;
        case Double:
            opcode = opcodeDouble;
            break;
        default:
            opcode = Air::Oops;
            break;
        }

        return opcode;
    }

    NODELETE Air::Opcode tryOpcodeForType(Air::Opcode opcode32, Air::Opcode opcode64, Type type)
    {
        return tryOpcodeForType(opcode32, opcode64, Air::Oops, Air::Oops, type);
    }

    NODELETE Air::Opcode opcodeForType(
        Air::Opcode opcode32, Air::Opcode opcode64, Air::Opcode opcodeDouble, Air::Opcode opcodeFloat, Type type)
    {
        Air::Opcode opcode = tryOpcodeForType(opcode32, opcode64, opcodeDouble, opcodeFloat, type);
        RELEASE_ASSERT(opcode != Air::Oops);
        return opcode;
    }

    NODELETE Air::Opcode opcodeForType(Air::Opcode opcode32, Air::Opcode opcode64, Type type)
    {
        return tryOpcodeForType(opcode32, opcode64, Air::Oops, Air::Oops, type);
    }

    template<Air::Opcode opcode32, Air::Opcode opcode64, Air::Opcode opcodeDouble = Air::Oops, Air::Opcode opcodeFloat = Air::Oops>
    void appendUnOp(Value* value)
    {
        Air::Opcode opcode = opcodeForType(opcode32, opcode64, opcodeDouble, opcodeFloat, value->type());
        
        Tmp result = tmp(m_value);

        // Two operand forms like:
        //     Op a, b
        // mean something like:
        //     b = Op a

        ArgPromise addr = loadPromise(value);
        if (isValidForm(opcode, addr.kind(), Arg::Tmp) && canReadInPlace(value, maxWidthRead(opcode))) {
            append(addr.inst(opcode, m_value, addr.consume(*this), result));
            return;
        }

        if (isValidForm(opcode, Arg::Tmp, Arg::Tmp)) {
            append(opcode, tmp(value), result);
            return;
        }

        ASSERT(value->type() == m_value->type());
        append(relaxedMoveForType(m_value->type()), tmp(value), result);
        append(opcode, result);
    }

    NODELETE Air::Opcode opcodeBasedOnShiftKind(B3::Opcode b3Opcode, 
        Air::Opcode shl32, Air::Opcode shl64, 
        Air::Opcode sshr32, Air::Opcode sshr64, 
        Air::Opcode zshr32, Air::Opcode zshr64)
    {
        switch (b3Opcode) {
        case Shl:
            return tryOpcodeForType(shl32, shl64, m_value->type());
        case SShr:
            return tryOpcodeForType(sshr32, sshr64, m_value->type());
        case ZShr:
            return tryOpcodeForType(zshr32, zshr64, m_value->type());
        default:
            return Air::Oops;
        }
    }

    // Call this method when doing two-operand lowering of a commutative operation. You have a choice of
    // which incoming Value is moved into the result. This will select which one is likely to be most
    // profitable to use as the result. Doing the right thing can have big performance consequences in tight
    // kernels.
    bool preferRightForResult(Value* left, Value* right)
    {
        // The default is to move left into result, because that's required for non-commutative instructions.
        // The value that we want to move into result position is the one that dies here. So, if we're
        // compiling a commutative operation and we know that actually right is the one that dies right here,
        // then we can flip things around to help coalescing, which then kills the move instruction.
        //
        // But it's more complicated:
        // - Used-once is a bad estimate of whether the variable dies here.
        // - A child might be a candidate for coalescing with this value.
        //
        // Currently, we have machinery in place to recognize super obvious forms of the latter issue.
        
        // We recognize when a child is a Phi that has this value as one of its children. We're very
        // conservative about this; for example we don't even consider transitive Phi children.
        auto isPhiWithThis = [&] (Value* value) {
            if (value->opcode() != Phi)
                return false;
            if (!m_phiChildren)
                m_phiChildren.emplace(m_procedure);
            return (*m_phiChildren)[value].transitivelyUses(m_value);
        };
        bool leftIsPhiWithThis = isPhiWithThis(left);
        bool rightIsPhiWithThis = isPhiWithThis(right);

        if (leftIsPhiWithThis != rightIsPhiWithThis)
            return rightIsPhiWithThis;

        if (m_useCounts.numUsingInstructions(right) != 1)
            return false;
        
        if (m_useCounts.numUsingInstructions(left) != 1)
            return true;

        // The use count might be 1 if the variable is live around a loop. We can guarantee that we
        // pick the variable that is least likely to suffer this problem if we pick the one that
        // is closest to us in an idom walk. By convention, we slightly bias this in favor of
        // returning true.

        // We cannot prefer right if right is further away in an idom walk.
        if (m_dominators.strictlyDominates(right->owner, left->owner))
            return false;

        return true;
    }
    
    template<Air::Opcode opcode32, Air::Opcode opcode64, Air::Opcode opcodeDouble, Air::Opcode opcodeFloat, Commutativity commutativity = NotCommutative>
    void appendBinOp(Value* left, Value* right)
    {
        Air::Opcode opcode = opcodeForType(opcode32, opcode64, opcodeDouble, opcodeFloat, left->type());
        
        Tmp result = tmp(m_value);
        
        // Three-operand forms like:
        //     Op a, b, c
        // mean something like:
        //     c = a Op b

        if (isValidForm(opcode, Arg::Imm, Arg::Tmp, Arg::Tmp)) {
            if (commutativity == Commutative) {
                if (imm(right)) {
                    append(opcode, imm(right), tmp(left), result);
                    return;
                }
            } else {
                // A non-commutative operation could have an immediate in left.
                if (imm(left)) {
                    append(opcode, imm(left), tmp(right), result);
                    return;
                }
            }
        }

        if (isValidForm(opcode, Arg::BitImm, Arg::Tmp, Arg::Tmp)) {
            if (commutativity == Commutative) {
                if (Arg rightArg = bitImm(right)) {
                    append(opcode, rightArg, tmp(left), result);
                    return;
                }
            } else {
                // A non-commutative operation could have an immediate in left.
                if (Arg leftArg = bitImm(left)) {
                    append(opcode, leftArg, tmp(right), result);
                    return;
                }
            }
        }

        if (isValidForm(opcode, Arg::BitImm64, Arg::Tmp, Arg::Tmp)) {
            if (commutativity == Commutative) {
                if (Arg rightArg = bitImm64(right)) {
                    append(opcode, rightArg, tmp(left), result);
                    return;
                }
            } else {
                // A non-commutative operation could have an immediate in left.
                if (Arg leftArg = bitImm64(left)) {
                    append(opcode, leftArg, tmp(right), result);
                    return;
                }
            }
        }

        if (imm(right) && isValidForm(opcode, Arg::Tmp, Arg::Imm, Arg::Tmp)) {
            append(opcode, tmp(left), imm(right), result);
            return;
        }

        // Note that no extant architecture has a three-operand form of binary operations that also
        // load from memory. If such an abomination did exist, we would handle it somewhere around
        // here.

        // Two-operand forms like:
        //     Op a, b
        // mean something like:
        //     b = b Op a

        // At this point, we prefer versions of the operation that have a fused load or an immediate
        // over three operand forms.

        if (left != right) {
            ArgPromise leftAddr = loadPromise(left);
            if (isValidForm(opcode, leftAddr.kind(), Arg::Tmp, Arg::Tmp)) {
                append(leftAddr.inst(opcode, m_value, leftAddr.consume(*this), tmp(right), result));
                return;
            }

            if (commutativity == Commutative) {
                if (isValidForm(opcode, leftAddr.kind(), Arg::Tmp)) {
                    append(relaxedMoveForType(m_value->type()), tmp(right), result);
                    append(leftAddr.inst(opcode, m_value, leftAddr.consume(*this), result));
                    return;
                }
            }

            ArgPromise rightAddr = loadPromise(right);
            if (isValidForm(opcode, Arg::Tmp, rightAddr.kind(), Arg::Tmp)) {
                append(rightAddr.inst(opcode, m_value, tmp(left), rightAddr.consume(*this), result));
                return;
            }

            if (commutativity == Commutative) {
                if (isValidForm(opcode, rightAddr.kind(), Arg::Tmp, Arg::Tmp)) {
                    append(rightAddr.inst(opcode, m_value, rightAddr.consume(*this), tmp(left), result));
                    return;
                }
            }

            if (isValidForm(opcode, rightAddr.kind(), Arg::Tmp)) {
                append(relaxedMoveForType(m_value->type()), tmp(left), result);
                append(rightAddr.inst(opcode, m_value, rightAddr.consume(*this), result));
                return;
            }
        }

        if (imm(right) && isValidForm(opcode, Arg::Imm, Arg::Tmp)) {
            append(relaxedMoveForType(m_value->type()), tmp(left), result);
            append(opcode, imm(right), result);
            return;
        }

        if (isValidForm(opcode, Arg::Tmp, Arg::Tmp, Arg::Tmp)) {
            append(opcode, tmp(left), tmp(right), result);
            return;
        }

        if (commutativity == Commutative && preferRightForResult(left, right)) {
            append(relaxedMoveForType(m_value->type()), tmp(right), result);
            append(opcode, tmp(left), result);
            return;
        }
        
        append(relaxedMoveForType(m_value->type()), tmp(left), result);
        append(opcode, tmp(right), result);
    }

    template<Air::Opcode opcode32, Air::Opcode opcode64>
    void appendShift(Value* value, Value* amount)
    {
        using namespace Air;
        Air::Opcode opcode = opcodeForType(opcode32, opcode64, value->type());
        
        if (imm(amount)) {
            if (isValidForm(opcode, Arg::Tmp, Arg::Imm, Arg::Tmp)) {
                append(opcode, tmp(value), imm(amount), tmp(m_value));
                return;
            }
            if (isValidForm(opcode, Arg::Imm, Arg::Tmp)) {
                append(Move, tmp(value), tmp(m_value));
                append(opcode, imm(amount), tmp(m_value));
                return;
            }
        }

        if (isValidForm(opcode, Arg::Tmp, Arg::Tmp, Arg::Tmp)) {
            append(opcode, tmp(value), tmp(amount), tmp(m_value));
            return;
        }

        append(Move, tmp(value), tmp(m_value));
        append(Move, tmp(amount), m_ecx);
        append(opcode, m_ecx, tmp(m_value));
    }

    template<Air::Opcode opcode32, Air::Opcode opcode64>
    bool tryAppendStoreUnOp(Value* value)
    {
        Air::Opcode opcode = tryOpcodeForType(opcode32, opcode64, value->type());
        if (opcode == Air::Oops)
            return false;
        
        Arg storeAddr = addr(m_value);
        ASSERT(storeAddr);

        ArgPromise loadPromise = this->loadPromise(value);
        if (loadPromise.peek() != storeAddr)
            return false;

        if (!isValidForm(opcode, storeAddr.kind()))
            return false;
        
        loadPromise.consume(*this);
        append(trappingInst(m_value, loadPromise.inst(opcode, m_value, storeAddr)));
        return true;
    }

    template<
        Air::Opcode opcode32, Air::Opcode opcode64, Commutativity commutativity = NotCommutative>
    bool tryAppendStoreBinOp(Value* left, Value* right)
    {
        RELEASE_ASSERT(m_value->as<MemoryValue>());
        
        Air::Opcode opcode = tryOpcodeForType(opcode32, opcode64, left->type());
        if (opcode == Air::Oops)
            return false;
        
        if (m_value->as<MemoryValue>()->hasFence())
            return false;
        
        Arg storeAddr = addr(m_value);
        ASSERT(storeAddr);

        auto getLoadPromise = [&] (Value* load) -> ArgPromise {
            switch (m_value->opcode()) {
            case B3::Store:
                if (load->opcode() != B3::Load)
                    return ArgPromise();
                break;
            case B3::Store8:
                if (load->opcode() != B3::Load8Z && load->opcode() != B3::Load8S)
                    return ArgPromise();
                break;
            case B3::Store16:
                if (load->opcode() != B3::Load16Z && load->opcode() != B3::Load16S)
                    return ArgPromise();
                break;
            default:
                return ArgPromise();
            }
            return loadPromiseAnyOpcode(load);
        };
        
        ArgPromise loadPromise;
        Value* otherValue = nullptr;

        loadPromise = getLoadPromise(left);
        if (loadPromise.peek() == storeAddr)
            otherValue = right;
        else if (commutativity == Commutative) {
            loadPromise = getLoadPromise(right);
            if (loadPromise.peek() == storeAddr)
                otherValue = left;
        }

        if (!otherValue)
            return false;

        if (isValidForm(opcode, Arg::Imm, storeAddr.kind()) && imm(otherValue)) {
            loadPromise.consume(*this);
            append(trappingInst(m_value, loadPromise.inst(opcode, m_value, imm(otherValue), storeAddr)));
            return true;
        }

        if (!isValidForm(opcode, Arg::Tmp, storeAddr.kind()))
            return false;

        loadPromise.consume(*this);
        append(trappingInst(m_value, loadPromise.inst(opcode, m_value, tmp(otherValue), storeAddr)));
        return true;
    }

    Inst createStore(Air::Kind move, Value* value, const Arg& dest)
    {
        using namespace Air;
        if (auto imm_value = imm(value)) {
            if (!imm_value.value()) {
                switch (move.opcode) {
                default:
                    break;
                case Air::Store8:
                    if (isValidForm(move.opcode, Arg::ZeroReg, dest.kind()) && dest.isValidForm(Move, Width8))
                        return Inst(move, m_value, zeroReg(), dest);
                    break;
                case Air::Store16:
                    if (isValidForm(move.opcode, Arg::ZeroReg, dest.kind()) && dest.isValidForm(Move, Width16))
                        return Inst(move, m_value, zeroReg(), dest);
                    break;
                case Air::Move32:
                    if (isValidForm(move.opcode, Arg::ZeroReg, dest.kind()) && dest.isValidForm(move.opcode, Width32))
                        return Inst(move, m_value, zeroReg(), dest);
                    break;
                case Air::Move:
                    if (isValidForm(move.opcode, Arg::ZeroReg, dest.kind()) && dest.isValidForm(move.opcode, Width64))
                        return Inst(move, m_value, zeroReg(), dest);
                    break;
                }
            }
            if (isValidForm(move.opcode, Arg::Imm, dest.kind()))
                return Inst(move, m_value, imm_value, dest);
        }

        return Inst(move, m_value, tmp(value), dest);
    }
    
    NODELETE Air::Opcode storeOpcode(Width width, Bank bank)
    {
        using namespace Air;
        switch (width) {
        case Width8:
            RELEASE_ASSERT(bank == GP);
            return Air::Store8;
        case Width16:
            RELEASE_ASSERT(bank == GP);
            return Air::Store16;
        case Width32:
            switch (bank) {
            case GP:
                return Move32;
            case FP:
                return MoveFloat;
            }
            break;
        case Width64:
            switch (bank) {
            case GP:
                return Move;
            case FP:
                return MoveDouble;
            }
            break;
        case Width128:
            RELEASE_ASSERT(m_procedure.policy().upstream.allowsSIMD);
            RELEASE_ASSERT(bank == FP);
            return MoveVector;
        }
        RELEASE_ASSERT_NOT_REACHED();
    }
    
    void appendStore(Value* value, const Arg& dest)
    {
        using namespace Air;
        MemoryValue* memory = value->as<MemoryValue>();
        RELEASE_ASSERT(memory->isStore());

        Air::Kind kind;
        if (memory->hasFence()) {
            RELEASE_ASSERT(memory->accessBank() == GP);
            
            if (isX86()) {
                kind = OPCODE_FOR_WIDTH(Xchg, memory->accessWidth());
                kind.effects = true;
                Tmp swapTmp = m_code.newTmp(GP);
                append(relaxedMoveForType(memory->accessType()), tmp(memory->child(0)), swapTmp);
                append(kind, swapTmp, dest);
                return;
            }
            
            kind = OPCODE_FOR_WIDTH(StoreRel, memory->accessWidth());
        } else
            kind = storeOpcode(memory->accessWidth(), memory->accessBank());
        
        kind.effects |= memory->traps();
        
        append(createStore(kind, memory->child(0), dest));
    }

    template<Air::Opcode i8, Air::Opcode i16, Air::Opcode i32, Air::Opcode i64, Air::Opcode f32, Air::Opcode f64>
    NODELETE constexpr Air::Opcode simdOpcode(SIMDLane lane)
    {
        if (scalarTypeIsFloatingPoint(lane)) {
            switch (elementByteSize(lane)) {
            case 4:
                return f32;
            case 8:
                return f64;
            }
        } else {
            switch (elementByteSize(lane)) {
            case 1:
                return i8;
            case 2:
                return i16;
            case 4:
                return i32;
            case 8:
                return i64;
            }
        }

        RELEASE_ASSERT_NOT_REACHED();
    }

    template<Air::Opcode unsignedI8, Air::Opcode signedI8, Air::Opcode unsignedI16, Air::Opcode signedI16, Air::Opcode i32, Air::Opcode i64, Air::Opcode f32, Air::Opcode f64>
    NODELETE constexpr Air::Opcode simdOpcode(SIMDLane lane, SIMDSignMode signMode)
    {
        if (scalarTypeIsFloatingPoint(lane)) {
            switch (elementByteSize(lane)) {
            case 4:
                return f32;
            case 8:
                return f64;
            }
        } else {
            switch (elementByteSize(lane)) {
            case 1:
                RELEASE_ASSERT(signMode == SIMDSignMode::Signed || signMode == SIMDSignMode::Unsigned);
                return signMode == SIMDSignMode::Signed ? signedI8 : unsignedI8;
            case 2:
                RELEASE_ASSERT(signMode == SIMDSignMode::Signed || signMode == SIMDSignMode::Unsigned);
                return signMode == SIMDSignMode::Signed ? signedI16 : unsignedI16;
            case 4:
                return i32;
            case 8:
                return i64;
            }
        }

        RELEASE_ASSERT_NOT_REACHED();
    }

#define GET_SIMD_OPCODE(info, opcode) \
    simdOpcode<opcode##Int8, opcode##Int16, opcode##Int32, opcode##Int64, opcode##Float32, opcode##Float64>(lane)

#define GET_SIGNED_SIMD_OPCODE(lane, signMode, opcode) \
    simdOpcode<opcode##UnsignedInt8, opcode##SignedInt8, opcode##UnsignedInt16, opcode##SignedInt16, opcode##Int32, opcode##Int64, opcode##Float32, opcode##Float64>(lane, signMode)

    void emitSIMDCompare(Air::Arg relCond, Air::Arg doubleCond)
    {
        SIMDValue* value = m_value->as<SIMDValue>();
        auto lane = value->simdLane();
        bool isFloatingPoint = scalarTypeIsFloatingPoint(lane);
        auto cond = isFloatingPoint ? doubleCond : relCond;
        auto condKind = isFloatingPoint ? Arg::DoubleCond : Arg::RelCond;
        RELEASE_ASSERT(cond);
        Air::Opcode airOp = isFloatingPoint ? Air::CompareFloatingPointVector : Air::CompareIntegerVector;
        if (isValidForm(airOp, condKind, Arg::SIMDInfo, Arg::Tmp, Arg::Tmp, Arg::Tmp)) {
            append(airOp,
                cond, Arg::simdInfo(value->simdInfo()), tmp(value->child(0)), tmp(value->child(1)), tmp(value));
            return;
        }
        if (isValidForm(airOp, condKind, Arg::SIMDInfo, Arg::Tmp, Arg::Tmp, Arg::Tmp, Arg::Tmp)) {
            append(airOp,
                cond, Arg::simdInfo(value->simdInfo()), tmp(value->child(0)), tmp(value->child(1)), tmp(value), m_code.newTmp(FP));
            return;
        }
        RELEASE_ASSERT_NOT_REACHED();
    }

    void emitSIMDCompare(Air::Arg cond)
    {
        if (cond.isRelCond())
            emitSIMDCompare(cond, Air::Arg());
        else if (cond.isDoubleCond())
            emitSIMDCompare(Air::Arg(), cond);
    }

    void emitSIMDBinaryOp(Air::Opcode op)
    {
        SIMDValue* value = m_value->as<SIMDValue>();
        if (isValidForm(op, Arg::SIMDInfo, Arg::Tmp, Arg::Tmp, Arg::Tmp)) {
            append(op, Arg::simdInfo(value->simdInfo()), tmp(value->child(0)), tmp(value->child(1)), tmp(value));
            return;
        }
        if (isValidForm(op, Arg::SIMDInfo, Arg::Tmp, Arg::Tmp, Arg::Tmp, Arg::Tmp)) {
            append(op, Arg::simdInfo(value->simdInfo()), tmp(value->child(0)), tmp(value->child(1)), tmp(value), m_code.newTmp(FP));
            return;
        }
        RELEASE_ASSERT_NOT_REACHED();
    }

    void emitSIMDMonomorphicBinaryOp(Air::Opcode op)
    {
        SIMDValue* value = m_value->as<SIMDValue>();
        if (isValidForm(op, Arg::Tmp, Arg::Tmp, Arg::Tmp)) {
            append(op, tmp(value->child(0)), tmp(value->child(1)), tmp(value));
            return;
        }
        if (isValidForm(op, Arg::Tmp, Arg::Tmp, Arg::Tmp, Arg::Tmp)) {
            append(op, tmp(value->child(0)), tmp(value->child(1)), tmp(value), m_code.newTmp(FP));
            return;
        }
        RELEASE_ASSERT_NOT_REACHED();
    }

    void emitSIMDUnaryOp(Air::Opcode op)
    {
        SIMDValue* value = m_value->as<SIMDValue>();

        if (isValidForm(op, Arg::SIMDInfo, Arg::Tmp, Arg::Tmp)) {
            append(op, Arg::simdInfo(value->simdInfo()), tmp(value->child(0)), tmp(value));
            return;
        }
        if (isValidForm(op, Arg::SIMDInfo, Arg::Tmp, Arg::Tmp, Arg::Tmp)) {
            append(op, Arg::simdInfo(value->simdInfo()), tmp(value->child(0)), tmp(value), m_code.newTmp(FP));
            return;
        }
        RELEASE_ASSERT_NOT_REACHED();
    }

    void emitSIMDMonomorphicUnaryOp(Air::Opcode op)
    {
        SIMDValue* value = m_value->as<SIMDValue>();
        append(op, tmp(value->child(0)), tmp(value));
    }

    // ARM64 has no instruction for wasm i32x4.dot_i16x8_s, so VectorDotProduct is built from three.
    // Below, pK = a[K] * b[K] with both lanes sign-extended to i32.
    //
    //   SMULL Vd.4S, Vn.4H, Vm.4H multiplies the low four i16 lanes into four i32 lanes:
    //
    //       a: [a0 a1 a2 a3 | a4 a5 a6 a7]
    //       b: [b0 b1 b2 b3 | b4 b5 b6 b7]
    //           \_________/
    //                v
    //       d: [p0 | p1 | p2 | p3]
    //
    //   SMULL2 Vd.4S, Vn.8H, Vm.8H does the same on the high four lanes:
    //
    //       a: [a0 a1 a2 a3 | a4 a5 a6 a7]
    //       b: [b0 b1 b2 b3 | b4 b5 b6 b7]
    //                         \_________/
    //                              v
    //       d: [p4 | p5 | p6 | p7]
    //
    //   ADDP Vd.4S, Vn.4S, Vm.4S joins n and m into one eight-lane row and adds each adjacent pair:
    //
    //       n: [n0 n1 n2 n3]   m: [m0 m1 m2 m3]
    //           \_/   \_/          \_/   \_/
    //       d: [n0+n1  n2+n3      m0+m1  m2+m3]
    //
    // Output lane i of a dot product is a[2i]*b[2i] + a[2i+1]*b[2i+1], which is exactly what the
    // three produce together:
    //
    //   SMULL  low, a, b        low  = [p0 p1 p2 p3]
    //   SMULL2 high, a, b       high = [p4 p5 p6 p7]
    //   ADDP   d, low, high     d    = [p0+p1, p2+p3, p4+p5, p6+p7] = dot(a, b)
    //
    // Unrolled quantized matmul kernels add many dot products together:
    //
    //   acc + dot(a0, b0) + dot(a1, b1) + dot(a2, b2) + dot(a3, b3)
    //
    // Each lane of ADDP is a wrapping i32 add of two input lanes, and wrapping adds are associative and
    // commutative, so the lane-wise sums can be taken before the pairing instead of after it:
    //
    //   dot(a0, b0) + dot(a1, b1) + ... = ADDP(SMULL(a0, b0) + SMULL(a1, b1) + ..., SMULL2(a0, b0) + SMULL2(a1, b1) + ...)
    //
    // SMLAL and SMLAL2 compute the same products as SMULL and SMULL2 but add them into the destination:
    //
    //   d (before): [d0       | d1       | d2       | d3      ]
    //             + [a0*b0    | a1*b1    | a2*b2    | a3*b3   ]   (SMLAL)
    //   d (after):  [d0+a0*b0 | d1+a1*b1 | d2+a2*b2 | d3+a3*b3]
    //
    // So N dot products cost SMULL + SMULL2 for the first, SMLAL + SMLAL2 for each further one, and a
    // single ADDP, instead of three instructions each plus the adds joining them.
    //
    // The adds form a tree whose leaves are dot products, widening multiplies (VectorMulLow and
    // VectorMulHigh), or any other value. Because every add in it is an i32x4 add, the leaves can be
    // summed in any order. The tree is flattened into its leaves, the dot products are fused as above,
    // the widening multiplies are accumulated onto the paired sum with SMLAL/SMLAL2 (or UMLAL/UMLAL2),
    // and the remaining leaves are added with ADD. A leaf or inner add is absorbed only when this tree
    // is its sole user; otherwise it is computed on its own and joins as an ordinary leaf.
    bool tryEmitSumOfDotProducts()
    {
        ASSERT(isARM64());

        // Every i32x4 add retries this on its own subtree, so bounding the walk keeps lowering linear.
        static constexpr unsigned maxVisitedAdds = 8;
        // A fused dot product keeps both of its inputs live until the root add instead of until the dot product.
        static constexpr unsigned maxDotProducts = 6;

        Vector<Value*, 8> dotProducts;
        Vector<Value*, 8> multiplies;
        Vector<Value*, 8> otherAddends;
        Vector<Value*, 8> internalAdds;
        unsigned visitedAdds = 0;

        auto isFusableMultiply = [&](Value* value) {
            if (value->opcode() != B3::VectorMulLow && value->opcode() != B3::VectorMulHigh)
                return false;
            return value->as<SIMDValue>()->simdLane() == SIMDLane::i32x4;
        };

        auto collect = [&](auto& collect, Value* addend) -> void {
            if (!canBeInternal(addend)) {
                otherAddends.append(addend);
                return;
            }
            if (addend->opcode() == B3::VectorDotProduct && dotProducts.size() < maxDotProducts) {
                dotProducts.append(addend);
                return;
            }
            if (isFusableMultiply(addend)) {
                multiplies.append(addend);
                return;
            }
            if (addend->opcode() == B3::VectorAdd && addend->as<SIMDValue>()->simdLane() == SIMDLane::i32x4 && visitedAdds < maxVisitedAdds) {
                ++visitedAdds;
                size_t fusedLeaves = dotProducts.size() + multiplies.size();
                size_t internalAddsSize = internalAdds.size();
                size_t otherAddendsSize = otherAddends.size();
                internalAdds.append(addend);
                collect(collect, addend->child(0));
                collect(collect, addend->child(1));
                // Flattening a subtree with nothing to fuse would turn its balanced adds into a serial chain.
                if (dotProducts.size() + multiplies.size() == fusedLeaves) {
                    internalAdds.shrink(internalAddsSize);
                    otherAddends.shrink(otherAddendsSize);
                    otherAddends.append(addend);
                }
                return;
            }
            otherAddends.append(addend);
        };
        collect(collect, m_value->child(0));
        collect(collect, m_value->child(1));

        if (dotProducts.size() < 2)
            return false;

        for (Value* value : internalAdds)
            commitInternal(value);
        for (Value* value : dotProducts)
            commitInternal(value);
        for (Value* value : multiplies)
            commitInternal(value);

        // The dot product's inputs are i16x8 and its products are widened to i32x4.
        Arg info = Arg::simdInfo({ SIMDLane::i32x4, SIMDSignMode::Signed });
        Tmp low = m_code.newTmp(FP);
        Tmp high = m_code.newTmp(FP);
        append(Air::VectorMulLow, info, tmp(dotProducts[0]->child(0)), tmp(dotProducts[0]->child(1)), low);
        append(Air::VectorMulHigh, info, tmp(dotProducts[0]->child(0)), tmp(dotProducts[0]->child(1)), high);
        for (unsigned i = 1; i < dotProducts.size(); ++i) {
            append(Air::VectorMulAddLow, info, tmp(dotProducts[i]->child(0)), tmp(dotProducts[i]->child(1)), low);
            append(Air::VectorMulAddHigh, info, tmp(dotProducts[i]->child(0)), tmp(dotProducts[i]->child(1)), high);
        }

        // Defining the result last lets it share a register with a loop-carried accumulator addend.
        Tmp result = tmp(m_value);
        Tmp sum = otherAddends.isEmpty() ? result : low;
        append(Air::VectorAddPairwise, Arg::simdInfo({ SIMDLane::i32x4, SIMDSignMode::None }), low, high, sum);
        for (Value* multiply : multiplies) {
            Air::Opcode opcode = multiply->opcode() == B3::VectorMulHigh ? Air::VectorMulAddHigh : Air::VectorMulAddLow;
            append(opcode, Arg::simdInfo(multiply->as<SIMDValue>()->simdInfo()), tmp(multiply->child(0)), tmp(multiply->child(1)), sum);
        }
        for (unsigned i = 0; i < otherAddends.size(); ++i) {
            Tmp destination = i + 1 == otherAddends.size() ? result : sum;
            append(Air::VectorAdd, Arg::simdInfo(m_value->as<SIMDValue>()->simdInfo()), sum, tmp(otherAddends[i]), destination);
        }
        return true;
    }

    // i64x2 multiply has no native vector instruction on any of our targets.
    void emitVectorMulInt64(SIMDValue* value)
    {
        Tmp lhs = tmp(value->child(0));
        Tmp rhs = tmp(value->child(1));
        Tmp dst = tmp(value);

        Tmp lhsLower = m_code.newTmp(GP);
        Tmp lhsUpper = m_code.newTmp(GP);
        Tmp rhsLower = m_code.newTmp(GP);
        Tmp rhsUpper = m_code.newTmp(GP);

        append(Air::VectorExtractLaneInt64, Arg::imm(0), lhs, lhsLower);
        append(Air::VectorExtractLaneInt64, Arg::imm(1), lhs, lhsUpper);
        append(Air::VectorExtractLaneInt64, Arg::imm(0), rhs, rhsLower);
        append(Air::VectorExtractLaneInt64, Arg::imm(1), rhs, rhsUpper);

        append(Air::Mul64, lhsLower, rhsLower);
        append(Air::Mul64, lhsUpper, rhsUpper);
        append(Air::VectorSplatInt64, rhsLower, dst);
        append(Air::VectorReplaceLaneInt64, Arg::imm(1), rhsUpper, dst);
    }

    // Returns a GP tmp that is nonzero exactly when every lane of the vector is nonzero.
    Tmp emitVectorAllTrueBitsARM64(SIMDValue* value)
    {
        SIMDInfo simdInfo = value->simdInfo();
        Tmp vec = tmp(value->child(0));

        Tmp vtmp = m_code.newTmp(FP);

        ASSERT(scalarTypeIsIntegral(simdInfo.lane));
        switch (simdInfo.lane) {
        case SIMDLane::i64x2:
            append(Air::CompareIntegerVectorWithZero, Arg::relCond(MacroAssembler::NotEqual), Arg::simdInfo(simdInfo), vec, vtmp);
            append(Air::VectorUnsignedMin, Arg::simdInfo({ SIMDLane::i32x4, SIMDSignMode::None }), vtmp, vtmp);
            break;
        case SIMDLane::i32x4:
        case SIMDLane::i16x8:
        case SIMDLane::i8x16:
            append(Air::VectorUnsignedMin, Arg::simdInfo(simdInfo), vec, vtmp);
            break;
        default:
            RELEASE_ASSERT_NOT_REACHED();
        }

        Tmp gptmp = m_code.newTmp(GP);
        append(Air::MoveFloatTo32, vtmp, gptmp);
        return gptmp;
    }

    void emitVectorAllTrueARM64(SIMDValue* value)
    {
        append(Air::Compare32, Arg::relCond(MacroAssembler::NotEqual), emitVectorAllTrueBitsARM64(value), Arg::imm(0), tmp(value));
    }

    // Returns a GP tmp that is nonzero exactly when some bit of the vector is set.
    Tmp emitVectorAnyTrueBitsARM64(SIMDValue* value)
    {
        Tmp vec = tmp(value->child(0));

        Tmp gptmp = m_code.newTmp(GP);
        Tmp vtmp = m_code.newTmp(FP);

        append(Air::VectorUnsignedMax, Arg::simdInfo({ SIMDLane::i32x4, SIMDSignMode::None }), vec, vtmp);
        append(Air::MoveFloatTo32, vtmp, gptmp);
        return gptmp;
    }

    void emitVectorAnyTrueARM64(SIMDValue* value)
    {
        append(Air::Compare32, Arg::relCond(MacroAssembler::NotEqual), emitVectorAnyTrueBitsARM64(value), Arg::imm(0), tmp(value));
    }

    void emitVectorAbsFloatX86(SIMDValue* value)
    {
        SIMDInfo simdInfo = value->simdInfo();
        Tmp vec = tmp(value->child(0));
        Tmp dst = tmp(value);

        Tmp fptmp = m_code.newTmp(FP);
        Tmp gptmp = m_code.newTmp(GP);

        if (simdInfo.lane == SIMDLane::f32x4) {
            append(Air::Move, Arg::imm(0x7fffffff), gptmp);
            append(Air::Move32ToFloat, gptmp, fptmp);
            append(Air::VectorSplatFloat32, fptmp, fptmp);
        } else {
            append(Air::Move, Arg::bigImm(0x7fffffffffffffff), gptmp);
            append(Air::Move64ToDouble, gptmp, fptmp);
            append(Air::VectorSplatFloat64, fptmp, fptmp);
        }
        append(Air::VectorAnd, Arg::simdInfo({ SIMDLane::v128, SIMDSignMode::None }), vec, fptmp, dst);
    }

    void emitVectorMinX86(SIMDValue* value)
    {
        // Intel's vectorized minimum instruction has slightly different semantics to the WebAssembly vectorized
        // minimum instruction, namely in terms of signed zero values and propagating NaNs. VectorPmin implements
        // a fast version of this instruction that compiles down to a single op, without conforming tothe exact
        // semantics. In order to precisely implement VectorMin, we need to do extra work on Intel to check for
        // the necessary edge cases.

        SIMDInfo simdInfo = value->simdInfo();
        Tmp lhs = tmp(value->child(0));
        Tmp rhs = tmp(value->child(1));
        Tmp dst = tmp(value);

        Tmp scratch = m_code.newTmp(FP);

        // Compute result in both directions.
        append(Air::VectorPmin, Arg::simdInfo(simdInfo), rhs, lhs, scratch);
        append(Air::VectorPmin, Arg::simdInfo(simdInfo), lhs, rhs, dst);

        // OR results, propagating the sign bit for negative zeroes, and NaNs.
        append(Air::VectorOr, Arg::simdInfo({ SIMDLane::v128, SIMDSignMode::None }), scratch, dst, scratch);

        // Canonicalize NaNs by checking for unordered values and clearing payload if necessary.
        append(Air::CompareFloatingPointVectorUnordered, Arg::simdInfo(simdInfo), dst, scratch, dst);
        append(Air::VectorOr, Arg::simdInfo({ SIMDLane::v128, SIMDSignMode::None }), scratch, dst, scratch);
        SIMDLane equivalentIntegerLane = simdInfo.lane == SIMDLane::f32x4 ? SIMDLane::i32x4 : SIMDLane::i64x2;
        append(Air::VectorUshr8, Arg::simdInfo({ equivalentIntegerLane, SIMDSignMode::None }), dst, Arg::imm(simdInfo.lane == SIMDLane::f32x4 ? 10 : 13), dst);
        append(Air::VectorAndnot, Arg::simdInfo({ SIMDLane::v128, SIMDSignMode::None }), scratch, dst, dst);
    }

    void emitVectorMaxX86(SIMDValue* value)
    {
        // Intel's vectorized maximum instruction has slightly different semantics to the WebAssembly vectorized
        // minimum instruction, namely in terms of signed zero values and propagating NaNs. VectorPmax implements
        // a fast version of this instruction that compiles down to a single op, without conforming to the exact
        // semantics. In order to precisely implement VectorMax, we need to do extra work on Intel to check for
        // the necessary edge cases.

        SIMDInfo simdInfo = value->simdInfo();
        Tmp lhs = tmp(value->child(0));
        Tmp rhs = tmp(value->child(1));
        Tmp dst = tmp(value);

        Tmp scratch = m_code.newTmp(FP);

        // Compute result in both directions.
        append(Air::VectorPmax, Arg::simdInfo(simdInfo), rhs, lhs, scratch);
        append(Air::VectorPmax, Arg::simdInfo(simdInfo), lhs, rhs, dst);

        // Check for discrepancies by XORing the two results together.
        append(Air::VectorXor, Arg::simdInfo({ SIMDLane::v128, SIMDSignMode::None }), scratch, dst, dst);

        // OR results, propagating the sign bit for negative zeroes, and NaNs.
        append(Air::VectorOr, Arg::simdInfo({ SIMDLane::v128, SIMDSignMode::None }), scratch, dst, scratch);

        // Propagate discrepancies in the sign bit.
        append(Air::VectorSub, Arg::simdInfo(simdInfo), scratch, dst, scratch);

        // Canonicalize NaNs by checking for unordered values and clearing payload if necessary.
        append(Air::CompareFloatingPointVectorUnordered, Arg::simdInfo(simdInfo), dst, scratch, dst);
        SIMDLane equivalentIntegerLane = simdInfo.lane == SIMDLane::f32x4 ? SIMDLane::i32x4 : SIMDLane::i64x2;
        append(Air::VectorUshr8, Arg::simdInfo({ equivalentIntegerLane, SIMDSignMode::None }), dst, Arg::imm(simdInfo.lane == SIMDLane::f32x4 ? 10 : 13), dst);
        append(Air::VectorAndnot, Arg::simdInfo({ SIMDLane::v128, SIMDSignMode::None }), scratch, dst, dst);
    }

    void emitVectorBitmaskARM64(SIMDValue* value)
    {
        SIMDInfo simdInfo = value->simdInfo();
        Tmp vector = tmp(value->child(0));
        Tmp dst = tmp(value);

        if (simdInfo.lane == SIMDLane::i64x2) {
            Tmp vectorTmp = m_code.newTmp(FP);
            Tmp gpTmp = m_code.newTmp(GP);
            // This might look bad, but remember: every bit of information we destroy contributes to the heat death of the universe.
            append(Air::VectorSshr8, Arg::simdInfo({ SIMDLane::i64x2, SIMDSignMode::None }), vector, Arg::imm(63), vectorTmp);
            append(Air::VectorUnzipEven, Arg::simdInfo({ SIMDLane::i8x16, SIMDSignMode::None }), vectorTmp, vectorTmp, vectorTmp);
            append(Air::MoveDoubleTo64, vectorTmp, gpTmp);
            append(Air::Rshift64, gpTmp, Arg::imm(31), gpTmp);
            append(Air::And32, Arg::bitImm(0b11), gpTmp, dst);
            return;
        }

        Tmp maskTmp = m_code.newTmp(FP);
        auto gpTmp = m_code.newTmp(GP);
        append(Air::Move, Arg::immPtr(vectorBitmaskTower(simdInfo.lane)), gpTmp);
        append(Air::MoveVector, Arg::addr(gpTmp), maskTmp);

        Tmp vectorTmp = m_code.newTmp(FP);

        append(Air::VectorSshr8, Arg::simdInfo(simdInfo), vector, Arg::imm(elementByteSize(simdInfo.lane) * 8 - 1), vectorTmp);
        append(Air::VectorAnd, Arg::simdInfo({ SIMDLane::v128, SIMDSignMode::None }), vectorTmp, maskTmp, vectorTmp);

        if (simdInfo.lane == SIMDLane::i8x16) {
            Tmp maskedHi = m_code.newTmp(FP);
            append(Air::VectorExtractPair, Arg::simdInfo({ SIMDLane::i8x16, SIMDSignMode::None }), Arg::imm(8), vectorTmp, vectorTmp, maskedHi);
            append(Air::VectorZipLower, Arg::simdInfo({ SIMDLane::i8x16, SIMDSignMode::None }), vectorTmp, maskedHi, vectorTmp);
            simdInfo.lane = SIMDLane::i16x8;
        }
        append(Air::VectorHorizontalAdd, Arg::simdInfo(simdInfo), vectorTmp, vectorTmp);
        append(Air::MoveFloatTo32, vectorTmp, dst);
    }

    // Kept for debugging: emits a runtime print of the given values.
    template<typename... Arguments>
    [[maybe_unused]] void print(Arguments&&... arguments)
    {
        Value* origin = m_value;
        print(origin, std::forward<Arguments>(arguments)...);
    }

    template<typename... Arguments>
    [[maybe_unused]] void print(Value* origin, Arguments&&... arguments)
    {
        auto printList = Printer::makePrintRecordList(arguments...);
        auto printSpecial = static_cast<Air::PrintSpecial*>(m_code.addSpecial(makeUnique<Air::PrintSpecial>(printList)));
        Vector<Arg> args;
        args.append(Arg::special(printSpecial));
        Printer::appendAirArgs(args, std::forward<Arguments>(arguments)...);
        append(Inst(Air::Patch, origin, WTF::move(args)));
    }

    template<typename... Arguments>
    void append(Air::Kind kind, Arguments&&... arguments)
    {
        m_insts.last().constructAndAppend(kind, m_value, std::forward<Arguments>(arguments)...);
    }
    
    template<typename... Arguments>
    void appendTrapping(Air::Kind kind, Arguments&&... arguments)
    {
        m_insts.last().append(trappingInst(m_value, kind, m_value, std::forward<Arguments>(arguments)...));
    }
    
    void append(Inst&& inst)
    {
        m_insts.last().append(WTF::move(inst));
    }
    void append(const Inst& inst)
    {
        m_insts.last().append(inst);
    }
    
    void appendPatch(StackmapValue* stackmap, Vector<Arg, 8>&& args)
    {
        Inst inst(Air::Patch, stackmap, WTF::move(args));
        inst.fillForms();
        stackmap->freezeConstraints();
        m_insts.last().append(WTF::move(inst));
    }

    void finishAppendingInstructions(Air::BasicBlock* target)
    {
        // Now append the instructions. m_insts contains them in reverse order, so we process
        // it in reverse.
        Air::BasicBlock::InstList& list = target->insts();
        list.reserveCapacity(list.size() + m_insts.insts.size());
        unsigned end = m_insts.insts.size();
        for (unsigned i = m_insts.starts.size(); i--;) {
            unsigned start = m_insts.starts[i];
            for (unsigned index = start; index < end; ++index)
                list.unsafeAppendWithoutCapacityCheck(WTF::move(m_insts.insts[index]));
            end = start;
        }
        m_insts.insts.shrink(0);
        m_insts.starts.shrink(0);
    }
    
    Air::BasicBlock* newBlock()
    {
        return m_blockInsertionSet.insertAfter(m_blockToBlock[m_block]);
    }

    // NOTE: This will create a continuation block (`nextBlock`) *after* any blocks you've created using
    // newBlock(). So, it's preferable to create all of your blocks upfront using newBlock(). Also note
    // that any code you emit before this will be prepended to the continuation, and any code you emit
    // after this will be appended to the previous block.
    void splitBlock(Air::BasicBlock*& previousBlock, Air::BasicBlock*& nextBlock)
    {
        Air::BasicBlock* block = m_blockToBlock[m_block];
        
        previousBlock = block;
        nextBlock = m_blockInsertionSet.insertAfter(block);
        
        finishAppendingInstructions(nextBlock);
        nextBlock->successors() = block->successors();
        block->successors().clear();
        
        m_insts.beginGroup();
    }
    
    template<typename T, typename... Arguments>
    T* ensureSpecial(T*& field, Arguments&&... arguments)
    {
        if (!field) {
            field = static_cast<T*>(
                m_code.addSpecial(makeUnique<T>(std::forward<Arguments>(arguments)...)));
        }
        return field;
    }

    template<typename... Arguments>
    CheckSpecial* ensureCheckSpecial(Arguments&&... arguments)
    {
        CheckSpecial::Key key(std::forward<Arguments>(arguments)...);
        auto result = m_checkSpecials.add(key, nullptr);
        return ensureSpecial(result.iterator->value, key);
    }

    struct MoveToRegister {
        Value* value;
        Reg reg;
    };

    static Reg registerOfParameter(Value* value)
    {
        while (value->opcode() == Identity || value->opcode() == Trunc)
            value = value->child(0);
        return value->opcode() == ArgumentReg ? value->as<ArgumentRegValue>()->argumentReg() : Reg();
    }

    // In front of a call that few runs of the function reach, a parameter leaves its register before another operand is moved there. Otherwise the two overlap,
    // the parameter cannot stay where it arrived, and the entry of the function copies it for every run. A call that most runs reach needs the copy anyway,
    // and the sooner it is made the sooner the register is free for what the call wants there.
    void appendMovesToRegisters(Vector<MoveToRegister, 4>& moves)
    {
        bool isReachedByFewRuns = 2 * m_block->frequency() <= m_procedure.at(0)->frequency();
        while (!moves.isEmpty()) {
            size_t next = !isReachedByFewRuns ? 0 : moves.findIf([&](const MoveToRegister& move) {
                return std::ranges::none_of(moves, [&](const MoveToRegister& other) {
                    return &other != &move && registerOfParameter(other.value) == move.reg;
                });
            });
            if (next == notFound)
                next = 0;
            Value* value = moves[next].value;
            moveToTmp(relaxedMoveForType(value->type()), immOrTmpOrZeroReg(value), Tmp(moves[next].reg));
            moves.removeAt(next);
        }
    }

    template<size_t argsInlineCapacity>
    void fillStackmap(Vector<Arg, argsInlineCapacity>& args, StackmapValue* stackmap, unsigned numSkipped)
    {
        Vector<MoveToRegister, 4> movesToRegisters;
        for (unsigned i = numSkipped; i < stackmap->numChildren(); ++i) {
            ConstrainedValue value = stackmap->constrainedChild(i);

            Arg arg;
            switch (value.rep().kind()) {
            case ValueRep::WarmAny:
            case ValueRep::ColdAny:
            case ValueRep::LateColdAny:
                if (imm(value.value()))
                    arg = imm(value.value());
                else if (value.value()->hasInt64())
                    arg = Arg::bigImm(value.value()->asInt64());
                else if (value.value()->hasDouble() && canBeInternal(value.value())) {
                    commitInternal(value.value());
                    arg = Arg::bigImm(std::bit_cast<int64_t>(value.value()->asDouble()));
                } else if (value.value()->hasFloat() && canBeInternal(value.value())) {
                    commitInternal(value.value());
                    arg = Arg::bigImm(static_cast<uint64_t>(std::bit_cast<uint32_t>(value.value()->asFloat())));
                } else
                    arg = tmp(value.value());
                break;
            case ValueRep::SomeRegister:
            case ValueRep::SomeLateRegister:
                arg = tmp(value.value());
                break;
            case ValueRep::SomeRegisterWithClobber: {
                Tmp dstTmp = m_code.newTmp(value.value()->resultBank());
                moveToTmp(relaxedMoveForType(value.value()->type()), immOrTmpOrZeroReg(value.value()), dstTmp);
                arg = dstTmp;
                break;
            }
            case ValueRep::LateRegister:
                // A LateRegister input becomes an Arg::LateUse, whose live range covers both the
                // early and the late point, so it interferes with either clobber set. Register
                // becomes an early Arg::Use, which only reaches the early one.
                stackmap->lateClobbered().remove(value.rep().reg());
                [[fallthrough]];
            case ValueRep::Register: {
                stackmap->earlyClobbered().remove(value.rep().reg());
                Tmp dstTmp = Tmp(value.rep().reg());
                if (m_procedure.policy().selection.extendsInstructionSelection)
                    movesToRegisters.append({ value.value(), value.rep().reg() });
                else
                    moveToTmp(relaxedMoveForType(value.value()->type()), immOrTmpOrZeroReg(value.value()), dstTmp);
                arg = dstTmp;
                break;
            }
            case ValueRep::StackArgument:
                arg = Arg::callArg(value.rep().offsetFromSP());
                append(trappingInst(m_value, createStore(moveForType(value.value()->type()), value.value(), arg)));
                break;
            default:
                RELEASE_ASSERT_NOT_REACHED();
                break;
            }
            args.append(arg);
        }
        appendMovesToRegisters(movesToRegisters);
    }
    
    // Create an Inst to do the comparison specified by the given value.
    template<typename CompareFunctor, typename TestFunctor, typename CompareDoubleFunctor, typename CompareFloatFunctor, typename CompareDoubleWithZeroFunctor, typename CompareFloatWithZeroFunctor>
    Inst createGenericCompare(
        Value* value,
        NOESCAPE const CompareFunctor& compare, // Signature: (Width, Arg relCond, Arg, Arg) -> Inst
        NOESCAPE const TestFunctor& test, // Signature: (Width, Arg resCond, Arg, Arg) -> Inst
        NOESCAPE const CompareDoubleFunctor& compareDouble, // Signature: (Arg doubleCond, Arg, Arg) -> Inst
        NOESCAPE const CompareFloatFunctor& compareFloat, // Signature: (Arg doubleCond, Arg, Arg) -> Inst
        NOESCAPE const CompareDoubleWithZeroFunctor& compareDoubleWithZero, // Signature: (Arg doubleCond, Arg) -> Inst
        NOESCAPE const CompareFloatWithZeroFunctor& compareFloatWithZero, // Signature: (Arg doubleCond, Arg) -> Inst
        bool inverted = false)
    {
        // NOTE: This is totally happy to match comparisons that have already been computed elsewhere
        // since on most architectures, the cost of branching on a previously computed comparison
        // result is almost always higher than just doing another fused compare/branch. The only time
        // it could be worse is if we have a binary comparison and both operands are variables (not
        // constants), and we encounter register pressure. Even in this case, duplicating the compare
        // so that we can fuse it to the branch will be more efficient most of the time, since
        // register pressure is not *that* common. For this reason, this algorithm will always
        // duplicate the comparison.
        //
        // However, we cannot duplicate loads. The canBeInternal() on a load will assume that we
        // already validated canBeInternal() on all of the values that got us to the load. So, even
        // if we are sharing a value, we still need to call canBeInternal() for the purpose of
        // tracking whether we are still in good shape to fuse loads.
        //
        // We could even have a chain of compare values that we fuse, and any member of the chain
        // could be shared. Once any of them are shared, then the shared one's transitive children
        // cannot be locked (i.e. commitInternal()). But if none of them are shared, then we want to
        // lock all of them because that's a prerequisite to fusing the loads so that the loads don't
        // get duplicated. For example, we might have: 
        //
        //     @tmp1 = LessThan(@a, @b)
        //     @tmp2 = Equal(@tmp1, 0)
        //     Branch(@tmp2)
        //
        // If either @a or @b are loads, then we want to have locked @tmp1 and @tmp2 so that they
        // don't emit the loads a second time. But if we had another use of @tmp2, then we cannot
        // lock @tmp1 (or @a or @b) because then we'll get into trouble when the other values that
        // try to share @tmp1 with us try to do their lowering.
        //
        // There's one more wrinkle. If we don't lock an internal value, then this internal value may
        // have already separately locked its children. So, if we're not locking a value then we need
        // to make sure that its children aren't locked. We encapsulate this in two ways:
        //
        // canCommitInternal: This variable tells us if the values that we've fused so far are
        // locked. This means that we're not sharing any of them with anyone. This permits us to fuse
        // loads. If it's false, then we cannot fuse loads and we also need to ensure that the
        // children of any values we try to fuse-by-sharing are not already locked. You don't have to
        // worry about the children locking thing if you use prepareToFuse() before trying to fuse a
        // sharable value. But, you do need to guard any load fusion by checking if canCommitInternal
        // is true.
        //
        // FusionResult prepareToFuse(value): Call this when you think that you would like to fuse
        // some value and that value is not a load. It will automatically handle the shared-or-locked
        // issues and it will clear canCommitInternal if necessary. This will return CannotFuse
        // (which acts like false) if the value cannot be locked and its children are locked. That's
        // rare, but you just need to make sure that you do smart things when this happens (i.e. just
        // use the value rather than trying to fuse it). After you call prepareToFuse(), you can
        // still change your mind about whether you will actually fuse the value. If you do fuse it,
        // you need to call commitFusion(value, fusionResult).
        //
        // commitFusion(value, fusionResult): Handles calling commitInternal(value) if fusionResult
        // is FuseAndCommit.
        
        bool canCommitInternal = true;

        enum FusionResult {
            CannotFuse,
            FuseAndCommit,
            Fuse
        };
        auto prepareToFuse = [&] (Value* value) -> FusionResult {
            if (value == m_value) {
                // It's not actually internal. It's the root value. We're good to go.
                return Fuse;
            }

            if (canCommitInternal && canBeInternal(value)) {
                // We are the only users of this value. This also means that the value's children
                // could not have been locked, since we have now proved that m_value dominates value
                // in the data flow graph. To only other way to value is from a user of m_value. If
                // value's children are shared with others, then they could not have been locked
                // because their use count is greater than 1. If they are only used from value, then
                // in order for value's children to be locked, value would also have to be locked,
                // and we just proved that it wasn't.
                return FuseAndCommit;
            }

            // We're going to try to share value with others. It's possible that some other basic
            // block had already emitted code for value and then matched over its children and then
            // locked them, in which case we just want to use value instead of duplicating it. So, we
            // validate the children. Note that this only arises in linear chains like:
            //
            //     BB#1:
            //         @1 = Foo(...)
            //         @2 = Bar(@1)
            //         Jump(#2)
            //     BB#2:
            //         @3 = Baz(@2)
            //
            // Notice how we could start by generating code for BB#1 and then decide to lock @1 when
            // generating code for @2, if we have some way of fusing Bar and Foo into a single
            // instruction. This is legal, since indeed @1 only has one user. The fact that @2 now
            // has a tmp (i.e. @2 is pinned), canBeInternal(@2) will return false, which brings us
            // here. In that case, we cannot match over @2 because then we'd hit a hazard if we end
            // up deciding not to fuse Foo into the fused Baz/Bar.
            //
            // Happily, there are only two places where this kind of child validation happens is in
            // rules that admit sharing, like this and effectiveAddress().
            //
            // N.B. We could probably avoid the need to do value locking if we committed to a well
            // chosen code generation order. For example, if we guaranteed that all of the users of
            // a value get generated before that value, then there's no way for the lowering of @3 to
            // see @1 locked. But we don't want to do that, since this is a greedy instruction
            // selector and so we want to be able to play with order.
            for (Value* child : value->children()) {
                if (m_locked.contains(child))
                    return CannotFuse;
            }

            // It's safe to share value, but since we're sharing, it means that we aren't locking it.
            // If we don't lock it, then fusing loads is off limits and all of value's children will
            // have to go through the sharing path as well. Fusing loads is off limits because the load
            // could already have been emitted elsehwere - so fusing it here would duplicate the load.
            // We don't consider that to be a legal optimization.
            canCommitInternal = false;
            
            return Fuse;
        };

        auto commitFusion = [&] (Value* value, FusionResult result) {
            if (result == FuseAndCommit)
                commitInternal(value);
        };
        
        // Chew through any inversions. This loop isn't necessary for comparisons and branches, but
        // we do need at least one iteration of it for Check.
        for (;;) {
            // ZExt32(x) and SExt32(x) are zero exactly when x is.
            if (m_procedure.policy().selection.extendsInstructionSelection && (value->opcode() == ZExt32 || value->opcode() == SExt32) && value != m_value && canCommitInternal && canBeInternal(value)) {
                commitInternal(value);
                value = value->child(0);
                continue;
            }

            bool shouldInvert =
                (value->opcode() == BitXor && value->child(1)->hasInt() && (value->child(1)->asInt() == 1) && value->child(0)->returnsBool())
                || (value->opcode() == Equal && value->child(1)->isInt(0));
            if (!shouldInvert)
                break;

            FusionResult fusionResult = prepareToFuse(value);
            if (fusionResult == CannotFuse)
                break;
            commitFusion(value, fusionResult);
            
            value = value->child(0);
            inverted = !inverted;
        }

        auto createRelCond = [&] (
            MacroAssembler::RelationalCondition relationalCondition,
            MacroAssembler::DoubleCondition doubleCondition) {
            Arg relCond = Arg::relCond(relationalCondition).inverted(inverted);
            Arg doubleCond = Arg::doubleCond(doubleCondition).inverted(inverted);
            Value* left = value->child(0);
            Value* right = value->child(1);

            if (value->child(0)->type().isInt()) {
                Arg rightImm = imm(right);

                auto tryCompare = [&] (
                    Width width, ArgPromise&& left, ArgPromise&& right) -> Inst {
                    if (Inst result = compare(width, relCond, left, right))
                        return result;
                    if (Inst result = compare(width, relCond.flipped(), right, left))
                        return result;
                    return Inst();
                };

                auto tryCompareLoadImm = [&] (
                    Width width, B3::Opcode loadOpcode, Arg::Signedness signedness) -> Inst {
                    if (left->opcode() != loadOpcode)
                        return Inst();
                    if (rightImm && rightImm.isRepresentableAs(width, signedness)) {
                        if (Inst result = tryCompare(width, loadPromise(left, loadOpcode), rightImm)) {
                            commitInternal(left);
                            return result;
                        }
                    }
                    return Inst();
                };

                Width width = value->child(0)->resultWidth();
                
                if (canCommitInternal) {
                    // First handle compares that involve fewer bits than B3's type system supports.
                    // This is pretty important. For example, we want this to be a single
                    // instruction:
                    //
                    //     @1 = Load8S(...)
                    //     @2 = Const32(...)
                    //     @3 = LessThan(@1, @2)
                    //     Branch(@3)
                
                    if (relCond.isSignedCond()) {
                        if (Inst result = tryCompareLoadImm(Width8, Load8S, Arg::Signed))
                            return result;
                    }
                
                    if (relCond.isUnsignedCond()) {
                        if (Inst result = tryCompareLoadImm(Width8, Load8Z, Arg::Unsigned))
                            return result;
                    }

                    if (relCond.isSignedCond()) {
                        if (Inst result = tryCompareLoadImm(Width16, Load16S, Arg::Signed))
                            return result;
                    }
                
                    if (relCond.isUnsignedCond()) {
                        if (Inst result = tryCompareLoadImm(Width16, Load16Z, Arg::Unsigned))
                            return result;
                    }

                    // Now handle compares that involve a load and an immediate.

                    if (Inst result = tryCompareLoadImm(width, Load, Arg::Signed))
                        return result;

                    // Now handle compares that involve a load. It's not obvious that it's better to
                    // handle this before the immediate cases or not. Probably doesn't matter.

                    if (left->opcode() == Load) {
                        if (Inst result = tryCompare(width, loadPromise(left), tmpPromise(right))) {
                            commitInternal(left);
                            return result;
                        }
                    }
                
                    if (right->opcode() == Load) {
                        if (Inst result = tryCompare(width, tmpPromise(left), loadPromise(right))) {
                            commitInternal(right);
                            return result;
                        }
                    }
                }

                // Now handle compares that involve an immediate and a tmp.
                
                if (rightImm && rightImm.isRepresentableAs<int32_t>()) {
                    if (Inst result = tryCompare(width, tmpPromise(left), rightImm))
                        return result;
                }

                // Finally, handle comparison between tmps.
                ArgPromise leftPromise = tmpPromise(left);
                ArgPromise rightPromise = tmpPromise(right);
                return compare(width, relCond, leftPromise, rightPromise);
            }

            ArgPromise leftPromise = tmpPromise(left);
            if (value->child(0)->type() == Double) {
                if (right->hasDouble() && std::bit_cast<uint64_t>(right->asDouble()) == std::bit_cast<uint64_t>(0.0)) {
                    if (Inst result = compareDoubleWithZero(doubleCond, leftPromise)) {
                        if (canBeInternal(right))
                            commitInternal(right);
                        return result;
                    }
                }
            }

            if (value->child(0)->type() == Float) {
                if (right->hasFloat() && std::bit_cast<uint32_t>(right->asFloat()) == std::bit_cast<uint32_t>(0.0f)) {
                    if (Inst result = compareFloatWithZero(doubleCond, leftPromise)) {
                        if (canBeInternal(right))
                            commitInternal(right);
                        return result;
                    }
                }
            }

            // Floating point comparisons can't really do anything smart at this point.
            ArgPromise rightPromise = tmpPromise(right);
            if (value->child(0)->type() == Float)
                return compareFloat(doubleCond, leftPromise, rightPromise);
            return compareDouble(doubleCond, leftPromise, rightPromise);
        };

        Width width = value->resultWidth();
        Arg resCond = Arg::resCond(MacroAssembler::NonZero).inverted(inverted);
        
        auto tryTest = [&] (
            Width width, ArgPromise&& left, ArgPromise&& right) -> Inst {
            if (Inst result = test(width, resCond, left, right))
                return result;
            if (Inst result = test(width, resCond, right, left))
                return result;
            return Inst();
        };

        auto attemptFused = [&] () -> Inst {
            switch (value->opcode()) {
            case NotEqual:
                return createRelCond(MacroAssembler::NotEqual, MacroAssembler::DoubleNotEqualOrUnordered);
            case Equal:
                return createRelCond(MacroAssembler::Equal, MacroAssembler::DoubleEqualAndOrdered);
            case LessThan:
                return createRelCond(MacroAssembler::LessThan, MacroAssembler::DoubleLessThanAndOrdered);
            case GreaterThan:
                return createRelCond(MacroAssembler::GreaterThan, MacroAssembler::DoubleGreaterThanAndOrdered);
            case LessEqual:
                return createRelCond(MacroAssembler::LessThanOrEqual, MacroAssembler::DoubleLessThanOrEqualAndOrdered);
            case GreaterEqual:
                return createRelCond(MacroAssembler::GreaterThanOrEqual, MacroAssembler::DoubleGreaterThanOrEqualAndOrdered);
            case EqualOrUnordered:
                // The integer condition is never used in this case.
                return createRelCond(MacroAssembler::Equal, MacroAssembler::DoubleEqualOrUnordered);
            case Above:
                // We use a bogus double condition because these integer comparisons won't got down that
                // path anyway.
                return createRelCond(MacroAssembler::Above, MacroAssembler::DoubleEqualAndOrdered);
            case Below:
                return createRelCond(MacroAssembler::Below, MacroAssembler::DoubleEqualAndOrdered);
            case AboveEqual:
                return createRelCond(MacroAssembler::AboveOrEqual, MacroAssembler::DoubleEqualAndOrdered);
            case BelowEqual:
                return createRelCond(MacroAssembler::BelowOrEqual, MacroAssembler::DoubleEqualAndOrdered);
            case BitAnd: {
                Value* left = value->child(0);
                Value* right = value->child(1);

                bool hasRightConst;
                int64_t rightConst;
                Arg rightImm;
                Arg rightImm64;

                hasRightConst = right->hasInt();
                if (hasRightConst) {
                    rightConst = right->asInt();
                    rightImm = bitImm(right);
                    rightImm64 = bitImm64(right);
                }
                
                auto tryTestLoadImm = [&] (Width width, Arg::Signedness signedness, B3::Opcode loadOpcode) -> Inst {
                    if (!hasRightConst || left->opcode() != loadOpcode || !canReadInPlace(left, width))
                        return Inst();
                    // MacroAssemblerX86_64::generateTest32(Address, ..) reads the one byte that the mask has bits in.
                    if (isX86() && width == Width32 && left->traps() && loadPromise(left, loadOpcode).kind() == Arg::Addr && isWithinOneByte(static_cast<uint32_t>(rightConst)))
                        return Inst();
                    // Signed loads will create high bits, so if the immediate has high bits
                    // then we cannot proceed. Consider BitAnd(Load8S(ptr), 0x101). This cannot
                    // be turned into testb (ptr), $1, since if the high bit within that byte
                    // was set then it would be extended to include 0x100. The handling below
                    // won't anticipate this, so we need to catch it here.
                    if (signedness == Arg::Signed
                        && !Arg::isRepresentableAs(width, Arg::Unsigned, rightConst))
                        return Inst();
                    
                    // FIXME: If this is unsigned then we can chop things off of the immediate.
                    // This might make the immediate more legal. Perhaps that's a job for
                    // strength reduction?
                    // https://bugs.webkit.org/show_bug.cgi?id=169248
                    
                    if (rightImm) {
                        if (Inst result = tryTest(width, loadPromise(left, loadOpcode), rightImm)) {
                            commitInternal(left);
                            return result;
                        }
                    }
                    if (rightImm64) {
                        if (Inst result = tryTest(width, loadPromise(left, loadOpcode), rightImm64)) {
                            commitInternal(left);
                            return result;
                        }
                    }
                    return Inst();
                };

                if (canCommitInternal) {
                    // First handle test's that involve fewer bits than B3's type system supports.

                    if (Inst result = tryTestLoadImm(Width8, Arg::Unsigned, Load8Z))
                        return result;
                    
                    if (Inst result = tryTestLoadImm(Width8, Arg::Signed, Load8S))
                        return result;
                    
                    if (Inst result = tryTestLoadImm(Width16, Arg::Unsigned, Load16Z))
                        return result;
                    
                    if (Inst result = tryTestLoadImm(Width16, Arg::Signed, Load16S))
                        return result;

                    // This allows us to use a 32-bit test for 64-bit BitAnd if the immediate is
                    // representable as an unsigned 32-bit value. The logic involved is the same
                    // as if we were pondering using a 32-bit test for
                    // BitAnd(SExt(Load(ptr)), const), in the sense that in both cases we have
                    // to worry about high bits. So, we use the "Signed" version of this helper.
                    if (Inst result = tryTestLoadImm(Width32, Arg::Signed, Load))
                        return result;
                    
                    // This is needed to handle 32-bit test for arbitrary 32-bit immediates.
                    if (Inst result = tryTestLoadImm(width, Arg::Unsigned, Load))
                        return result;
                    
                    // Now handle test's that involve a load.
                    
                    Width width = value->child(0)->resultWidth();
                    if (left->opcode() == Load) {
                        if (Inst result = tryTest(width, loadPromise(left), tmpPromise(right))) {
                            commitInternal(left);
                            return result;
                        }
                    }
                    
                    if (right->opcode() == Load) {
                        if (Inst result = tryTest(width, tmpPromise(left), loadPromise(right))) {
                            commitInternal(right);
                            return result;
                        }
                    }
                }

                // Now handle test's that involve an immediate and a tmp.

                if (hasRightConst) {
                    if ((width == Width32 && rightConst == 0xffffffff)
                        || (width == Width64 && rightConst == -1)) {
                        if (Inst result = tryTest(width, tmpPromise(left), tmpPromise(left)))
                            return result;
                    }
                    if (isRepresentableAs<uint32_t>(rightConst)) {
                        if (Inst result = tryTest(Width32, tmpPromise(left), rightImm))
                            return result;
                        if (Inst result = tryTest(Width32, tmpPromise(left), rightImm64))
                            return result;
                    }
                    if (Inst result = tryTest(width, tmpPromise(left), rightImm))
                        return result;
                    if (Inst result = tryTest(width, tmpPromise(left), rightImm64))
                        return result;
                }

                // Finally, just do tmp's.
                return tryTest(width, tmpPromise(left), tmpPromise(right));
            }
            default:
                return Inst();
            }
        };

        bool isShared = value != m_value && !(canCommitInternal && canBeInternal(value));
        if (isShared && value->opcode() == BitAnd && !m_locked.contains(value->child(0))) {
            if (Arg mask = addressOfPinnedConstant(value->child(1))) {
                if (Inst result = tryTest(width, tmpPromise(value->child(0)), mask))
                    return result;
            }
        }

        if (FusionResult fusionResult = prepareToFuse(value)) {
            if (Inst result = attemptFused()) {
                commitFusion(value, fusionResult);
                return result;
            }
        }

        if (Arg::isValidBitImmForm(-1)) {
            if (canCommitInternal && value->as<MemoryValue>()) {
                // Handle things like Branch(Load8Z(value))

                if (Inst result = tryTest(Width8, loadPromise(value, Load8Z), Arg::bitImm(-1))) {
                    commitInternal(value);
                    return result;
                }

                if (Inst result = tryTest(Width8, loadPromise(value, Load8S), Arg::bitImm(-1))) {
                    commitInternal(value);
                    return result;
                }

                if (Inst result = tryTest(Width16, loadPromise(value, Load16Z), Arg::bitImm(-1))) {
                    commitInternal(value);
                    return result;
                }

                if (Inst result = tryTest(Width16, loadPromise(value, Load16S), Arg::bitImm(-1))) {
                    commitInternal(value);
                    return result;
                }

                if (Inst result = tryTest(width, loadPromise(value), Arg::bitImm(-1))) {
                    commitInternal(value);
                    return result;
                }
            }

            ArgPromise leftPromise = tmpPromise(value);
            ArgPromise rightPromise = Arg::bitImm(-1);
            if (Inst result = test(width, resCond, leftPromise, rightPromise))
                return result;
        }
        
        // Sometimes this is the only form of test available. We prefer not to use this because
        // it's less canonical.
        ArgPromise leftPromise = tmpPromise(value);
        ArgPromise rightPromise = tmpPromise(value);
        return test(width, resCond, leftPromise, rightPromise);
    }

    // ARM64 conditional compare (ccmp) optimization.
    // Converts chains of comparisons like (a == b && c == d) into ccmp instruction sequences.
    // This reduces branches and can improve performance by avoiding branch mispredictions.

    class CompareChainNode {
        WTF_MAKE_TZONE_ALLOCATED(CompareChainNode);
        WTF_MAKE_NONCOPYABLE(CompareChainNode);
    public:
        enum Type : uint8_t { AND, OR, COMPARE };

        CompareChainNode() = default;

        NODELETE bool isComparison() const { return type == COMPARE; }
        NODELETE bool isLogicOp() const { return type == AND || type == OR; }
        NODELETE bool isLegalFirstCombine() const
        {
            return left->isComparison() && right->isComparison();
        }

        NODELETE void setCondition(MacroAssembler::RelationalCondition cond) {
          ASSERT(isLogicOp());
          relCond = cond;
          if (requiresNegation) {
              relCond = MacroAssembler::invert(relCond);
              requiresNegation = false;
          }
        }

        NODELETE void markRequiresNegation()
        {
            if (isComparison()) {
                // Immediately negate the condition for leaf nodes
                relCond = MacroAssembler::invert(relCond);
                requiresNegation = false;
            } else {
                // For logic operations, set flag to be applied later
                requiresNegation = !requiresNegation;
            }
        }

        Value* value { nullptr };
        Type type { COMPARE };
        bool requiresNegation { false };
        MacroAssembler::RelationalCondition relCond { MacroAssembler::Equal };
        CompareChainNode* left { nullptr };
        CompareChainNode* right { nullptr };
    };

    struct ConditionalCompare {
        MacroAssembler::RelationalCondition ccmpCondition; // Condition to execute ccmp
        MacroAssembler::RelationalCondition defaultFlags; // Flags if ccmp doesn't execute
        Value* left;
        Value* right;
        Air::Opcode opcode; // The ccmp opcode (CompareConditionallyOnFlags32/64)
    };

    class CompareSequence {
    public:
        NODELETE void setInitialCompare(Air::Opcode opcode, Value* left, Value* right)
        {
            m_initialLeft = left;
            m_initialRight = right;
            m_initialOpcode = opcode;
            m_hasInitialCompare = true;
        }

        NODELETE bool hasInitialCompare() const { return m_hasInitialCompare; }
        NODELETE Value* initialLeft() const { return m_initialLeft; }
        NODELETE Value* initialRight() const { return m_initialRight; }
        NODELETE Air::Opcode initialOpcode() const { return m_initialOpcode; }

        void addConditionalCompare(Air::Opcode opcode, MacroAssembler::RelationalCondition ccmpCondition, MacroAssembler::RelationalCondition defaultFlags, Value* left, Value* right)
        {
            m_conditionalCompares.append({ ccmpCondition, defaultFlags, left, right, opcode });
        }

        NODELETE const Vector<ConditionalCompare, 16>& conditionalCompares() const LIFETIME_BOUND
        {
            return m_conditionalCompares;
        }

        NODELETE size_t size() const { return m_conditionalCompares.size(); }

    private:
        Value* m_initialLeft { nullptr };
        Value* m_initialRight { nullptr };
        Air::Opcode m_initialOpcode { Air::Nop };
        bool m_hasInitialCompare { false };
        Vector<ConditionalCompare, 16> m_conditionalCompares;
    };

#if CPU(ARM64)

    NODELETE static bool isComparisonOpcode(B3::Opcode opcode)
    {
        switch (opcode) {
        case Equal:
        case NotEqual:
        case LessThan:
        case GreaterThan:
        case LessEqual:
        case GreaterEqual:
        case Above:
        case Below:
        case AboveEqual:
        case BelowEqual:
            return true;
        default:
            return false;
        }
    }

    NODELETE static MacroAssembler::RelationalCondition relationalConditionForOpcode(B3::Opcode opcode)
    {
        switch (opcode) {
        case Equal:
            return MacroAssembler::Equal;
        case NotEqual:
            return MacroAssembler::NotEqual;
        case LessThan:
            return MacroAssembler::LessThan;
        case GreaterThan:
            return MacroAssembler::GreaterThan;
        case LessEqual:
            return MacroAssembler::LessThanOrEqual;
        case GreaterEqual:
            return MacroAssembler::GreaterThanOrEqual;
        case Above:
            return MacroAssembler::Above;
        case Below:
            return MacroAssembler::Below;
        case AboveEqual:
            return MacroAssembler::AboveOrEqual;
        case BelowEqual:
            return MacroAssembler::BelowOrEqual;
        default:
            RELEASE_ASSERT_NOT_REACHED();
            return MacroAssembler::Equal;
        }
    }

    // Float-specific condition mapping. ARM64 fcmp sets NZCV differently from cmp and acts as a lookup table:
    //     ┌─────────────────┬─────┬─────┬─────┬─────┐
    //     │     Result      │  N  │  Z  │  C  │  V  │
    //     ├─────────────────┼─────┼─────┼─────┼─────┤
    //     │ Less than       │ 1   │ 0   │ 0   │ 0   │
    //     ├─────────────────┼─────┼─────┼─────┼─────┤
    //     │ Equal           │ 0   │ 1   │ 1   │ 0   │
    //     ├─────────────────┼─────┼─────┼─────┼─────┤
    //     │ Greater than    │ 0   │ 0   │ 1   │ 0   │
    //     ├─────────────────┼─────┼─────┼─────┼─────┤
    //     │ Unordered (NaN) │ 0   │ 0   │ 1   │ 1   │
    //     └─────────────────┴─────┴─────┴─────┴─────┘
    // B3 LessThan maps to Below (ConditionLO = C==0) not LessThan (ConditionLT = N!=V)
    // B3 LessEqual maps to BelowOrEqual (ConditionLS = C==0 || Z==1) not LessThanOrEqual (ConditionLE = N!=V || Z==1)
    NODELETE static MacroAssembler::RelationalCondition floatRelationalConditionForOpcode(B3::Opcode opcode)
    {
        switch (opcode) {
        case Equal:
            return MacroAssembler::Equal;
        case NotEqual:
            return MacroAssembler::NotEqual;
        case LessThan:
            return MacroAssembler::Below;
        case GreaterThan:
            return MacroAssembler::GreaterThan;
        case LessEqual:
            return MacroAssembler::BelowOrEqual;
        case GreaterEqual:
            return MacroAssembler::GreaterThanOrEqual;
        default:
            RELEASE_ASSERT_NOT_REACHED();
            return MacroAssembler::Equal;
        }
    }

    NODELETE static Air::Opcode compareOnFlagsOpcodeForType(B3::Type type)
    {
        switch (type.kind()) {
        case Float:
            return Air::CompareOnFlagsFloat;
        case Double:
            return Air::CompareOnFlagsDouble;
        case Int64:
            return Air::CompareOnFlags64;
        case Int32:
            return Air::CompareOnFlags32;
        default:
            RELEASE_ASSERT_NOT_REACHED();
            return Air::CompareOnFlags32;
        }
    }

    NODELETE static Air::Opcode compareConditionallyOnFlagsOpcodeForType(B3::Type type)
    {
        switch (type.kind()) {
        case Float:
            return Air::CompareConditionallyOnFlagsFloat;
        case Double:
            return Air::CompareConditionallyOnFlagsDouble;
        case Int64:
            return Air::CompareConditionallyOnFlags64;
        case Int32:
            return Air::CompareConditionallyOnFlags32;
        default:
            RELEASE_ASSERT_NOT_REACHED();
            return Air::CompareConditionallyOnFlags32;
        }
    }

    CompareChainNode* findCompareChain(Value* value, SegmentedVector<CompareChainNode>& nodes, Vector<CompareChainNode*, 16>& logicalNodes, Vector<Value*, 16>& usedValues)
    {
        dataLogLnIf(B3LowerToAirInternal::verbose, "    findCompareChain: nodes.size()=", nodes.size(), ", value=", pointerDump(value));
        if (!value)
            return nullptr;

        // Roll back logicalNodes/usedValues unless rollback.release() is reached.
        size_t savedLogicalSize = logicalNodes.size();
        size_t savedUsedSize = usedValues.size();
        auto rollback = makeScopeExit([&] {
            logicalNodes.shrink(savedLogicalSize);
            usedValues.shrink(savedUsedSize);
        });

        B3::Opcode opcode = value->opcode();
        dataLogLnIf(B3LowerToAirInternal::verbose, "    findCompareChain: opcode=", opcode);

        // Check if this is a comparison
        if (isComparisonOpcode(opcode)) {
            // Must be integer or float/double comparison
            if (!value->child(0)->type().isScalar()) {
                dataLogLnIf(B3LowerToAirInternal::verbose, "    findCompareChain: unsupported comparison type");
                return nullptr;
            }

            // Float types don't support Above/Below/AboveEqual/BelowEqual B3 opcodes
            if (value->child(0)->type().isFloat()) {
                switch (opcode) {
                case Above:
                case Below:
                case AboveEqual:
                case BelowEqual:
                    dataLogLnIf(B3LowerToAirInternal::verbose, "    findCompareChain: unsigned comparison not supported for floats");
                    return nullptr;
                default:
                    break;
                }
            }

            if (!canBeInternal(value)) {
                dataLogLnIf(B3LowerToAirInternal::verbose, "    findCompareChain: comparison cannot be internal");
                return nullptr;
            }

            // Negation handling: detect (chain) == 0 pattern
            // This optimizes patterns like !(a && b) which become (a && b) == 0
            if (opcode == Equal && value->child(1)->isInt(0)) {
                dataLogLnIf(B3LowerToAirInternal::verbose, "    findCompareChain: detected == 0 pattern, checking for negation");
                CompareChainNode* negatedChain = findCompareChain(value->child(0), nodes, logicalNodes, usedValues);
                if (negatedChain) {
                    dataLogLnIf(B3LowerToAirInternal::verbose, "    findCompareChain: applying negation to chain");
                    negatedChain->markRequiresNegation();
                    usedValues.append(value);
                    rollback.release();
                    return negatedChain;
                }
            }

            auto node = &nodes.alloc();
            node->type = CompareChainNode::COMPARE;
            node->value = value;
            node->relCond = value->child(0)->type().isFloat()
                ? floatRelationalConditionForOpcode(opcode)
                : relationalConditionForOpcode(opcode);
            dataLogLnIf(B3LowerToAirInternal::verbose, "    findCompareChain: created comparison node");
            usedValues.append(value);
            rollback.release();
            return node;
        }

        if (opcode == BitXor) {
            // Must be integer comparison (not float/double for now)
            if (!value->child(0)->type().isInt()) {
                dataLogLnIf(B3LowerToAirInternal::verbose, "    findCompareChain: not integer comparison");
                return nullptr;
            }

            if (!canBeInternal(value)) {
                dataLogLnIf(B3LowerToAirInternal::verbose, "    findCompareChain: comparison cannot be internal");
                return nullptr;
            }

            // Negation handling: detect (chain) == 0 pattern
            // This optimizes patterns like !(a && b) which become (a && b) == 0
            //
            // FIXME: is this guard reachable? value's children must have the same type, child(0) must be integral,
            // unclear whether the recursive call to findCompareChain can return int64
            if (value->type() != Int32 && value->child(1)->isInt(1)) {
                dataLogLnIf(B3LowerToAirInternal::verbose, "    findCompareChain: detected == 0 pattern, checking for negation");
                CompareChainNode* negatedChain = findCompareChain(value->child(0), nodes, logicalNodes, usedValues);
                if (negatedChain) {
                    dataLogLnIf(B3LowerToAirInternal::verbose, "    findCompareChain: applying negation to chain");
                    negatedChain->markRequiresNegation();
                    usedValues.append(value);
                    rollback.release();
                    return negatedChain;
                }
            }
            return nullptr;
        }

        // Check if this is a BitAnd or BitOr
        if (opcode == BitAnd || opcode == BitOr) {
            // Both operands must be Int32 (boolean results of comparisons)
            if (value->type() != Int32) {
                dataLogLnIf(B3LowerToAirInternal::verbose, "    findCompareChain: logic op not Int32");
                return nullptr;
            }

            if (!canBeInternal(value)) {
                dataLogLnIf(B3LowerToAirInternal::verbose, "    findCompareChain: logic op cannot be internal");
                return nullptr;
            }

            dataLogLnIf(B3LowerToAirInternal::verbose, "    findCompareChain: recursing into left child");
            CompareChainNode* leftNode = findCompareChain(value->child(0), nodes, logicalNodes, usedValues);
            if (!leftNode) {
                dataLogLnIf(B3LowerToAirInternal::verbose, "    findCompareChain: left child failed");
                return nullptr;
            }

            dataLogLnIf(B3LowerToAirInternal::verbose, "    findCompareChain: recursing into right child");
            CompareChainNode* rightNode = findCompareChain(value->child(1), nodes, logicalNodes, usedValues);
            if (!rightNode) {
                dataLogLnIf(B3LowerToAirInternal::verbose, "    findCompareChain: right child failed");
                return nullptr;
            }

            // At least one child must be a comparison (flag-setting operation)
            // We don't allow combining two logic operations
            if (!leftNode->isComparison() && !rightNode->isComparison()) {
                dataLogLnIf(B3LowerToAirInternal::verbose, "    findCompareChain: both children are logic ops, rejecting");
                return nullptr;
            }

            auto* node = &nodes.alloc();
            node->type = (opcode == BitAnd) ? CompareChainNode::AND : CompareChainNode::OR;
            node->value = value;
            node->left = leftNode;
            node->right = rightNode;

            // Ensure comparisons are always on the RIGHT.
            // If left is a comparison and right is NOT, swap them.
            if (node->left && node->right && node->left->isComparison() && !node->right->isComparison()) {
                dataLogLnIf(B3LowerToAirInternal::verbose, "    findCompareChain: canonicalizing - swapping children to put comparison on right");
                std::swap(node->left, node->right);
            }

            logicalNodes.append(node);
            usedValues.append(value);
            dataLogLnIf(B3LowerToAirInternal::verbose, "    findCompareChain: created logic op node (", (opcode == BitAnd ? "AND" : "OR"), ")");
            rollback.release();
            return node;
        }

        dataLogLnIf(B3LowerToAirInternal::verbose, "    findCompareChain: opcode not handled");
        return nullptr;
    }

    void buildCompareSequence(const Vector<CompareChainNode*, 16>& logicalNodes, CompareSequence& sequence)
    {
        ASSERT(!logicalNodes.isEmpty());
        dataLogLnIf(B3LowerToAirInternal::verbose, "  Building compare sequence from logic nodes...");
        for (size_t i = 0; i < logicalNodes.size(); ++i) {
            CompareChainNode* node = logicalNodes[i];
            ASSERT(node->isLogicOp());

            CompareChainNode* lhs = node->left;
            CompareChainNode* rhs = node->right;
            ASSERT(lhs);
            ASSERT(rhs);

            // Right child must be a comparison (guaranteed by tree canonicalization)
            ASSERT(rhs->isComparison());

            bool isOrOp = (node->type == CompareChainNode::OR);

            if (i == 0) {
                // First logic node: initialize the sequence with the initial compare
                ASSERT(!sequence.hasInitialCompare());

                // Left child of first logic node provides the initial compare
                // This is guaranteed by findCompareChain validation
                ASSERT(lhs->isComparison());
                ASSERT(rhs->isComparison());

                // Smart operand ordering: ccmp has smaller immediate range than cmp,
                // so swap operations if it results in better immediate encoding (lines 1718-1736)
                Value* lhsRight = lhs->value->child(1);
                Value* rhsRight = rhs->value->child(1);
                bool lhsRightCanBeImmediate = lhsRight->hasInt() && isValidConditionalCompareImmediate(lhsRight->asInt());
                bool rhsRightCanBeImmediate = rhsRight->hasInt() && isValidConditionalCompareImmediate(rhsRight->asInt());

                if (lhsRightCanBeImmediate && !rhsRightCanBeImmediate) {
                    // lhs can use ccmp immediate, rhs cannot -> swap so rhs (which becomes cmp) can use wider immediate range
                    dataLogLnIf(B3LowerToAirInternal::verbose, "      buildCompareSequence: swapping lhs/rhs for better immediate encoding");
                    std::swap(lhs, rhs);
                } else if (!rhsRightCanBeImmediate && imm(rhsRight)) {
                    // rhs immediate can't fit in ccmp, but would fit in cmp -> swap
                    dataLogLnIf(B3LowerToAirInternal::verbose, "      buildCompareSequence: swapping lhs/rhs (rhs fits cmp but not ccmp)");
                    std::swap(lhs, rhs);
                }

                Air::Opcode initialOpcode = compareOnFlagsOpcodeForType(lhs->value->child(0)->type());
                sequence.setInitialCompare(initialOpcode, lhs->value->child(0), lhs->value->child(1));
                dataLogLnIf(B3LowerToAirInternal::verbose, "      buildCompareSequence: set initial compare from lhs, opcode=", initialOpcode);
            }

            // Calculate conditions for this ccmp
            // For OR:  ccmp predicate = NOT(lhs_condition), default flags = rhs_condition
            // For AND: ccmp predicate = lhs_condition, default flags = NOT(rhs_condition)
            MacroAssembler::RelationalCondition lhsCondition = lhs->relCond;
            MacroAssembler::RelationalCondition rhsCondition = rhs->relCond;

            MacroAssembler::RelationalCondition ccmpCondition = isOrOp ? MacroAssembler::invert(lhsCondition) : lhsCondition;
            MacroAssembler::RelationalCondition defaultFlags = isOrOp ? rhsCondition : MacroAssembler::invert(rhsCondition);

            // Operand commutation: swap ccmp operands if left is a small immediate (lines 1763-1767)
            // This ensures the immediate is on the right where it can be encoded
            Value* ccmpLeft = rhs->value->child(0);
            Value* ccmpRight = rhs->value->child(1);
            if (ccmpLeft->hasInt() && isValidConditionalCompareImmediate(ccmpLeft->asInt())) {
                dataLogLnIf(B3LowerToAirInternal::verbose, "      buildCompareSequence: commuting ccmp operands (left is small immediate)");
                rhsCondition = MacroAssembler::commute(rhsCondition);
                defaultFlags = MacroAssembler::commute(defaultFlags);
                std::swap(ccmpLeft, ccmpRight);
            }

            Air::Opcode ccmpOpcode = compareConditionallyOnFlagsOpcodeForType(ccmpLeft->type());
            sequence.addConditionalCompare(ccmpOpcode, ccmpCondition, defaultFlags, ccmpLeft, ccmpRight);

            dataLogLnIf(B3LowerToAirInternal::verbose, "      buildCompareSequence: added ccmp #", i, ", isOr=", isOrOp, ", ccmpCond=", ccmpCondition, ", defaultFlags=", defaultFlags);

            // Ensure the user_condition is kept up-to-date for the next ccmp/cset.
            node->setCondition(rhsCondition);
        }
    }

    // Check if an immediate can be encoded in a ccmp instruction.
    // ccmp supports 5-bit immediates (0-31 for ccmp, -31 to -1 for ccmn).
    NODELETE static bool isValidConditionalCompareImmediate(int64_t value)
    {
        return -31 <= value && value <= 31;
    }

    // Calculate the NZCV default flags for a condition.
    // This is what the flags will be set to if the ccmp predicate is false.
    // Strategy: set the MINIMUM flags needed to make the condition evaluate to true.
    NODELETE static unsigned nzcvForCondition(MacroAssembler::RelationalCondition cond)
    {
        // NZCV bits: N=8, Z=4, C=2, V=1
        enum Flag : unsigned {
            N = 0b1000,
            Z = 0b0100,
            C = 0b0010,
            V = 0b0001,
        };

        switch (cond) {
        case MacroAssembler::Equal:
            return Z; // ZFlag: Z=1
        case MacroAssembler::NotEqual:
            return 0x0; // NoFlag: Z=0
        case MacroAssembler::LessThan:
            return N; // NFlag: N=1 (with V=0, gives N!=V)
        case MacroAssembler::GreaterThanOrEqual:
            return 0x0; // NoFlag: N=0, V=0 (gives N==V)
        case MacroAssembler::LessThanOrEqual:
            return Z; // ZFlag: Z=1 (satisfies Z==1 || N!=V)
        case MacroAssembler::GreaterThan:
            return 0x0; // NoFlag: Z=0, N=0, V=0 (gives Z==0 && N==V)
        case MacroAssembler::Above:
            return C; // CFlag: C=1 (satisfies C==1 && Z==0, since Z=0 by default)
        case MacroAssembler::BelowOrEqual:
            return 0x0; // NoFlag: C=0 or Z=1 (C=0 satisfies)
        case MacroAssembler::Below:
            return 0x0; // NoFlag: C=0
        case MacroAssembler::AboveOrEqual:
            return C; // CFlag: C=1
        default:
            return 0x0;
        }
    }

    bool tryEmitConditionalCompareChain(Value* branchValue)
    {
        using namespace Air;

        if (!branchValue || branchValue->numChildren() == 0)
            return false;

        Value* condition = branchValue->child(0);
        if (!condition)
            return false;

        if (condition->opcode() != BitAnd && condition->opcode() != BitOr)
            return false;

        if (!canBeInternal(condition))
            return false;

        if (m_procedure.policy().selection.extendsInstructionSelection && !isSelectedAsCompareChain(m_procedure, condition, [&] (Value* value) { return canBeInternal(value); }))
            return false;

        dataLogLnIf(B3LowerToAirInternal::verbose, "Attempting ccmp optimization for branch");

        SegmentedVector<CompareChainNode> nodes;
        Vector<CompareChainNode*, 16> logicalNodes;
        Vector<Value*, 16> usedValues;
        CompareChainNode* root = findCompareChain(condition, nodes, logicalNodes, usedValues);
        if (!root) {
            dataLogLnIf(B3LowerToAirInternal::verbose, "  Failed: could not build compare chain");
            return false;
        }

        if (logicalNodes.size() > Limits::maxCompareChainSize) {
            dataLogLnIf(B3LowerToAirInternal::verbose, "  Failed: logicalNodes.size() exceeds max after increment ", logicalNodes.size());
            return false;
        }

        if (!logicalNodes.first()->isLegalFirstCombine()) {
            dataLogLnIf(B3LowerToAirInternal::verbose, "  Failed: logicalNodes.first() should be cmp <logic> cmp");
            return false;
        }

        for (auto* value : usedValues)
            commitInternal(value);

        CompareSequence sequence;
        buildCompareSequence(logicalNodes, sequence);

        ASSERT(sequence.hasInitialCompare());
        dataLogLnIf(B3LowerToAirInternal::verbose, "  CompareSequence built: initial cmp + ", sequence.size(), " ccmp(s)");

        // Emit the initial compare
        dataLogLnIf(B3LowerToAirInternal::verbose, "  Emitting initial compare");
        Air::Opcode compareOpcode = sequence.initialOpcode();

        Tmp initialLeftTmp = tmp(sequence.initialLeft());
        Value* initialRight = sequence.initialRight();
        auto rightImm = imm(initialRight);
        if (rightImm && isValidForm(compareOpcode, Arg::Tmp, Arg::Imm))
            append(compareOpcode, initialLeftTmp, rightImm);
        else
            append(compareOpcode, initialLeftTmp, tmp(initialRight));

        // Emit conditional compares from the linear sequence
        // Each ccmp has its opcode pre-determined during buildCompareSequence
        const auto& ccmps = sequence.conditionalCompares();
        for (size_t i = 0; i < ccmps.size(); ++i) {
            const ConditionalCompare& ccmp = ccmps[i];
            dataLogLnIf(B3LowerToAirInternal::verbose, "  Emitting ccmp #", i, ": ccmpCond=", ccmp.ccmpCondition, ", defaultFlags=", ccmp.defaultFlags, ", opcode=", ccmp.opcode);

            Air::Opcode ccmpOpcode = ccmp.opcode;
            Tmp leftTmp = tmp(ccmp.left);
            Value* right = ccmp.right;

            unsigned defaultFlags = nzcvForCondition(ccmp.defaultFlags);
            if (right->hasInt() && isValidConditionalCompareImmediate(right->asInt()) && isValidForm(ccmpOpcode, Arg::Tmp, Arg::Imm, Arg::Imm, Arg::RelCond))
                append(ccmpOpcode, leftTmp, imm(right), imm(defaultFlags), Arg::relCond(ccmp.ccmpCondition));
            else
                append(ccmpOpcode, leftTmp, tmp(right), imm(defaultFlags), Arg::relCond(ccmp.ccmpCondition));
        }

        // The final condition to branch on is from the last logic node
        MacroAssembler::RelationalCondition finalCondition = logicalNodes.last()->relCond;
        dataLogLnIf(B3LowerToAirInternal::verbose, "  Appending final BranchOnFlags instruction");
        append(Air::BranchOnFlags, Arg::relCond(finalCondition));

        dataLogLnIf(B3LowerToAirInternal::verbose, "  ccmp optimization successful!");
        return true;
    }

    // A BitOr tree of BitXor leaves is zero exactly when every leaf's operands are equal, so it can be
    // tested as cmp + ccmp chain instead of materializing the eor/orr tree.
    bool collectXorOrChain(Value* value, Vector<Value*, 8>& leaves, Vector<Value*, 16>& internals)
    {
        // Each of the at most maxCompareChainSize + 1 leaves can carry a ZExt32, so this bounds both the
        // node count and the recursion depth on long left-deep BitOr chains.
        static constexpr unsigned maxNodes = 3 * (Limits::maxCompareChainSize + 1);
        if (internals.size() >= maxNodes)
            return false;
        if (!value->type().isInt() || !canBeInternal(value))
            return false;
        internals.append(value);
        switch (value->opcode()) {
        case BitXor:
            if (leaves.size() > Limits::maxCompareChainSize)
                return false;
            leaves.append(value);
            return true;
        case ZExt32:
            return collectXorOrChain(value->child(0), leaves, internals);
        case BitOr:
            return collectXorOrChain(value->child(0), leaves, internals) && collectXorOrChain(value->child(1), leaves, internals);
        default:
            return false;
        }
    }

    // On success, the flags satisfy Equal if value is zero and NotEqual otherwise.
    bool tryAppendXorOrChainCompare(Value* value)
    {
        if (value->opcode() != BitOr)
            return false;

        Vector<Value*, 8> leaves;
        Vector<Value*, 16> internals;
        if (!collectXorOrChain(value, leaves, internals))
            return false;

        auto operands = [](Value* leaf) -> std::pair<Value*, Value*> {
            if (leaf->child(0)->hasInt() && !leaf->child(1)->hasInt())
                return { leaf->child(1), leaf->child(0) };
            return { leaf->child(0), leaf->child(1) };
        };

        // cmp takes a much wider immediate than ccmp, so start with a constant only cmp can encode.
        auto needsCompareImmediate = [&](Value* leaf) {
            Value* right = operands(leaf).second;
            return imm(right) && !isValidConditionalCompareImmediate(right->asInt());
        };
        if (!needsCompareImmediate(leaves[0])) {
            for (unsigned i = 1; i < leaves.size(); ++i) {
                if (needsCompareImmediate(leaves[i])) {
                    std::swap(leaves[0], leaves[i]);
                    break;
                }
            }
        }

        auto compareImmediate = [&](unsigned index) -> Arg {
            Value* right = operands(leaves[index]).second;
            Type type = leaves[index]->type();
            if (!index) {
                if (Arg rightImm = imm(right); rightImm && isValidForm(compareOnFlagsOpcodeForType(type), Arg::Tmp, Arg::Imm))
                    return rightImm;
                return { };
            }
            if (right->hasInt() && isValidConditionalCompareImmediate(right->asInt()) && isValidForm(compareConditionallyOnFlagsOpcodeForType(type), Arg::Tmp, Arg::Imm, Arg::Imm, Arg::RelCond))
                return imm(right);
            return { };
        };

        // The cmp/ccmp chain saves one instruction per leaf over eor/orr + tst, but eor also encodes
        // bitmask immediates, which cmp and ccmp would have to materialize into a register first.
        unsigned extraMaterializations = 0;
        for (unsigned i = 0; i < leaves.size(); ++i) {
            Value* right = operands(leaves[i]).second;
            if (!right->hasInt() || compareImmediate(i))
                continue;
            bool is32Bit = leaves[i]->type() == Int32;
            uint64_t bits = is32Bit ? static_cast<uint32_t>(right->asInt()) : static_cast<uint64_t>(right->asInt());
            if (!(is32Bit ? Arg::isValidBitImmForm(right->asInt()) : Arg::isValidBitImm64Form(right->asInt())))
                continue;
            unsigned halfwords = is32Bit ? 2 : 4;
            unsigned zeroHalfwords = 0;
            unsigned onesHalfwords = 0;
            for (unsigned j = 0; j < halfwords; ++j) {
                uint16_t halfword = static_cast<uint16_t>(bits >> (16 * j));
                zeroHalfwords += !halfword;
                onesHalfwords += halfword == 0xffff;
            }
            extraMaterializations += std::max(1u, halfwords - std::max(zeroHalfwords, onesHalfwords));
        }
        if (extraMaterializations >= leaves.size())
            return false;

        for (Value* internal : internals)
            commitInternal(internal);

        auto [firstLeft, firstRight] = operands(leaves[0]);
        if (Arg rightImm = compareImmediate(0))
            append(compareOnFlagsOpcodeForType(leaves[0]->type()), tmp(firstLeft), rightImm);
        else
            append(compareOnFlagsOpcodeForType(leaves[0]->type()), tmp(firstLeft), tmp(firstRight));

        Arg mismatchFlags = imm(nzcvForCondition(MacroAssembler::NotEqual));
        for (unsigned i = 1; i < leaves.size(); ++i) {
            auto [left, right] = operands(leaves[i]);
            Air::Opcode ccmpOpcode = compareConditionallyOnFlagsOpcodeForType(leaves[i]->type());
            if (Arg rightImm = compareImmediate(i))
                append(ccmpOpcode, tmp(left), rightImm, mismatchFlags, Arg::relCond(MacroAssembler::Equal));
            else
                append(ccmpOpcode, tmp(left), tmp(right), mismatchFlags, Arg::relCond(MacroAssembler::Equal));
        }
        return true;
    }

    bool tryEmitXorOrChainBranch(Value* branchValue)
    {
        Value* condition = branchValue->child(0);
        MacroAssembler::RelationalCondition branchCondition = MacroAssembler::NotEqual;
        Value* comparison = nullptr;
        if ((condition->opcode() == Equal || condition->opcode() == NotEqual) && condition->child(1)->isInt(0)) {
            if (condition->opcode() == Equal)
                branchCondition = MacroAssembler::Equal;
            comparison = condition;
            condition = condition->child(0);
        }

        if (!tryAppendXorOrChainCompare(condition))
            return false;
        commitInternal(comparison);
        append(Air::BranchOnFlags, Arg::relCond(branchCondition));
        return true;
    }
#endif // CPU(ARM64)

    Inst createBranch(Value* value, bool inverted = false)
    {
        using namespace Air;
        return createGenericCompare(
            value,
            [this] (
                Width width, const Arg& relCond,
                ArgPromise& left, ArgPromise& right) -> Inst {
                switch (width) {
                case Width8:
                    if (isValidForm(Branch8, Arg::RelCond, left.kind(), right.kind())) {
                        return left.inst(right.inst(
                            Branch8, m_value, relCond,
                            left.consume(*this), right.consume(*this)));
                    }
                    return Inst();
                case Width16:
#if CPU(X86_64)
                    if (m_procedure.policy().selection.extendsInstructionSelection && isValidForm(Branch16, Arg::RelCond, left.kind(), right.kind())) {
                        return left.inst(right.inst(
                            Branch16, m_value, relCond,
                            left.consume(*this), right.consume(*this)));
                    }
#endif
                    return Inst();
                case Width32:
                    if (isValidForm(Branch32, Arg::RelCond, left.kind(), right.kind())) {
                        return left.inst(right.inst(
                            Branch32, m_value, relCond,
                            left.consume(*this), right.consume(*this)));
                    }
                    return Inst();
                case Width64:
                    if (isValidForm(Branch64, Arg::RelCond, left.kind(), right.kind())) {
                        return left.inst(right.inst(
                            Branch64, m_value, relCond,
                            left.consume(*this), right.consume(*this)));
                    }
                    return Inst();
                case Width128:
                    RELEASE_ASSERT_NOT_REACHED();
                    break;
                }
                ASSERT_NOT_REACHED();
            },
            [this] (
                Width width, const Arg& resCond,
                ArgPromise& left, ArgPromise& right) -> Inst {
                switch (width) {
                case Width8:
                    if (isValidForm(BranchTest8, Arg::ResCond, left.kind(), right.kind())) {
                        return left.inst(right.inst(
                            BranchTest8, m_value, resCond,
                            left.consume(*this), right.consume(*this)));
                    }
                    return Inst();
                case Width16:
                    return Inst();
                case Width32:
                    if (isValidForm(BranchTest32, Arg::ResCond, left.kind(), right.kind())) {
                        return left.inst(right.inst(
                            BranchTest32, m_value, resCond,
                            left.consume(*this), right.consume(*this)));
                    }
                    return Inst();
                case Width64:
                    if (isValidForm(BranchTest64, Arg::ResCond, left.kind(), right.kind())) {
                        return left.inst(right.inst(
                            BranchTest64, m_value, resCond,
                            left.consume(*this), right.consume(*this)));
                    }
                    return Inst();
                case Width128:
                    RELEASE_ASSERT_NOT_REACHED();
                    break;
                }
                ASSERT_NOT_REACHED();
            },
            [this] (Arg doubleCond, ArgPromise& left, ArgPromise& right) -> Inst {
                if (isValidForm(BranchDouble, Arg::DoubleCond, left.kind(), right.kind()))
                    return left.inst(right.inst(BranchDouble, m_value, doubleCond, left.consume(*this), right.consume(*this)));
                return Inst();
            },
            [this] (Arg doubleCond, ArgPromise& left, ArgPromise& right) -> Inst {
                if (isValidForm(BranchFloat, Arg::DoubleCond, left.kind(), right.kind()))
                    return left.inst(right.inst(BranchFloat, m_value, doubleCond, left.consume(*this), right.consume(*this)));
                return Inst();
            },
            [this] (Arg doubleCond, ArgPromise& left) -> Inst {
                if (isValidForm(BranchDoubleWithZero, Arg::DoubleCond, left.kind()))
                    return left.inst(BranchDoubleWithZero, m_value, doubleCond, left.consume(*this));
                return Inst();
            },
            [this] (Arg doubleCond, ArgPromise& left) -> Inst {
                if (isValidForm(BranchFloatWithZero, Arg::DoubleCond, left.kind()))
                    return left.inst(BranchFloatWithZero, m_value, doubleCond, left.consume(*this));
                return Inst();
            },
            inverted);
    }

    Inst createCompare(Value* value, bool inverted = false)
    {
        using namespace Air;
        return createGenericCompare(
            value,
            [this] (
                Width width, const Arg& relCond,
                ArgPromise& left, ArgPromise& right) -> Inst {
                switch (width) {
                case Width8:
                case Width16:
                    return Inst();
                case Width32:
                    if (isValidForm(Compare32, Arg::RelCond, left.kind(), right.kind(), Arg::Tmp)) {
                        return left.inst(right.inst(
                            Compare32, m_value, relCond,
                            left.consume(*this), right.consume(*this), tmp(m_value)));
                    }
                    return Inst();
                case Width64:
                    if (isValidForm(Compare64, Arg::RelCond, left.kind(), right.kind(), Arg::Tmp)) {
                        return left.inst(right.inst(
                            Compare64, m_value, relCond,
                            left.consume(*this), right.consume(*this), tmp(m_value)));
                    }
                    return Inst();
                case Width128:
                    RELEASE_ASSERT_NOT_REACHED();
                    break;
                }
                ASSERT_NOT_REACHED();
                return Inst();
            },
            [this] (
                Width width, const Arg& resCond,
                ArgPromise& left, ArgPromise& right) -> Inst {
                switch (width) {
                case Width8:
                case Width16:
                    return Inst();
                case Width32:
                    if (isValidForm(Test32, Arg::ResCond, left.kind(), right.kind(), Arg::Tmp)) {
                        return left.inst(right.inst(
                            Test32, m_value, resCond,
                            left.consume(*this), right.consume(*this), tmp(m_value)));
                    }
                    return Inst();
                case Width64:
                    if (isValidForm(Test64, Arg::ResCond, left.kind(), right.kind(), Arg::Tmp)) {
                        return left.inst(right.inst(
                            Test64, m_value, resCond,
                            left.consume(*this), right.consume(*this), tmp(m_value)));
                    }
                    return Inst();
                case Width128:
                    RELEASE_ASSERT_NOT_REACHED();
                    break;
                }
                ASSERT_NOT_REACHED();
                return Inst();
            },
            [this] (const Arg& doubleCond, ArgPromise& left, ArgPromise& right) -> Inst {
                if (isValidForm(CompareDouble, Arg::DoubleCond, left.kind(), right.kind(), Arg::Tmp)) {
                    return left.inst(right.inst(
                        CompareDouble, m_value, doubleCond,
                        left.consume(*this), right.consume(*this), tmp(m_value)));
                }
                return Inst();
            },
            [this] (const Arg& doubleCond, ArgPromise& left, ArgPromise& right) -> Inst {
                if (isValidForm(CompareFloat, Arg::DoubleCond, left.kind(), right.kind(), Arg::Tmp)) {
                    return left.inst(right.inst(
                        CompareFloat, m_value, doubleCond,
                        left.consume(*this), right.consume(*this), tmp(m_value)));
                }
                return Inst();
            },
            [this] (const Arg& doubleCond, ArgPromise& left) -> Inst {
                if (isValidForm(CompareDoubleWithZero, Arg::DoubleCond, left.kind(), Arg::Tmp))
                    return left.inst(CompareDoubleWithZero, m_value, doubleCond, left.consume(*this), tmp(m_value));
                return Inst();
            },
            [this] (const Arg& doubleCond, ArgPromise& left) -> Inst {
                if (isValidForm(CompareFloatWithZero, Arg::DoubleCond, left.kind(), Arg::Tmp))
                    return left.inst(CompareFloatWithZero, m_value, doubleCond, left.consume(*this), tmp(m_value));
                return Inst();
            },
            inverted);
    }

    struct MoveConditionallyConfig {
        Air::Opcode moveConditionally32;
        Air::Opcode moveConditionally64;
        Air::Opcode moveConditionallyTest32;
        Air::Opcode moveConditionallyTest64;
        Air::Opcode moveConditionallyDouble;
        Air::Opcode moveConditionallyFloat;
        Air::Opcode moveConditionallyDoubleWithZero;
        Air::Opcode moveConditionallyFloatWithZero;
    };
    Inst createSelect(const MoveConditionallyConfig& config, Value* thenValue = nullptr, Value* elseValue = nullptr, bool inverted = false)
    {
        using namespace Air;
        if (!thenValue) {
            thenValue = m_value->child(1);
            elseValue = m_value->child(2);
        }
        auto createSelectInstruction = [&] (Air::Opcode opcode, const Arg& condition, ArgPromise& left, ArgPromise& right) -> Inst {
            if (elseValue->isInt(0)) {
                if (isValidForm(opcode, condition.kind(), left.kind(), right.kind(), Arg::Tmp, Arg::ZeroReg, Arg::Tmp)) {
                    Tmp result = tmp(m_value);
                    Tmp thenCase = tmp(thenValue);
                    return left.inst(right.inst(opcode, m_value, condition, left.consume(*this), right.consume(*this), thenCase, zeroReg(), result));
                }
            }

            if (isValidForm(opcode, condition.kind(), left.kind(), right.kind(), Arg::Tmp, Arg::Tmp, Arg::Tmp)) {
                Tmp result = tmp(m_value);
                Tmp thenCase = tmp(thenValue);
                Tmp elseCase = tmp(elseValue);
                return left.inst(right.inst(
                    opcode, m_value, condition,
                    left.consume(*this), right.consume(*this), thenCase, elseCase, result));
            }

            if (isValidForm(opcode, condition.kind(), left.kind(), right.kind(), Arg::Tmp, Arg::Tmp)) {
                Tmp result = tmp(m_value);
                Tmp source = tmp(thenValue);
                append(relaxedMoveForType(m_value->type()), tmp(elseValue), result);
                return left.inst(right.inst(
                    opcode, m_value, condition,
                    left.consume(*this), right.consume(*this), source, result));
            }
            return Inst();
        };

        return createGenericCompare(
            m_value->child(0),
            [&] (Width width, const Arg& relCond, ArgPromise& left, ArgPromise& right) -> Inst {
                switch (width) {
                case Width8:
                    // FIXME: Support these things.
                    // https://bugs.webkit.org/show_bug.cgi?id=151504
                    return Inst();
                case Width16:
                    return Inst();
                case Width32:
                    return createSelectInstruction(config.moveConditionally32, relCond, left, right);
                case Width64:
                    return createSelectInstruction(config.moveConditionally64, relCond, left, right);
                case Width128:
                    RELEASE_ASSERT_NOT_REACHED();
                    break;
                }
                ASSERT_NOT_REACHED();
            },
            [&] (Width width, const Arg& resCond, ArgPromise& left, ArgPromise& right) -> Inst {
                switch (width) {
                case Width8:
                    // FIXME: Support more things.
                    // https://bugs.webkit.org/show_bug.cgi?id=151504
                    return Inst();
                case Width16:
                    return Inst();
                case Width32:
                    return createSelectInstruction(config.moveConditionallyTest32, resCond, left, right);
                case Width64:
                    return createSelectInstruction(config.moveConditionallyTest64, resCond, left, right);
                case Width128:
                    RELEASE_ASSERT_NOT_REACHED();
                    break;
                }
                ASSERT_NOT_REACHED();
            },
            [&] (Arg doubleCond, ArgPromise& left, ArgPromise& right) -> Inst {
                return createSelectInstruction(config.moveConditionallyDouble, doubleCond, left, right);
            },
            [&] (Arg doubleCond, ArgPromise& left, ArgPromise& right) -> Inst {
                return createSelectInstruction(config.moveConditionallyFloat, doubleCond, left, right);
            },
            [&] (Arg doubleCond, ArgPromise& left) -> Inst {
                Air::Opcode opcode = config.moveConditionallyDoubleWithZero;
                if (isValidForm(opcode, doubleCond.kind(), left.kind(), Arg::Tmp, Arg::Tmp, Arg::Tmp)) {
                    Tmp result = tmp(m_value);
                    Tmp thenCase = tmp(thenValue);
                    Tmp elseCase = tmp(elseValue);
                    return left.inst(opcode, m_value, doubleCond, left.consume(*this), thenCase, elseCase, result);
                }
                if (isValidForm(opcode, doubleCond.kind(), left.kind(), Arg::Tmp, Arg::Tmp)) {
                    Tmp result = tmp(m_value);
                    Tmp source = tmp(thenValue);
                    append(relaxedMoveForType(m_value->type()), tmp(elseValue), result);
                    return left.inst(opcode, m_value, doubleCond, left.consume(*this), source, result);
                }
                return Inst();
            },
            [&] (Arg doubleCond, ArgPromise& left) -> Inst {
                Air::Opcode opcode = config.moveConditionallyFloatWithZero;
                if (isValidForm(opcode, doubleCond.kind(), left.kind(), Arg::Tmp, Arg::Tmp, Arg::Tmp)) {
                    Tmp result = tmp(m_value);
                    Tmp thenCase = tmp(thenValue);
                    Tmp elseCase = tmp(elseValue);
                    return left.inst(opcode, m_value, doubleCond, left.consume(*this), thenCase, elseCase, result);
                }
                if (isValidForm(opcode, doubleCond.kind(), left.kind(), Arg::Tmp, Arg::Tmp)) {
                    Tmp result = tmp(m_value);
                    Tmp source = tmp(thenValue);
                    append(relaxedMoveForType(m_value->type()), tmp(elseValue), result);
                    return left.inst(opcode, m_value, doubleCond, left.consume(*this), source, result);
                }
                return Inst();
            },
            inverted);
    }

    bool tryAppendSelectAsMinOrMax()
    {
        if (!isX86() || !m_procedure.policy().selection.extendsInstructionSelection || !m_value->type().isFloat())
            return false;
        Value* condition = m_value->child(0);
        if (condition->opcode() != LessThan && condition->opcode() != GreaterThan)
            return false;
        Value* first = m_value->child(1);
        Value* second = m_value->child(2);
        auto isSameValue = [](Value* a, Value* b) {
            return a == b || (a->isConstant() && a->key() == b->key());
        };
        bool isMin = condition->opcode() == LessThan;
        if (isSameValue(condition->child(0), second) && isSameValue(condition->child(1), first))
            isMin = !isMin;
        else if (!isSameValue(condition->child(0), first) || !isSameValue(condition->child(1), second))
            return false;
        if (canBeInternal(condition))
            commitInternal(condition);
        if (isMin)
            appendBinOp<Air::Oops, Air::Oops, Air::MinOrSecondDouble, Air::MinOrSecondFloat>(first, second);
        else
            appendBinOp<Air::Oops, Air::Oops, Air::MaxOrSecondDouble, Air::MaxOrSecondFloat>(first, second);
        return true;
    }

    bool tryAppendSelectOfIncrementedValue()
    {
        if (!isARM64() || !m_procedure.policy().selection.extendsInstructionSelection || !m_value->type().isInt())
            return false;
        Value* condition = m_value->child(0);
        if (condition->numChildren() && condition->child(0)->type().isFloat())
            return false;
        for (unsigned incrementedIndex : { 1u, 2u }) {
            Value* incremented = m_value->child(incrementedIndex);
            if (incremented->opcode() != Add || !incremented->child(1)->isInt(1) || !canBeInternal(incremented))
                continue;
            MoveConditionallyConfig config;
            config.moveConditionally32 = Air::MoveConditionallyIncremented32;
            config.moveConditionally64 = Air::MoveConditionallyIncremented64;
            config.moveConditionallyTest32 = Air::MoveConditionallyIncrementedTest32;
            config.moveConditionallyTest64 = Air::MoveConditionallyIncrementedTest64;
            config.moveConditionallyDouble = Air::Oops;
            config.moveConditionallyFloat = Air::Oops;
            config.moveConditionallyDoubleWithZero = Air::Oops;
            config.moveConditionallyFloatWithZero = Air::Oops;
            Inst inst = createSelect(config, incremented->child(0), m_value->child(3 - incrementedIndex), incrementedIndex == 2);
            if (!inst)
                return false;
            commitInternal(incremented);
            m_insts.last().append(WTF::move(inst));
            return true;
        }
        return false;
    }
    
    bool tryAppendLea()
    {
        using namespace Air;
        Air::Opcode leaOpcode = tryOpcodeForType(Lea32, Lea64, m_value->type());
        if (!isValidForm(leaOpcode, Arg::Index, Arg::Tmp))
            return false;
        
        // This lets us turn things like this:
        //
        //     Add(Add(@x, Shl(@y, $2)), $100)
        //
        // Into this:
        //
        //     lea 100(%rdi,%rsi,4), %rax
        //
        // We have a choice here between committing the internal bits of an index or sharing
        // them. There are solid arguments for both.
        //
        // Sharing: The word on the street is that the cost of a lea is one cycle no matter
        // what it does. Every experiment I've ever seen seems to confirm this. So, sharing
        // helps us in situations where Wasm input did this:
        //
        //     x = a[i].x;
        //     y = a[i].y;
        //
        // With sharing we would do:
        //
        //     leal (%a,%i,4), %tmp
        //     cmp (%size, %tmp)
        //     ja _fail
        //     movl (%base, %tmp), %x
        //     leal 4(%a,%i,4), %tmp
        //     cmp (%size, %tmp)
        //     ja _fail
        //     movl (%base, %tmp), %y
        //
        // In the absence of sharing, we may find ourselves needing separate registers for
        // the innards of the index. That's relatively unlikely to be a thing due to other
        // optimizations that we already have, but it could happen
        //
        // Committing: The worst case is that there is a complicated graph of additions and
        // shifts, where each value has multiple uses. In that case, it's better to compute
        // each one separately from the others since that way, each calculation will use a
        // relatively nearby tmp as its input. That seems uncommon, but in those cases,
        // committing is a clear winner: it would result in a simple interference graph
        // while sharing would result in a complex one. Interference sucks because it means
        // more time in IRC and it means worse code.
        //
        // It's not super clear if any of these corner cases would ever arise. Committing
        // has the benefit that it's easier to reason about, and protects a much darker
        // corner case (more interference).
                
        // Here are the things we want to match:
        // Add(Add(@x, @y), $c)
        // Add(Shl(@x, $c), @y)
        // Add(@x, Shl(@y, $c))
        // Add(Add(@x, Shl(@y, $c)), $d)
        // Add(Add(Shl(@x, $c), @y), $d)
        //
        // Note that if you do Add(Shl(@x, $c), $d) then we will treat $d as a non-constant and
        // force it to materialize. You'll get something like this:
        //
        // movl $d, %tmp
        // leal (%tmp,%x,1<<c), %result
        //
        // Which is pretty close to optimal and has the nice effect of being able to handle large
        // constants gracefully.
        
        Value* innerAdd = nullptr;
        
        Value* value = m_value;
        
        // We're going to consume Add(Add(_), $c). If we succeed at consuming it then we have these
        // patterns left (i.e. in the Add(_)):
        //
        // Add(Add(@x, @y), $c)
        // Add(Add(@x, Shl(@y, $c)), $d)
        // Add(Add(Shl(@x, $c), @y), $d)
        //
        // Otherwise we are looking at these patterns:
        //
        // Add(Shl(@x, $c), @y)
        // Add(@x, Shl(@y, $c))
        //
        // This means that the subsequent code only has to worry about three patterns:
        //
        // Add(Shl(@x, $c), @y)
        // Add(@x, Shl(@y, $c))
        // Add(@x, @y) (only if offset != 0)
        Value::OffsetType offset = 0;
        if (value->child(1)->isRepresentableAs<Value::OffsetType>()
            && canBeInternal(value->child(0))
            && value->child(0)->opcode() == Add) {
            innerAdd = value->child(0);
            offset = static_cast<Value::OffsetType>(value->child(1)->asInt());
            value = value->child(0);
        }
        
        auto tryShl = [&] (Value* shl, Value* other) -> bool {
            std::optional<unsigned> scale = scaleForShl(shl, offset);
            if (!scale)
                return false;
            if (!canBeInternal(shl))
                return false;
            
            ASSERT(!m_locked.contains(shl->child(0)));
            ASSERT(!m_locked.contains(other));
            
            append(leaOpcode, indexArg(tmp(other), shl->child(0), *scale, offset), tmp(m_value));
            commitInternal(innerAdd);
            commitInternal(shl);
            return true;
        };
        
        if (tryShl(value->child(0), value->child(1)))
            return true;
        if (tryShl(value->child(1), value->child(0)))
            return true;
        
        // The remaining pattern is just:
        // Add(@x, @y) (only if offset != 0)
        if (!offset)
            return false;
        ASSERT(!m_locked.contains(value->child(0)));
        ASSERT(!m_locked.contains(value->child(1)));
        append(leaOpcode, indexArg(tmp(value->child(0)), value->child(1), 1, offset), tmp(m_value));
        commitInternal(innerAdd);
        return true;
    }

    void appendX86Div(B3::Opcode op)
    {
        using namespace Air;
        Air::Opcode convertToDoubleWord;
        Air::Opcode div;
        switch (m_value->type().kind()) {
        case Int32:
            convertToDoubleWord = X86ConvertToDoubleWord32;
            div = X86Div32;
            break;
        case Int64:
            convertToDoubleWord = X86ConvertToQuadWord64;
            div = X86Div64;
            break;
        default:
            RELEASE_ASSERT_NOT_REACHED();
            return;
        }

        ASSERT(op == Div || op == Mod);
        Tmp result = op == Div ? m_eax : m_edx;

        append(Move, tmp(m_value->child(0)), m_eax);
        append(convertToDoubleWord, m_eax, m_edx);
        append(div, m_eax, m_edx, tmp(m_value->child(1)));
        append(Move, result, tmp(m_value));
    }

    void appendX86UDiv(B3::Opcode op)
    {
        using namespace Air;
        Air::Opcode div = m_value->type() == Int32 ? X86UDiv32 : X86UDiv64;

        ASSERT(op == UDiv || op == UMod);
        Tmp result = op == UDiv ? m_eax : m_edx;

        append(Move, tmp(m_value->child(0)), m_eax);
        append(Move, Arg::imm(0), m_edx);
        append(div, m_eax, m_edx, tmp(m_value->child(1)));
        append(Move, result, tmp(m_value));
    }

    void appendX86MulHigh()
    {
        using namespace Air;
        Air::Opcode opcode = m_value->type() == Int32 ? X86MulHigh32 : X86MulHigh64;
        append(Move, tmp(m_value->child(1)), m_eax);
        append(opcode, tmp(m_value->child(0)), m_eax, m_edx);
        append(Move, m_edx, tmp(m_value));
    }

    void appendX86UMulHigh()
    {
        using namespace Air;
        Air::Opcode opcode = m_value->type() == Int32 ? X86UMulHigh32 : X86UMulHigh64;
        append(Move, tmp(m_value->child(1)), m_eax);
        append(opcode, tmp(m_value->child(0)), m_eax, m_edx);
        append(Move, m_edx, tmp(m_value));
    }
    
    NODELETE Air::Opcode loadLinkOpcode(Width width, bool fence)
    {
        return fence ? OPCODE_FOR_WIDTH(LoadLinkAcq, width) : OPCODE_FOR_WIDTH(LoadLink, width);
    }
    
    NODELETE Air::Opcode storeCondOpcode(Width width, bool fence)
    {
        return fence ? OPCODE_FOR_WIDTH(StoreCondRel, width) : OPCODE_FOR_WIDTH(StoreCond, width);
    }
    
    // This can emit code for the following patterns:
    // AtomicWeakCAS
    // BitXor(AtomicWeakCAS, 1)
    // AtomicStrongCAS
    // Equal(AtomicStrongCAS, expected)
    // NotEqual(AtomicStrongCAS, expected)
    // Branch(AtomicWeakCAS)
    // Branch(Equal(AtomicStrongCAS, expected))
    // Branch(NotEqual(AtomicStrongCAS, expected))
    //
    // It assumes that atomicValue points to the CAS, and m_value points to the instruction being
    // generated. It assumes that you've consumed everything that needs to be consumed.
    void appendCAS(Value* atomicValue, bool invert)
    {
        using namespace Air;
        AtomicValue* atomic = atomicValue->as<AtomicValue>();
        RELEASE_ASSERT(atomic);
        
        bool isBranch = m_value->opcode() == Branch;
        bool isStrong = atomic->opcode() == AtomicStrongCAS;
        bool returnsOldValue = m_value->opcode() == AtomicStrongCAS;
        bool hasFence = atomic->hasFence();
        
        Width width = atomic->accessWidth();
        Arg address = addr(atomic);

        Tmp valueResultTmp;
        Tmp boolResultTmp;
        if (returnsOldValue) {
            RELEASE_ASSERT(!invert);
            valueResultTmp = tmp(m_value);
            boolResultTmp = m_code.newTmp(GP);
        } else if (isBranch) {
            valueResultTmp = m_code.newTmp(GP);
            boolResultTmp = m_code.newTmp(GP);
        } else {
            valueResultTmp = m_code.newTmp(GP);
            boolResultTmp = tmp(m_value);
        }
        
        Tmp successBoolResultTmp;
        if (isStrong && !isBranch)
            successBoolResultTmp = m_code.newTmp(GP);
        else
            successBoolResultTmp = boolResultTmp;

        Tmp expectedValueTmp = tmp(atomic->child(0));
        Tmp newValueTmp = tmp(atomic->child(1));
        
        Air::FrequentedBlock success;
        Air::FrequentedBlock failure;
        if (isBranch) {
            success = m_blockToBlock[m_block]->successor(invert);
            failure = m_blockToBlock[m_block]->successor(!invert);
        }
        
        if (isX86()) {
            moveToTmp(relaxedMoveForType(atomic->accessType()), immOrTmpOrZeroReg(atomic->child(0)), m_eax);
            if (returnsOldValue) {
                appendTrapping(OPCODE_FOR_WIDTH(AtomicStrongCAS, width), m_eax, newValueTmp, address);
                append(relaxedMoveForType(atomic->accessType()), m_eax, valueResultTmp);
            } else if (isBranch) {
                appendTrapping(OPCODE_FOR_WIDTH(BranchAtomicStrongCAS, width), Arg::statusCond(MacroAssembler::Success), m_eax, newValueTmp, address);
                m_blockToBlock[m_block]->setSuccessors(success, failure);
            } else
                appendTrapping(OPCODE_FOR_WIDTH(AtomicStrongCAS, width), Arg::statusCond(invert ? MacroAssembler::Failure : MacroAssembler::Success), m_eax, tmp(atomic->child(1)), address, boolResultTmp);
            return;
        }

        if (m_procedure.policy().supportsAtomicMemoryOperations()) {
            if (isBranch) {
                switch (width) {
                case Width8:
                    append(Air::ZeroExtend8To32, expectedValueTmp, expectedValueTmp);
                    break;
                case Width16:
                    append(Air::ZeroExtend16To32, expectedValueTmp, expectedValueTmp);
                    break;
                case Width32:
                case Width64:
                    break;
                case Width128:
                    RELEASE_ASSERT_NOT_REACHED();
                    break;
                }
            }
            append(relaxedMoveForType(atomic->accessType()), expectedValueTmp, valueResultTmp);
            appendTrapping(OPCODE_FOR_WIDTH(AtomicStrongCAS, width), valueResultTmp, newValueTmp, address);
            if (returnsOldValue)
                return;
            if (isBranch) {
                switch (width) {
                case Width8:
                case Width16:
                case Width32:
                    appendTrapping(Air::Branch32, Arg::relCond(MacroAssembler::Equal), valueResultTmp, expectedValueTmp);
                    break;
                case Width64:
                    appendTrapping(Air::Branch64, Arg::relCond(MacroAssembler::Equal), valueResultTmp, expectedValueTmp);
                    break;
                case Width128:
                    RELEASE_ASSERT_NOT_REACHED();
                    break;
                }
                m_blockToBlock[m_block]->setSuccessors(success, failure);
                return;
            }
            append(OPCODE_FOR_CANONICAL_WIDTH(Compare, width), Arg::relCond(invert ? MacroAssembler::NotEqual : MacroAssembler::Equal), valueResultTmp, expectedValueTmp, boolResultTmp);
            return;
        }
        
        RELEASE_ASSERT(isARM64());
        // We wish to emit:
        //
        // Block #reloop:
        //     LoadLink
        //     Branch NotEqual
        //   Successors: Then:#fail, Else: #store
        // Block #store:
        //     StoreCond
        //     Xor $1, %result    <--- only if !invert
        //     Jump
        //   Successors: #done
        // Block #fail:
        //     Move $invert, %result
        //     Jump
        //   Successors: #done
        // Block #done:
        
        Air::BasicBlock* reloopBlock = newBlock();
        Air::BasicBlock* storeBlock = newBlock();
        Air::BasicBlock* successBlock = nullptr;
        if (!isBranch && isStrong)
            successBlock = newBlock();
        Air::BasicBlock* failBlock = nullptr;
        if (!isBranch) {
            failBlock = newBlock();
            failure = failBlock;
        }
        Air::BasicBlock* strongFailBlock = nullptr;
        if (isStrong && hasFence)
            strongFailBlock = newBlock();
        Air::FrequentedBlock comparisonFail = failure;
        Air::FrequentedBlock weakFail;
        if (isStrong) {
            if (hasFence)
                comparisonFail = strongFailBlock;
            weakFail = reloopBlock;
        } else 
            weakFail = failure;
        Air::BasicBlock* beginBlock;
        Air::BasicBlock* doneBlock;
        splitBlock(beginBlock, doneBlock);
        
        append(Air::Jump);
        beginBlock->setSuccessors(reloopBlock);
        
        reloopBlock->append(trappingInst(m_value, loadLinkOpcode(width, atomic->hasFence()), m_value, address, valueResultTmp));
        reloopBlock->append(OPCODE_FOR_CANONICAL_WIDTH(Branch, width), m_value, Arg::relCond(MacroAssembler::NotEqual), valueResultTmp, expectedValueTmp);
        reloopBlock->setSuccessors(comparisonFail, storeBlock);
        
        storeBlock->append(trappingInst(m_value, storeCondOpcode(width, atomic->hasFence()), m_value, newValueTmp, address, successBoolResultTmp));
        if (isBranch) {
            storeBlock->append(BranchTest32, m_value, Arg::resCond(MacroAssembler::Zero), boolResultTmp, boolResultTmp);
            storeBlock->setSuccessors(success, weakFail);
            doneBlock->successors().clear();
            RELEASE_ASSERT(!doneBlock->size());
            doneBlock->append(Air::Oops, m_value);
        } else {
            if (isStrong) {
                storeBlock->append(BranchTest32, m_value, Arg::resCond(MacroAssembler::Zero), successBoolResultTmp, successBoolResultTmp);
                storeBlock->setSuccessors(successBlock, reloopBlock);
                
                successBlock->append(Move, m_value, Arg::imm(!invert), boolResultTmp);
                successBlock->append(Air::Jump, m_value);
                successBlock->setSuccessors(doneBlock);
            } else {
                if (!invert)
                    storeBlock->append(Xor32, m_value, Arg::bitImm(1), boolResultTmp, boolResultTmp);
                
                storeBlock->append(Air::Jump, m_value);
                storeBlock->setSuccessors(doneBlock);
            }
            
            failBlock->append(Move, m_value, Arg::imm(invert), boolResultTmp);
            failBlock->append(Air::Jump, m_value);
            failBlock->setSuccessors(doneBlock);
        }
        
        if (isStrong && hasFence) {
            Tmp tmp = m_code.newTmp(GP);
            strongFailBlock->append(trappingInst(m_value, storeCondOpcode(width, atomic->hasFence()), m_value, valueResultTmp, address, tmp));
            strongFailBlock->append(BranchTest32, m_value, Arg::resCond(MacroAssembler::Zero), tmp, tmp);
            strongFailBlock->setSuccessors(failure, reloopBlock);
        }
    }
    
    bool appendVoidAtomic(Air::Opcode atomicOpcode)
    {
        if (m_useCounts.numUses(m_value))
            return false;
        
        Arg address = addr(m_value);
        
        if (isValidForm(atomicOpcode, Arg::Imm, address.kind()) && imm(m_value->child(0))) {
            appendTrapping(atomicOpcode, imm(m_value->child(0)), address);
            return true;
        }
        
        if (isValidForm(atomicOpcode, Arg::Tmp, address.kind())) {
            appendTrapping(atomicOpcode, tmp(m_value->child(0)), address);
            return true;
        }
        
        return false;
    }
    
    void appendGeneralAtomic(Air::Opcode opcode, Commutativity commutativity = NotCommutative)
    {
        using namespace Air;
        AtomicValue* atomic = m_value->as<AtomicValue>();
        
        Arg address = addr(m_value);
        Tmp oldValue = m_code.newTmp(GP);
        Tmp newValue = opcode == Air::Nop ? tmp(atomic->child(0)) : m_code.newTmp(GP);
        
        // We need a CAS loop or a LL/SC loop. Using prepare/attempt jargon, we want:
        //
        // Block #reloop:
        //     Prepare
        //     opcode
        //     Attempt
        //   Successors: Then:#done, Else:#reloop
        // Block #done:
        //     Move oldValue, result
        
        append(relaxedMoveForType(atomic->type()), oldValue, tmp(atomic));
        
        Air::BasicBlock* reloopBlock = newBlock();
        Air::BasicBlock* beginBlock;
        Air::BasicBlock* doneBlock;
        splitBlock(beginBlock, doneBlock);
        
        append(Air::Jump);
        beginBlock->setSuccessors(reloopBlock);
        
        Air::Opcode prepareOpcode;
        if (isX86()) {
            switch (atomic->accessWidth()) {
            case Width8:
                prepareOpcode = Load8SignedExtendTo32;
                break;
            case Width16:
                prepareOpcode = Load16SignedExtendTo32;
                break;
            case Width32:
                prepareOpcode = Move32;
                break;
            case Width64:
                prepareOpcode = Move;
                break;
            case Width128:
                RELEASE_ASSERT_NOT_REACHED();
                break;
            }
        } else {
            RELEASE_ASSERT(isARM64());
            prepareOpcode = loadLinkOpcode(atomic->accessWidth(), atomic->hasFence());
        }
        reloopBlock->append(trappingInst(m_value, prepareOpcode, m_value, address, oldValue));
        
        if (opcode != Air::Nop) {
            // FIXME: If we ever have to write this again, we need to find a way to share the code with
            // appendBinOp.
            // https://bugs.webkit.org/show_bug.cgi?id=169249
            if (commutativity == Commutative && imm(atomic->child(0)) && isValidForm(opcode, Arg::Imm, Arg::Tmp, Arg::Tmp))
                reloopBlock->append(opcode, m_value, imm(atomic->child(0)), oldValue, newValue);
            else if (imm(atomic->child(0)) && isValidForm(opcode, Arg::Tmp, Arg::Imm, Arg::Tmp))
                reloopBlock->append(opcode, m_value, oldValue, imm(atomic->child(0)), newValue);
            else if (commutativity == Commutative && bitImm(atomic->child(0)) && isValidForm(opcode, Arg::BitImm, Arg::Tmp, Arg::Tmp))
                reloopBlock->append(opcode, m_value, bitImm(atomic->child(0)), oldValue, newValue);
            else if (isValidForm(opcode, Arg::Tmp, Arg::Tmp, Arg::Tmp))
                reloopBlock->append(opcode, m_value, oldValue, tmp(atomic->child(0)), newValue);
            else {
                reloopBlock->append(relaxedMoveForType(atomic->type()), m_value, oldValue, newValue);
                if (imm(atomic->child(0)) && isValidForm(opcode, Arg::Imm, Arg::Tmp))
                    reloopBlock->append(opcode, m_value, imm(atomic->child(0)), newValue);
                else
                    reloopBlock->append(opcode, m_value, tmp(atomic->child(0)), newValue);
            }
        }

        if (isX86()) {
            Air::Opcode casOpcode = OPCODE_FOR_WIDTH(BranchAtomicStrongCAS, atomic->accessWidth());
            reloopBlock->append(relaxedMoveForType(atomic->type()), m_value, oldValue, m_eax);
            reloopBlock->append(trappingInst(m_value, casOpcode, m_value, Arg::statusCond(MacroAssembler::Success), m_eax, newValue, address));
        } else {
            RELEASE_ASSERT(isARM64());
            Tmp boolResult = m_code.newTmp(GP);
            reloopBlock->append(trappingInst(m_value, storeCondOpcode(atomic->accessWidth(), atomic->hasFence()), m_value, newValue, address, boolResult));
            reloopBlock->append(BranchTest32, m_value, Arg::resCond(MacroAssembler::Zero), boolResult, boolResult);
        }
        reloopBlock->setSuccessors(doneBlock, reloopBlock);
    }

    bool tryAppendBitOpWithShift(Value* left, Value* right, Air::Opcode opcode)
    {
        if (!isValidForm(opcode, Arg::Tmp, Arg::Tmp, Arg::Imm, Arg::Tmp))
            return false;
        if (!canBeInternal(right) || !imm(right->child(1)) || right->child(1)->asInt() < 0)
            return false;

        uint64_t amount = right->child(1)->asInt();
        uint64_t datasize = m_value->type() == Int32 ? 32 : 64;
        if (amount >= datasize)
            return false;

        append(opcode, tmp(left), tmp(right->child(0)), imm(right->child(1)), tmp(m_value));
        commitInternal(right);
        return true;
    }

    void lower()
    {
        using namespace Air;
        switch (m_value->opcode()) {
        case B3::Nop: {
            // Yes, we will totally see Nop's because some phases will replaceWithNop() instead of
            // properly removing things.
            return;
        }
            
        case Load: {
            MemoryValue* memory = m_value->as<MemoryValue>();
            Air::Kind kind = moveForType(memory->type());
            if (memory->hasFence()) {
                if (isX86())
                    kind.effects = true;
                else {
                    switch (memory->type().kind()) {
                    case Int32:
                        kind = LoadAcq32;
                        break;
                    case Int64:
                        kind = LoadAcq64;
                        break;
                    default:
                        RELEASE_ASSERT_NOT_REACHED();
                        break;
                    }
                }
            }

            // PreIndex Canonical Form:
            //     address = Add(base, offset)    --->   Move %base %address
            //     memory = Load(base, offset)           MoveWithIncrement (%address, prefix(offset)) %memory
            // PostIndex Canonical Form:
            //     address = Add(base, offset)    --->   Move %base %address
            //     memory = Load(base, 0)                MoveWithIncrement (%address, postfix(offset)) %memory
            auto tryAppendIncrementAddress = [&]() -> bool {
                if (memory->hasFence())
                    return false;
                Air::Opcode opcode = tryOpcodeForType(MoveWithIncrement32, MoveWithIncrement64, memory->type());
                if (!isValidForm(opcode, Arg::PreIndex, Arg::Tmp) || !m_index)
                    return false;
                Value* address = m_block->at(m_index - 1);
                if (address->opcode() != Add || address->type() != Int64 || m_locked.contains(address))
                    return false;

                Value* base1 = address->child(0);
                Value* base2 = memory->lastChild();
                if (base1 != base2 || !address->child(1)->hasIntPtr())
                    return false;
                intptr_t offset = address->child(1)->asIntPtr();
                Value::OffsetType smallOffset = static_cast<Value::OffsetType>(offset);
                if (smallOffset != offset || !Arg::isValidIncrementIndexForm(smallOffset))
                    return false;

                Arg incrementArg = Arg();
                if (memory->offset()) {
                    if (smallOffset == memory->offset())
                        incrementArg = Arg::preIndex(tmp(address), smallOffset);
                } else
                    incrementArg = Arg::postIndex(tmp(address), smallOffset);

                if (incrementArg) {
                    append(relaxedMoveForType(address->type()), tmp(address->child(0)), tmp(address));
                    append(opcode, incrementArg, tmp(memory));
                    // Since `MoveWithIncrement` increments `address` by `offset` internally,
                    // I think we should `commitInternal(address)` in case other pattern
                    // matching optimization related to `address` might happen. If so, we
                    // might compute `Add(base, offset)` internally twice.
                    commitInternal(address);
                    return true;
                }
                return false;
            };

            if (tryAppendIncrementAddress())
                return;

            append(trappingInst(m_value, kind, m_value, addr(m_value), tmp(m_value)));
            return;
        }
            
        case Load8S: {
            Air::Kind kind = Load8SignedExtendTo32;
            if (m_value->as<MemoryValue>()->hasFence()) {
                if (isX86())
                    kind.effects = true;
                else
                    kind = LoadAcq8SignedExtendTo32;
            }
            append(trappingInst(m_value, kind, m_value, addr(m_value), tmp(m_value)));
            return;
        }

        case Load8Z: {
            Air::Kind kind = Load8;
            if (m_value->as<MemoryValue>()->hasFence()) {
                if (isX86())
                    kind.effects = true;
                else
                    kind = LoadAcq8;
            }
            append(trappingInst(m_value, kind, m_value, addr(m_value), tmp(m_value)));
            return;
        }

        case Load16S: {
            Air::Kind kind = Load16SignedExtendTo32;
            if (m_value->as<MemoryValue>()->hasFence()) {
                if (isX86())
                    kind.effects = true;
                else
                    kind = LoadAcq16SignedExtendTo32;
            }
            append(trappingInst(m_value, kind, m_value, addr(m_value), tmp(m_value)));
            return;
        }

        case Load16Z: {
            Air::Kind kind = Load16;
            if (m_value->as<MemoryValue>()->hasFence()) {
                if (isX86())
                    kind.effects = true;
                else
                    kind = LoadAcq16;
            }
            append(trappingInst(m_value, kind, m_value, addr(m_value), tmp(m_value)));
            return;
        }

        case Add: {
            if (tryAppendLea())
                return;
            Value* left = m_value->child(0);
            Value* right = m_value->child(1);

            auto tryMultiplyAdd = [&]() -> bool {
                if (imm(right) && !m_valueToTmp[right])
                    return false;

                // MADD: d = n * m + a
                auto tryAppendMultiplyAdd = [&](Value* left, Value* right) -> bool {
                    if (left->opcode() != Mul || !canBeInternal(left) || m_locked.contains(right))
                        return false;
                    Value* multiplyLeft = left->child(0);
                    Value* multiplyRight = left->child(1);
                    Air::Opcode airOpcode = tryOpcodeForType(MultiplyAdd32, MultiplyAdd64, m_value->type());
                    auto tryNewAirOpcode = [&] () -> Air::Opcode {
                        if (airOpcode != MultiplyAdd64)
                            return Air::Oops;
                        // SMADDL: d = SExt32(n) * SExt32(m) + a
                        if (isMergeableValue(multiplyLeft, SExt32) && isMergeableValue(multiplyRight, SExt32))
                            return MultiplyAddSignExtend32;
                        // UMADDL: d = ZExt32(n) * ZExt32(m) + a
                        if (isMergeableValue(multiplyLeft, ZExt32) && isMergeableValue(multiplyRight, ZExt32))
                            return MultiplyAddZeroExtend32;
                        return Air::Oops;
                    };

                    Air::Opcode newAirOpcode = tryNewAirOpcode();
                    if (isValidForm(newAirOpcode, Arg::Tmp, Arg::Tmp, Arg::Tmp, Arg::Tmp)) {
                        append(newAirOpcode, tmpForLowWord(multiplyLeft), tmpForLowWord(multiplyRight), tmp(right), tmp(m_value));
                        commitInternal(left);
                        return true;
                    }

                    if (!isValidForm(airOpcode, Arg::Tmp, Arg::Tmp, Arg::Tmp, Arg::Tmp))
                        return false;
                    if (m_locked.contains(multiplyLeft) || m_locked.contains(multiplyRight))
                        return false;
                    append(airOpcode, tmp(multiplyLeft), tmp(multiplyRight), tmp(right), tmp(m_value));
                    commitInternal(left);
                    return true;
                };

                return tryAppendMultiplyAdd(left, right) || tryAppendMultiplyAdd(right, left);
            };

            if (tryMultiplyAdd())
                return;

            // add-with-shift Pattern: left + (right ShiftType amount)
            auto tryAppendAddWithShift = [&](Value* left, Value* right) -> bool {
                Air::Opcode opcode = opcodeBasedOnShiftKind(right->opcode(),
                    AddLeftShift32, AddLeftShift64,
                    AddRightShift32, AddRightShift64,
                    AddUnsignedRightShift32, AddUnsignedRightShift64);
                return tryAppendBitOpWithShift(left, right, opcode);
            };

            if (tryAppendAddWithShift(left, right) || tryAppendAddWithShift(right, left))
                return;

            auto tryAppendAddWithExtend = [&](Value* left, Value* right) -> bool {
                if constexpr (isARM64()) {
                    if (!canBeInternal(right))
                        return false;

                    if (isMergeableValue(right, ZExt32) && !imm(left)) {
                        append(AddZeroExtend64, tmp(left), tmp(right->child(0)), tmp(m_value));
                        commitInternal(right);
                        return true;
                    }

                    if (isMergeableValue(right, SExt32) && !imm(left)) {
                        append(AddSignExtend64, tmp(left), tmp(right->child(0)), tmp(m_value));
                        commitInternal(right);
                        return true;
                    }
                }
                return false;

            };

            if (tryAppendAddWithExtend(left, right) || tryAppendAddWithExtend(right, left))
                return;

            appendBinOp<Add32, Add64, AddDouble, AddFloat, Commutative>(left, right);
            return;
        }

        case Sub: {
            Value* left = m_value->child(0);
            Value* right = m_value->child(1);

            auto tryAppendMultiplySub = [&] () -> bool {
                if (imm(right) && !m_valueToTmp[right])
                    return false;

                // MSUB: d = a - n * m
                if (m_locked.contains(left) || right->opcode() != Mul || !canBeInternal(right))
                    return false;
                Value* multiplyLeft = right->child(0);
                Value* multiplyRight = right->child(1);
                Air::Opcode airOpcode = tryOpcodeForType(MultiplySub32, MultiplySub64, m_value->type());
                auto tryNewAirOpcode = [&] () -> Air::Opcode {
                    if (airOpcode != MultiplySub64)
                        return Air::Oops;
                    // SMSUBL: d = a - SExt32(n) * SExt32(m)
                    if (isMergeableValue(multiplyLeft, SExt32) && isMergeableValue(multiplyRight, SExt32))
                        return MultiplySubSignExtend32;
                    // UMSUBL: d = a - ZExt32(n) * ZExt32(m)
                    if (isMergeableValue(multiplyLeft, ZExt32) && isMergeableValue(multiplyRight, ZExt32))
                        return MultiplySubZeroExtend32;
                    return Air::Oops;
                };

                Air::Opcode newAirOpcode = tryNewAirOpcode();
                if (isValidForm(newAirOpcode, Arg::Tmp, Arg::Tmp, Arg::Tmp, Arg::Tmp)) {
                    append(newAirOpcode, tmpForLowWord(multiplyLeft), tmpForLowWord(multiplyRight), tmp(left), tmp(m_value));
                    commitInternal(right);
                    return true;
                }

                if (!isValidForm(airOpcode, Arg::Tmp, Arg::Tmp, Arg::Tmp, Arg::Tmp))
                    return false;
                if (m_locked.contains(multiplyLeft) || m_locked.contains(multiplyRight))
                    return false;
                append(airOpcode, tmp(multiplyLeft), tmp(multiplyRight), tmp(left), tmp(m_value));
                commitInternal(right);
                return true;
            };

            if (tryAppendMultiplySub())
                return;

            // sub-with-shift Pattern: left - (right ShiftType amount)
            Air::Opcode opcode = opcodeBasedOnShiftKind(right->opcode(),
                SubLeftShift32, SubLeftShift64,
                SubRightShift32, SubRightShift64,
                SubUnsignedRightShift32, SubUnsignedRightShift64);
            if (tryAppendBitOpWithShift(left, right, opcode))
                return;

            appendBinOp<Sub32, Sub64, SubDouble, SubFloat>(left, right);
            return;
        }

        case Neg: {
            auto tryAppendMultiplyNeg = [&] () -> bool {
                // MNEG : d = -(n * m)
                if (m_value->child(0)->opcode() != Mul || !canBeInternal(m_value->child(0)))
                    return false;
                Value* multiplyLeft = m_value->child(0)->child(0);
                Value* multiplyRight = m_value->child(0)->child(1);
                Air::Opcode airOpcode = tryOpcodeForType(MultiplyNeg32, MultiplyNeg64, MultiplyNegDouble, MultiplyNegFloat, m_value->type());
                auto tryNewAirOpcode = [&] () -> Air::Opcode {
                    if (airOpcode != MultiplyNeg64)
                        return Air::Oops;
                    // SMNEGL: d = -(SExt32(n) * SExt32(m))
                    if (isMergeableValue(multiplyLeft, SExt32) && isMergeableValue(multiplyRight, SExt32))
                        return MultiplyNegSignExtend32;
                    // UMNEGL: d = -(ZExt32(n) * ZExt32(m))
                    if (isMergeableValue(multiplyLeft, ZExt32) && isMergeableValue(multiplyRight, ZExt32))
                        return MultiplyNegZeroExtend32;
                    return Air::Oops;
                };

                Air::Opcode newAirOpcode = tryNewAirOpcode();
                if (isValidForm(newAirOpcode, Arg::Tmp, Arg::Tmp, Arg::Tmp)) {
                    append(newAirOpcode, tmpForLowWord(multiplyLeft), tmpForLowWord(multiplyRight), tmp(m_value));
                    commitInternal(m_value->child(0));
                    return true;
                }

                if (!isValidForm(airOpcode, Arg::Tmp, Arg::Tmp, Arg::Tmp))
                    return false;
                if (m_locked.contains(multiplyLeft) || m_locked.contains(multiplyRight))
                    return false;
                append(airOpcode, tmp(multiplyLeft), tmp(multiplyRight), tmp(m_value));
                commitInternal(m_value->child(0));
                return true;
            };

            if (tryAppendMultiplyNeg())
                return;

            appendUnOp<Neg32, Neg64, NegateDouble, NegateFloat>(m_value->child(0));
            return;
        }

        case Mul: {
            Value* left = m_value->child(0);
            Value* right = m_value->child(1);

            auto tryAppendMultiplyWithExtend = [&] () -> bool {
                auto tryAirOpcode = [&] () -> Air::Opcode {
                    if (m_value->type() != Int64)
                        return Air::Oops;
                    // SMULL: d = SExt32(n) * SExt32(m)
                    if (isMergeableValue(left, SExt32) && isMergeableValue(right, SExt32)) 
                        return MultiplySignExtend32;
                    // UMULL: d = ZExt32(n) * ZExt32(m)
                    if (isMergeableValue(left, ZExt32) && isMergeableValue(right, ZExt32)) 
                        return MultiplyZeroExtend32;
                    return Air::Oops;
                };

                Air::Opcode opcode = tryAirOpcode();
                if (isValidForm(opcode, Arg::Tmp, Arg::Tmp, Arg::Tmp)) {
                    append(opcode, tmpForLowWord(left), tmpForLowWord(right), tmp(m_value));
                    return true;
                }
                return false;
            };

            if (tryAppendMultiplyWithExtend())
                return;

            auto tryAppendMultiplyNegOperand = [&] () -> bool {
                // MNEG/FNMUL : d = (-n) * m or d = n * (-m).
                Air::Opcode airOpcode = tryOpcodeForType(MultiplyNeg32, MultiplyNeg64, MultiplyNegDouble, MultiplyNegFloat, m_value->type());
                if (!isValidForm(airOpcode, Arg::Tmp, Arg::Tmp, Arg::Tmp))
                    return false;

                Value* negated = nullptr;
                Value* other = nullptr;
                if (left->opcode() == Neg && canBeInternal(left)) {
                    negated = left;
                    other = right;
                } else if (right->opcode() == Neg && canBeInternal(right)) {
                    negated = right;
                    other = left;
                } else
                    return false;

                Value* negatedInput = negated->child(0);
                if (m_locked.contains(negatedInput) || m_locked.contains(other))
                    return false;

                append(airOpcode, tmp(negatedInput), tmp(other), tmp(m_value));
                commitInternal(negated);
                return true;
            };

            if (tryAppendMultiplyNegOperand())
                return;

            appendBinOp<Mul32, Mul64, MulDouble, MulFloat, Commutative>(left, right);
            return;
        }

        case MulHigh: {
            if constexpr (isX86()) {
                appendX86MulHigh();
                return;
            }
            appendBinOp<MulHigh32, MulHigh64, Air::Oops, Air::Oops>(m_value->child(0), m_value->child(1));
            return;
        }

        case UMulHigh: {
            if constexpr (isX86()) {
                appendX86UMulHigh();
                return;
            }
            appendBinOp<UMulHigh32, UMulHigh64, Air::Oops, Air::Oops>(m_value->child(0), m_value->child(1));
            return;
        }

        case Div: {
            if (m_value->isChill())
                RELEASE_ASSERT(isARM64());
            if (m_value->type().isInt() && isX86()) {
                appendX86Div(Div);
                return;
            }
            ASSERT(!isX86() || m_value->type().isFloat());

            appendBinOp<Div32, Div64, DivDouble, DivFloat>(m_value->child(0), m_value->child(1));
            return;
        }

        case UDiv: {
            if (m_value->type().isInt() && isX86()) {
                appendX86UDiv(UDiv);
                return;
            }

            ASSERT(!isX86() && !m_value->type().isFloat());

            appendBinOp<UDiv32, UDiv64, Air::Oops, Air::Oops>(m_value->child(0), m_value->child(1));
            return;

        }

        case Mod: {
            RELEASE_ASSERT(isX86());
            RELEASE_ASSERT(!m_value->isChill());
            appendX86Div(Mod);
            return;
        }

        case UMod: {
            RELEASE_ASSERT(isX86());
            appendX86UDiv(UMod);
            return;
        }

        case FMin: {
            RELEASE_ASSERT(isARM64());
            append(m_value->type() == Float ? FloatMin : DoubleMin, tmp(m_value->child(0)), tmp(m_value->child(1)), tmp(m_value));
            return;
        }

        case FMax: {
            RELEASE_ASSERT(isARM64());
            append(m_value->type() == Float ? FloatMax : DoubleMax, tmp(m_value->child(0)), tmp(m_value->child(1)), tmp(m_value));
            return;
        }

        case BitAnd: {
            Value* left = m_value->child(0);
            Value* right = m_value->child(1);

            // UBFX Pattern: dest = (src >> lsb) & mask
            // Where: mask = (1 << width) - 1
            auto tryAppendUBFX = [&] () -> bool {
                Air::Opcode opcode = opcodeForType(ExtractUnsignedBitfield32, ExtractUnsignedBitfield64, m_value->type());
                if (!isValidForm(opcode, Arg::Tmp, Arg::Imm, Arg::Imm, Arg::Tmp))
                    return false;
                if (left->opcode() != ZShr && left->opcode() != SShr)
                    return false;

                Value* srcValue = left->child(0);
                Value* lsbValue = left->child(1);
                if (m_locked.contains(srcValue) || !imm(lsbValue) || lsbValue->asInt() < 0 || !right->hasInt())
                    return false;

                uint64_t lsb = lsbValue->asInt();
                uint64_t mask = right->asInt();
                if (!mask || mask & (mask + 1))
                    return false;
                uint64_t width = std::popcount(mask);
                uint64_t datasize = opcode == ExtractUnsignedBitfield32 ? 32 : 64;
                uint64_t resultDataSize = 0;
                if (!WTF::safeAdd(lsb, width, resultDataSize) || resultDataSize > datasize)
                    return false;

                append(opcode, tmp(srcValue), imm(lsbValue), imm(width), tmp(m_value));
                return true;
            };

            if (tryAppendUBFX())
                return;

            if (right->isInt(0xff)) {
                appendUnOp<ZeroExtend8To32, ZeroExtend8To32>(left);
                return;
            }

            if (right->isInt(0xffff)) {
                appendUnOp<ZeroExtend16To32, ZeroExtend16To32>(left);
                return;
            }

            if (right->isInt64(0xffffffff) || right->isInt32(0xffffffff)) {
                if (ArgPromise address = loadPromise(left); address.peek() && !address.peek().isValidForm(Move32, Width32)) {
                    append(Move32, tmp(left), tmp(m_value));
                    return;
                }
                appendUnOp<Move32, Move32>(left);
                return;
            }

            // BIC Pattern: d = n & (m ^ -1)
            auto tryAppendBIC = [&] (Value* left, Value* right) -> bool {
                Air::Opcode opcode = opcodeForType(ClearBitsWithMask32, ClearBitsWithMask64, m_value->type());
                if (!isValidForm(opcode, Arg::Tmp, Arg::Tmp, Arg::Tmp)) 
                    return false;
                if (right->opcode() != BitXor)
                    return false;

                Value* nValue = left;
                Value* mValue = right->child(0);
                Value* minusOne = right->child(1);
                if (m_locked.contains(nValue) || m_locked.contains(mValue) || !minusOne->hasInt() || !minusOne->isInt(-1))
                    return false;

                append(opcode, tmp(nValue), tmp(mValue), tmp(m_value));
                return true;
            };

            if (tryAppendBIC(left, right) || tryAppendBIC(right, left))
                return;

            // and-with-shift Pattern: left & (right ShiftType amount)
            auto tryAppendAndWithShift = [&] (Value* left, Value* right) -> bool {
                Air::Opcode opcode = opcodeBasedOnShiftKind(right->opcode(),
                    AndLeftShift32, AndLeftShift64,
                    AndRightShift32, AndRightShift64,
                    AndUnsignedRightShift32, AndUnsignedRightShift64);
                return tryAppendBitOpWithShift(left, right, opcode);
            };

            if (tryAppendAndWithShift(left, right) || tryAppendAndWithShift(right, left))
                return;

            appendBinOp<And32, And64, AndDouble, AndFloat, Commutative>(left, right);
            return;
        }

        case BitOr: {
            Value* left = m_value->child(0);
            Value* right = m_value->child(1);

            // Turn this: d = ((n & mask) << highWidth) | (m >>> lowWidth)
            // Into this: EXTR Rd Rn Rm lsb
            //
            //                 Rn               Rm
            //         |<---datasize--->|<---datasize--->|
            //                  |<---datasize--->|<-lsb->|
            //                          Rd
            //
            // Conditions:
            //     lowWidth = lsb (0 <= lsb < datasize)
            //     highWidth = datasize - lowWidth
            //     mask = (1 << lowWidth) - 1
            auto tryAppendEXTR = [&] (Value* left, Value* right) -> bool {
                Air::Opcode opcode = opcodeForType(ExtractRegister32, ExtractRegister64, m_value->type());
                if (!isValidForm(opcode, Arg::Tmp, Arg::Tmp, Arg::Imm, Arg::Tmp))
                    return false;
                if (left->opcode() != Shl || left->child(0)->opcode() != BitAnd || right->opcode() != ZShr)
                    return false;

                Value* nValue = left->child(0)->child(0);
                Value* maskValue = left->child(0)->child(1);
                Value* highWidthValue = left->child(1);
                Value* mValue = right->child(0);
                Value* lowWidthValue = right->child(1);
                if (m_locked.contains(nValue) || m_locked.contains(mValue) || !maskValue->hasInt())
                    return false;
                if (!imm(highWidthValue) || highWidthValue->asInt() < 0)
                    return false;
                if (!imm(lowWidthValue) || lowWidthValue->asInt() < 0)
                    return false;

                uint64_t mask = maskValue->asInt();
                if (!mask || mask & (mask + 1))
                    return false;
                uint64_t maskBitCount = std::popcount(mask);
                uint64_t highWidth = highWidthValue->asInt();
                uint64_t lowWidth = lowWidthValue->asInt();
                uint64_t datasize = opcode == ExtractRegister32 ? 32 : 64;
                uint64_t resultWidth = 0;
                if (!WTF::safeAdd(lowWidth, highWidth, resultWidth) || resultWidth != datasize || maskBitCount != lowWidth || lowWidth == datasize)
                    return false;

                ASSERT(lowWidth < datasize);
                append(opcode, tmp(nValue), tmp(mValue), imm(lowWidthValue), tmp(m_value));
                return true;
            };

            if (tryAppendEXTR(left, right) || tryAppendEXTR(right, left))
                return;           

            // BFI Pattern: d = ((n & mask1) << lsb) | (d & mask2)
            // Where: mask1 = ((1 << width) - 1)
            //        mask2 = ~(mask1 << lsb)
            auto tryAppendBFI = [&] (Value* left, Value* right) -> bool {
                Air::Opcode opcode = opcodeForType(InsertBitField32, InsertBitField64, m_value->type());
                if (!isValidForm(opcode, Arg::Tmp, Arg::Imm, Arg::Imm, Arg::Tmp)) 
                    return false;
                if (left->opcode() != Shl || right->opcode() != BitAnd || left->child(0)->opcode() != BitAnd)
                    return false;

                Value* nValue = left->child(0)->child(0);
                Value* maskValue1 = left->child(0)->child(1);
                Value* lsbValue = left->child(1);
                Value* dValue = right->child(0);
                Value* maskValue2 = right->child(1);
                if (m_locked.contains(nValue) || m_locked.contains(dValue))
                    return false;
                if (!maskValue1->hasInt() || !imm(lsbValue) || lsbValue->asInt() < 0 || !maskValue2->hasInt())
                    return false;

                uint64_t lsb = lsbValue->asInt();
                uint64_t mask1 = maskValue1->asInt();
                if (!mask1 || mask1 & (mask1 + 1))
                    return false;
                uint64_t datasize = opcode == InsertBitField32 ? 32 : 64;
                uint64_t width = std::popcount(mask1);
                uint64_t resultDataSize = 0;
                if (!WTF::safeAdd(lsb, width, resultDataSize) || resultDataSize > datasize)
                    return false;

                uint64_t mask2 = maskValue2->asInt();

                auto isValidMask2 = [&] () -> bool {
                    uint64_t mask = ((mask1 << lsb) ^ mask2);
                    uint64_t lowerSet = 0xffffffff;
                    uint64_t fullSet = 0xffffffffffffffff;
                    return datasize == 32 ? !((mask & lowerSet) ^ lowerSet) : !(mask ^ fullSet);
                };

                if (!isValidMask2())
                    return false;

                Tmp result = tmp(m_value);
                append(relaxedMoveForType(m_value->type()), tmp(dValue), result);
                append(opcode, tmp(nValue), imm(lsbValue), imm(width), result);
                return true;
            };

            if (tryAppendBFI(left, right) || tryAppendBFI(right, left))
                return;

            // BFXIL Pattern: d = ((n >> lsb) & mask1) | (d & mask2)
            // Where: mask1 = ((1 << width) - 1)
            //        mask2 = ~mask1
            auto tryAppendBFXIL = [&] (Value* left, Value* right) -> bool {
                Air::Opcode opcode = opcodeForType(ExtractInsertBitfieldAtLowEnd32, ExtractInsertBitfieldAtLowEnd64, m_value->type());
                if (!isValidForm(opcode, Arg::Tmp, Arg::Imm, Arg::Imm, Arg::Tmp)) 
                    return false;
                if (left->opcode() != BitAnd || left->child(0)->opcode() != ZShr || right->opcode() != BitAnd)
                    return false;

                Value* nValue = left->child(0)->child(0);
                Value* maskValue1 = left->child(1);
                Value* lsbValue = left->child(0)->child(1);
                Value* dValue = right->child(0);
                Value* maskValue2 = right->child(1);
                if (m_locked.contains(nValue) || m_locked.contains(dValue))
                    return false;
                if (!maskValue1->hasInt() || !imm(lsbValue) || lsbValue->asInt() < 0 || !maskValue2->hasInt())
                    return false;

                uint64_t lsb = lsbValue->asInt();
                uint64_t mask1 = maskValue1->asInt();
                if (!mask1 || mask1 & (mask1 + 1))
                    return false;
                uint64_t width = std::popcount(mask1);
                uint64_t datasize = opcode == ExtractInsertBitfieldAtLowEnd32 ? 32 : 64;
                uint64_t resultDataSize = 0;
                if (!WTF::safeAdd(lsb, width, resultDataSize) || resultDataSize > datasize)
                    return false;
                uint64_t mask2 = maskValue2->asInt();

                auto isValidMask2 = [&] () -> bool {
                    uint64_t mask = mask1 ^ mask2;
                    uint64_t lowerSet = 0xffffffff;
                    uint64_t fullSet = 0xffffffffffffffff;
                    return datasize == 32 ? !((mask & lowerSet) ^ lowerSet) : !(mask ^ fullSet);
                };

                if (!isValidMask2())
                    return false;

                Tmp result = tmp(m_value);
                append(relaxedMoveForType(m_value->type()), tmp(dValue), result);
                append(opcode, tmp(nValue), imm(lsbValue), imm(width), result);
                return true;
            };

            if (tryAppendBFXIL(left, right) || tryAppendBFXIL(right, left))
                return;

            // ORN Pattern: d = n | (m ^ -1)
            auto tryAppendORN = [&] (Value* left, Value* right) -> bool {
                Air::Opcode opcode = opcodeForType(OrNot32, OrNot64, m_value->type());
                if (!isValidForm(opcode, Arg::Tmp, Arg::Tmp, Arg::Tmp)) 
                    return false;
                if (right->opcode() != BitXor)
                    return false;

                Value* nValue = left;
                Value* mValue = right->child(0);
                Value* minusOne = right->child(1);
                if (m_locked.contains(nValue) || m_locked.contains(mValue) || !minusOne->hasInt() || !minusOne->isInt(-1))
                    return false;

                append(opcode, tmp(nValue), tmp(mValue), tmp(m_value));
                return true;
            };

            if (tryAppendORN(left, right) || tryAppendORN(right, left))
                return;

            // orr-with-shift Pattern: left | (right ShiftType amount)
            auto tryAppendOrWithShift = [&] (Value* left, Value* right) -> bool {
                Air::Opcode opcode = opcodeBasedOnShiftKind(right->opcode(),
                    OrLeftShift32, OrLeftShift64,
                    OrRightShift32, OrRightShift64,
                    OrUnsignedRightShift32, OrUnsignedRightShift64);
                return tryAppendBitOpWithShift(left, right, opcode);
            };

            if (tryAppendOrWithShift(left, right) || tryAppendOrWithShift(right, left))
                return;

            appendBinOp<Or32, Or64, OrDouble, OrFloat, Commutative>(left, right);
            return;
        }

        case BitXor: {
            Value* left = m_value->child(0);
            Value* right = m_value->child(1);

            // FIXME: If canBeInternal(child), we should generate this using the comparison path.
            // https://bugs.webkit.org/show_bug.cgi?id=152367
            
            if (right->isInt(-1)) {
                appendUnOp<Not32, Not64>(left);
                return;
            }
            
            // This pattern is super useful on both x86 and ARM64, since the inversion of the CAS result
            // can be done with zero cost on x86 (just flip the set from E to NE) and it's a progression
            // on ARM64 (since STX returns 0 on success, so ordinarily we have to flip it).
            if (right->isInt(1) && left->opcode() == AtomicWeakCAS && canBeInternal(left) && !crossesInterference(left)) {
                commitInternal(left);
                appendCAS(left, true);
                return;
            }

            // EON Pattern: d = n ^ (m ^ -1)
            auto tryAppendEON = [&] (Value* left, Value* right) -> bool {
                if (right->opcode() != BitXor)
                    return false;
                Value* nValue = left;
                Value* minusOne = right->child(1);
                if (m_locked.contains(nValue) || !minusOne->hasInt() || !minusOne->isInt(-1))
                    return false;

                // eon-with-shift Pattern: d = n ^ ((m ShiftType amount) ^ -1)
                auto tryAppendEONWithShift = [&] (Value* shiftValue) -> bool {
                    Air::Opcode opcode = opcodeBasedOnShiftKind(shiftValue->opcode(), 
                        XorNotLeftShift32, XorNotLeftShift64, 
                        XorNotRightShift32, XorNotRightShift64, 
                        XorNotUnsignedRightShift32, XorNotUnsignedRightShift64);
                    if (!isValidForm(opcode, Arg::Tmp, Arg::Tmp, Arg::Imm, Arg::Tmp) || !canBeInternal(right))
                        return false;
                    Value* mValue = shiftValue->child(0);
                    Value* amountValue = shiftValue->child(1);
                    if (!canBeInternal(shiftValue) || m_locked.contains(mValue) || !imm(amountValue) || amountValue->asInt() < 0)
                        return false;
                    uint64_t amount = amountValue->asInt();
                    uint64_t datasize = m_value->type() == Int32 ? 32 : 64;
                    if (amount >= datasize)
                        return false;

                    append(opcode, tmp(nValue), tmp(mValue), imm(amountValue), tmp(m_value));
                    commitInternal(right);
                    commitInternal(shiftValue);
                    return true;
                };

                if (tryAppendEONWithShift(right->child(0)))
                    return true;

                Value* mValue = right->child(0);
                Air::Opcode opcode = opcodeForType(XorNot32, XorNot64, m_value->type());
                if (!isValidForm(opcode, Arg::Tmp, Arg::Tmp, Arg::Tmp) || m_locked.contains(mValue))
                    return false;
                append(opcode, tmp(nValue), tmp(mValue), tmp(m_value));
                return true;
            };

            if (tryAppendEON(left, right) || tryAppendEON(right, left))
                return;

            // eor-with-shift Pattern: left ^ (right ShiftType amount)
            auto tryAppendXorWithShift = [&] (Value* left, Value* right) -> bool {
                Air::Opcode opcode = opcodeBasedOnShiftKind(right->opcode(),
                    XorLeftShift32, XorLeftShift64,
                    XorRightShift32, XorRightShift64,
                    XorUnsignedRightShift32, XorUnsignedRightShift64);
                return tryAppendBitOpWithShift(left, right, opcode);
            };

            if (tryAppendXorWithShift(left, right) || tryAppendXorWithShift(right, left))
                return;

            appendBinOp<Xor32, Xor64, XorDouble, XorFloat, Commutative>(left, right);
            return;
        }
            
        case Depend: {
            RELEASE_ASSERT(isARM64());
            appendUnOp<Depend32, Depend64>(m_value->child(0));
            return;
        }

        case Shl: {
            Value* left = m_value->child(0);
            Value* right = m_value->child(1);

            // UBFIZ Pattern: d = (n & mask) << lsb
            // Where: mask = (1 << width) - 1
            auto tryAppendUBFIZ = [&] () -> bool {
                Air::Opcode opcode = opcodeForType(InsertUnsignedBitfieldInZero32, InsertUnsignedBitfieldInZero64, m_value->type());
                if (!isValidForm(opcode, Arg::Tmp, Arg::Imm, Arg::Imm, Arg::Tmp))
                    return false;
                if (!imm(right) || right->asInt() < 0)
                    return false;
                if (!canBeInternal(left))
                    return false;
                uint64_t lsb = right->asInt();

                auto doAppend = [&](Value* nValue, uint64_t mask) -> bool {
                    if (m_locked.contains(nValue))
                        return false;

                    if (!mask || mask & (mask + 1))
                        return false;

                    uint64_t width = std::popcount(mask);
                    uint64_t datasize = opcode == InsertUnsignedBitfieldInZero32 ? 32 : 64;
                    uint64_t resultDataSize = 0;
                    if (!WTF::safeAdd(lsb, width, resultDataSize) || resultDataSize > datasize)
                        return false;

                    append(opcode, tmp(nValue), imm(right), imm(width), tmp(m_value));
                    return true;
                };

                if (left->opcode() == BitAnd) {
                    Value* nValue = left->child(0);
                    Value* maskValue = left->child(1);
                    if (!maskValue->hasInt())
                        return false;
                    uint64_t mask = maskValue->asInt();
                    if (doAppend(nValue, mask)) {
                        commitInternal(left);
                        return true;
                    }
                    return false;
                }

                if (left->opcode() == ZExt32 && left->child(0)->opcode() == Trunc && canBeInternal(left->child(0))) {
                    Value* nValue = left->child(0)->child(0);
                    uint64_t mask = 0xffffffffULL;
                    if (doAppend(nValue, mask)) {
                        commitInternal(left->child(0));
                        commitInternal(left);
                        return true;
                    }
                    return false;
                }

                return false;

            };

            if (tryAppendUBFIZ())
                return;

            auto tryAppendSBFIZ = [&] () -> bool {
                Air::Opcode opcode = opcodeForType(InsertSignedBitfieldInZero32, InsertSignedBitfieldInZero64, m_value->type());
                if (!isValidForm(opcode, Arg::Tmp, Arg::Imm, Arg::Imm, Arg::Tmp))
                    return false;

                // SBFIZ Pattern: d = SExt32(src) << lsb
                if (left->opcode() == SExt32) {
                    Value* srcValue = left->child(0);
                    Value* lsbValue = right;
                    if (!canBeInternal(left))
                        return false;
                    if (!imm(lsbValue))
                        return false;
                    int64_t lsb = lsbValue->asInt();
                    if (lsb < 0 || lsb > 32)
                        return false;
                    append(opcode, tmp(srcValue), imm(lsbValue), imm(32), tmp(m_value));
                    commitInternal(left);
                    return true;
                }

                // SBFIZ Pattern: d = ((src << amount) >> amount) << lsb
                // where: amount = datasize - width
                if (left->opcode() != SShr || left->child(0)->opcode() != Shl)
                    return false;

                Value* srcValue = left->child(0)->child(0);
                Value* amount1Value = left->child(0)->child(1);
                Value* amount2Value = left->child(1);
                Value* lsbValue = right;
                if (m_locked.contains(srcValue))
                    return false;
                if (!imm(amount1Value) || !imm(amount2Value) || !imm(lsbValue))
                    return false;
                if (amount1Value->asInt() < 0 || amount2Value->asInt() < 0 || lsbValue->asInt() < 0)
                    return false;

                uint64_t amount1 = amount1Value->asInt();
                uint64_t amount2 = amount2Value->asInt();
                uint64_t lsb = lsbValue->asInt();
                uint64_t datasize = opcode == InsertSignedBitfieldInZero32 ? 32 : 64;

                if (amount1 >= datasize)
                    return false;

                uint64_t width = datasize - amount1;
                uint64_t resultDataSize = 0;
                if (!WTF::safeAdd(lsb, width, resultDataSize) || amount1 != amount2 || !width || resultDataSize > datasize)
                    return false;

                append(opcode, tmp(srcValue), imm(lsbValue), imm(width), tmp(m_value));
                return true;
            };

            if (tryAppendSBFIZ())
                return;

            if (right->isInt32(1)) {
                appendBinOp<Add32, Add64, AddDouble, AddFloat, Commutative>(left, left);
                return;
            }

            appendShift<Lshift32, Lshift64>(left, right);
            return;
        }

        case SShr: {
            Value* left = m_value->child(0);
            Value* right = m_value->child(1);

            auto tryAppendSBFX = [&] () -> bool {
                Air::Opcode opcode = opcodeForType(ExtractSignedBitfield32, ExtractSignedBitfield64, m_value->type());
                if (!isValidForm(opcode, Arg::Tmp, Arg::Imm, Arg::Imm, Arg::Tmp))
                    return false;
                if (left->opcode() != Shl)
                    return false;
                if (!imm(right) || right->asInt() < 0)
                    return false;

                uint64_t datasize = opcode == ExtractSignedBitfield32 ? 32 : 64;
                uint64_t amount = right->asInt();
                if (amount >= datasize)
                    return false;
                uint64_t width = datasize - amount;
                ASSERT(width);

                Value* srcValue = nullptr;
                uint64_t lsb = 0;

                // SBFX Pattern: ((src >> lsb) << amount) >> amount
                // Where: amount = datasize - width
                if (left->child(0)->opcode() == ZShr || left->child(0)->opcode() == SShr) {
                    Value* amount1Value = left->child(1);
                    Value* lsbValue = left->child(0)->child(1);
                    if (!imm(amount1Value) || !imm(lsbValue))
                        return false;
                    if (amount1Value->asInt() < 0 || lsbValue->asInt() < 0)
                        return false;
                    if (static_cast<uint64_t>(amount1Value->asInt()) != amount)
                        return false;
                    srcValue = left->child(0)->child(0);
                    lsb = lsbValue->asInt();
                } else {
                    // SBFX Pattern (non-canonical): (src << leftAmt) >> rightAmt
                    // Where: rightAmt > leftAmt, lsb = rightAmt - leftAmt, width = datasize - rightAmt
                    Value* leftAmtValue = left->child(1);
                    if (!imm(leftAmtValue) || leftAmtValue->asInt() < 0)
                        return false;
                    uint64_t leftAmt = leftAmtValue->asInt();
                    if (amount <= leftAmt)
                        return false;
                    srcValue = left->child(0);
                    lsb = amount - leftAmt;
                    ASSERT(lsb);
                }

                if (m_locked.contains(srcValue))
                    return false;

                uint64_t resultDataSize = 0;
                if (!WTF::safeAdd(lsb, width, resultDataSize) || resultDataSize > datasize)
                    return false;

                append(opcode, tmp(srcValue), imm(lsb), imm(width), tmp(m_value));
                return true;
            };

            if (tryAppendSBFX())
                return;

            auto tryAppendMultiplySignExtend32 = [&] () -> bool {
                if (m_value->type() != Int32)
                    return false;

                if (!isValidForm(MultiplySignExtend32, Arg::Tmp, Arg::Tmp, Arg::Tmp))
                    return false;

                if (left->opcode() != MulHigh)
                    return false;

                if (!canBeInternal(left))
                    return false;

                if (!imm(right))
                    return false;

                if (right->asInt() < 0)
                    return false;

                int64_t shiftAmount = 0;
                if (!WTF::safeAdd<int64_t>(right->asInt(), 32, shiftAmount) || shiftAmount >= 64)
                    return false;

                Tmp beforeShift = m_code.newTmp(GP);
                append(MultiplySignExtend32, tmp(left->child(0)), tmp(left->child(1)), beforeShift);
                append(Rshift64, beforeShift, imm(shiftAmount), tmp(m_value));
                commitInternal(left);
                return true;
            };

            if (tryAppendMultiplySignExtend32())
                return;

            appendShift<Rshift32, Rshift64>(left, right);
            return;
        }

        case ZShr: {
            Value* left = m_value->child(0);
            Value* right = m_value->child(1);

            auto tryAppendMultiplyZeroExtend32 = [&] () -> bool {
                if (m_value->type() != Int32)
                    return false;

                if (!isValidForm(MultiplyZeroExtend32, Arg::Tmp, Arg::Tmp, Arg::Tmp))
                    return false;

                if (left->opcode() != UMulHigh)
                    return false;

                if (!canBeInternal(left))
                    return false;

                if (!imm(right))
                    return false;

                if (right->asInt() < 0)
                    return false;

                int64_t shiftAmount = 0;
                if (!WTF::safeAdd<int64_t>(right->asInt(), 32, shiftAmount) || shiftAmount >= 64)
                    return false;

                Tmp beforeShift = m_code.newTmp(GP);
                append(MultiplyZeroExtend32, tmp(left->child(0)), tmp(left->child(1)), beforeShift);
                append(Urshift64, beforeShift, imm(shiftAmount), tmp(m_value));
                commitInternal(left);
                return true;
            };

            if (tryAppendMultiplyZeroExtend32())
                return;

            appendShift<Urshift32, Urshift64>(left, right);
            return;
        }

        case RotR: {
            appendShift<RotateRight32, RotateRight64>(m_value->child(0), m_value->child(1));
            return;
        }

        case RotL: {
            appendShift<RotateLeft32, RotateLeft64>(m_value->child(0), m_value->child(1));
            return;
        }

        case Clz: {
            appendUnOp<CountLeadingZeros32, CountLeadingZeros64>(m_value->child(0));
            return;
        }

        case PopCount: {
            Air::Opcode opcode = opcodeForType(CountPopulation32, CountPopulation64, m_value->type());
            if (isValidForm(opcode, Arg::Tmp, Arg::Tmp, Arg::Tmp)) {
                append(opcode, tmp(m_value->child(0)), tmp(m_value), m_code.newTmp(FP));
                return;
            }
            appendUnOp<CountPopulation32, CountPopulation64>(m_value->child(0));
            return;
        }

        case Abs: {
            RELEASE_ASSERT_WITH_MESSAGE(!isX86(), "Abs is not supported natively on x86. It must be replaced before generation.");
            appendUnOp<Air::Oops, Air::Oops, AbsDouble, AbsFloat>(m_value->child(0));
            return;
        }

        case Ceil: {
            appendUnOp<Air::Oops, Air::Oops, CeilDouble, CeilFloat>(m_value->child(0));
            return;
        }

        case Floor: {
            appendUnOp<Air::Oops, Air::Oops, FloorDouble, FloorFloat>(m_value->child(0));
            return;
        }

        case FTrunc: {
            appendUnOp<Air::Oops, Air::Oops, TruncDouble, TruncFloat>(m_value->child(0));
            return;
        }

        case Sqrt: {
            appendUnOp<Air::Oops, Air::Oops, SqrtDouble, SqrtFloat>(m_value->child(0));
            return;
        }

        case BitwiseCast: {
            appendUnOp<Move32ToFloat, Move64ToDouble, MoveDoubleTo64, MoveFloatTo32>(m_value->child(0));
            return;
        }

        case Store: {
            // PreIndex Canonical Form:
            //     address = Add(base, Offset)              --->    Move %base %address
            //     memory = Store(value, base, Offset)              MoveWithIncrement %value (%address, prefix(offset))
            // PostIndex Canonical Form:
            //     address = Add(base, Offset)              --->    Move %base %address
            //     memory = Store(value, base, 0)                   MoveWithIncrement %value (%address, postfix(offset))
            auto tryAppendIncrementAddress = [&] () -> bool {
                MemoryValue* memory = m_value->as<MemoryValue>();
                Value* value = memory->child(0);
                Air::Opcode opcode = tryOpcodeForType(MoveWithIncrement32, MoveWithIncrement64, value->type());
                if (!isValidForm(opcode, Arg::PreIndex, Arg::Tmp) || !m_index)
                    return false;
                Value* address = m_block->at(m_index - 1);
                if (address->opcode() != Add || address->type() != Int64 || m_locked.contains(address) || address == value)
                    return false;

                Value* base1 = address->child(0);
                Value* base2 = memory->child(1);
                if (base1 != base2 || !address->child(1)->hasIntPtr())
                    return false;
                intptr_t offset = address->child(1)->asIntPtr();
                Value::OffsetType smallOffset = static_cast<Value::OffsetType>(offset);
                if (smallOffset != offset || !Arg::isValidIncrementIndexForm(smallOffset))
                    return false;

                Arg incrementArg = Arg();
                if (memory->offset()) {
                    if (smallOffset == memory->offset())
                        incrementArg = Arg::preIndex(tmp(address), smallOffset);
                } else
                    incrementArg = Arg::postIndex(tmp(address), smallOffset);

                if (incrementArg) {
                    append(relaxedMoveForType(address->type()), tmp(base1), tmp(address));
                    append(opcode, tmp(value), incrementArg);
                    // Since `MoveWithIncrement` increments `address` by `offset` internally,
                    // I think we should `commitInternal(address)` in case other pattern
                    // matching optimization related to `address` might happen. If so, we
                    // might compute `Add(base, offset)` internally twice.
                    commitInternal(address);
                    return true;
                }
                return false;
            };

            if (tryAppendIncrementAddress())
                return;

            Value* valueToStore = m_value->child(0);
            if (canBeInternal(valueToStore)) {
                bool matched = false;
                switch (valueToStore->opcode()) {
                case Add:
                    matched = tryAppendStoreBinOp<Add32, Add64, Commutative>(
                        valueToStore->child(0), valueToStore->child(1));
                    break;
                case Sub:
                    if (valueToStore->child(0)->isInt(0)) {
                        matched = tryAppendStoreUnOp<Neg32, Neg64>(valueToStore->child(1));
                        break;
                    }
                    matched = tryAppendStoreBinOp<Sub32, Sub64>(
                        valueToStore->child(0), valueToStore->child(1));
                    break;
                case BitAnd:
                    matched = tryAppendStoreBinOp<And32, And64, Commutative>(
                        valueToStore->child(0), valueToStore->child(1));
                    break;
                case BitXor:
                    if (valueToStore->child(1)->isInt(-1)) {
                        matched = tryAppendStoreUnOp<Not32, Not64>(valueToStore->child(0));
                        break;
                    }
                    matched = tryAppendStoreBinOp<Xor32, Xor64, Commutative>(
                        valueToStore->child(0), valueToStore->child(1));
                    break;
                default:
                    break;
                }
                if (matched) {
                    commitInternal(valueToStore);
                    return;
                }
            }

            appendStore(m_value, addr(m_value));
            return;
        }

        case B3::Store8: {
            Value* valueToStore = m_value->child(0);
            if (canBeInternal(valueToStore)) {
                bool matched = false;
                switch (valueToStore->opcode()) {
                case Add:
                    matched = tryAppendStoreBinOp<Add8, Air::Oops, Commutative>(
                        valueToStore->child(0), valueToStore->child(1));
                    break;
                default:
                    break;
                }
                if (matched) {
                    commitInternal(valueToStore);
                    return;
                }
            }
            appendStore(m_value, addr(m_value));
            return;
        }

        case B3::Store16: {
            Value* valueToStore = m_value->child(0);
            if (canBeInternal(valueToStore)) {
                bool matched = false;
                switch (valueToStore->opcode()) {
                case Add:
                    matched = tryAppendStoreBinOp<Add16, Air::Oops, Commutative>(
                        valueToStore->child(0), valueToStore->child(1));
                    break;
                default:
                    break;
                }
                if (matched) {
                    commitInternal(valueToStore);
                    return;
                }
            }
            appendStore(m_value, addr(m_value));
            return;
        }

        case WasmAddress: {
            WasmAddressValue* address = m_value->as<WasmAddressValue>();

            if constexpr (isARM64()) {
                Value* index = m_value->child(0);
                if (canBeInternal(index)) {
                    // Maybe, the ideal approach is to introduce a decorator (Index@EXT) to the Air operand
                    // to provide an extension opportunity for the specific form under the Air opcode.
                    if (isMergeableValue(index, ZExt32)) {
                        append(AddZeroExtend64, Arg(address->pinnedGPR()), tmp(index->child(0)), tmp(address));
                        commitInternal(index);
                        return;
                    }

                    if (isMergeableValue(index, SExt32)) {
                        append(AddSignExtend64, Arg(address->pinnedGPR()), tmp(index->child(0)), tmp(address));
                        commitInternal(index);
                        return;
                    }
                }
            }

            append(Add64, Arg(address->pinnedGPR()), tmp(m_value->child(0)), tmp(address));
            return;
        }

        case MemoryMove:
        case MemoryFill8:
        case MemoryFill16:
        case MemoryFill32:
        case MemoryFill64:
        case MemoryFill128: {
            // They should be lowered already.
            RELEASE_ASSERT_NOT_REACHED();
            return;
        }

        case B3::VectorExtractLane: {
            SIMDValue* value = m_value->as<SIMDValue>();
            auto lane = value->simdLane();
            auto signMode = value->signMode();
            if (value->immediate() == 0 && (lane == SIMDLane::f32x4 || lane == SIMDLane::f64x2)) {
                ASSERT(tmp(m_value->child(0)) == tmp(m_value));
                return;
            }
            append(GET_SIGNED_SIMD_OPCODE(lane, signMode, Air::VectorExtractLane), Arg::imm(value->immediate()), tmp(value->child(0)), tmp(value));
            return;
        }

        case B3::VectorReplaceLane: {
            SIMDValue* value = m_value->as<SIMDValue>();
            auto lane = value->simdLane();
            if (!value->immediate() && value->child(0)->isV128(vectorAllZeros()) && (lane == SIMDLane::f32x4 || lane == SIMDLane::f64x2)) {
                Air::Opcode loadZeroOpcode = lane == SIMDLane::f32x4 ? Air::VectorLoad32Zero : Air::VectorLoad64Zero;
                ArgPromise addr = loadPromise(value->child(1));
                if (addr && isValidForm(loadZeroOpcode, addr.kind(), Arg::Tmp)) {
                    if (canBeInternal(value->child(0)))
                        commitInternal(value->child(0));
                    append(addr.inst(loadZeroOpcode, value, addr.consume(*this), tmp(value)));
                    return;
                }
            }
            auto replacementScalar = tmp(value->child(1));
            Tmp result = tmp(value);
            append(Air::MoveVector, tmp(value->child(0)), result);
            append(GET_SIMD_OPCODE(lane, Air::VectorReplaceLane), Arg::imm(value->immediate()), replacementScalar, result);
            return;
        }

        case B3::VectorDupElement: {
            SIMDValue* value = m_value->as<SIMDValue>();
            auto lane = value->simdLane();
            append(GET_SIMD_OPCODE(lane, Air::VectorDupElement), Arg::imm(value->immediate()), tmp(value->child(0)), tmp(value));
            return;
        }

        case B3::VectorMulByElement: {
            ASSERT(isARM64());
            SIMDValue* value = m_value->as<SIMDValue>();
            auto lane = value->simdLane();
            Air::Opcode op;
            switch (lane) {
            case SIMDLane::f32x4:
                op = VectorMulByElementFloat32;
                break;
            case SIMDLane::f64x2:
                op = VectorMulByElementFloat64;
                break;
            default:
                RELEASE_ASSERT_NOT_REACHED();
            }
            append(op, tmp(value->child(0)), tmp(value->child(1)), Arg::imm(value->immediate()), tmp(value));
            return;
        }

        case B3::VectorSplat: {
            SIMDValue* value = m_value->as<SIMDValue>();
            SIMDLane lane = value->simdLane();

            auto tryLoadSplat = [&](Air::Opcode fusedOpcode, B3::Opcode loadOpcode, Width width) {
                auto* loadValue = value->child(0);
                if (auto* memoryValue = loadValue->as<MemoryValue>(); !memoryValue || memoryValue->accessWidth() != width)
                    return false;

                ArgPromise addr = loadPromise(loadValue, loadOpcode, AddrRequestMode::PreferSimpleAddr);
                if (isValidForm(fusedOpcode, addr.kind(), Arg::Tmp)) {
                    append(addr.inst(fusedOpcode, value, addr.consume(*this), tmp(value)));
                    return true;
                }
                if (isValidForm(fusedOpcode, addr.kind(), Arg::Tmp, Arg::Tmp)) {
                    append(addr.inst(fusedOpcode, value, addr.consume(*this), tmp(value), m_code.newTmp(FP)));
                    return true;
                }

                return false;
            };

            switch (lane) {
            case SIMDLane::i8x16: {
                Air::Opcode fusedOpcode = Air::VectorLoad8Splat;
                if (tryLoadSplat(fusedOpcode, Load8Z, Width8))
                    return;
                if (tryLoadSplat(fusedOpcode, Load8S, Width8))
                    return;
                break;
            }
            case SIMDLane::i16x8: {
                Air::Opcode fusedOpcode = Air::VectorLoad16Splat;
                if (tryLoadSplat(fusedOpcode, Load16Z, Width16))
                    return;
                if (tryLoadSplat(fusedOpcode, Load16S, Width16))
                    return;
                break;
            }
            case SIMDLane::i32x4:
            case SIMDLane::f32x4: {
                Air::Opcode fusedOpcode = Air::VectorLoad32Splat;
                if (tryLoadSplat(fusedOpcode, Load, Width32))
                    return;
                break;
            }
            case SIMDLane::i64x2:
            case SIMDLane::f64x2: {
                Air::Opcode fusedOpcode = Air::VectorLoad64Splat;
                if (tryLoadSplat(fusedOpcode, Load, Width64))
                    return;
                break;
            }
            default:
                RELEASE_ASSERT_NOT_REACHED();
            }

            append(GET_SIMD_OPCODE(lane, Air::VectorSplat), tmp(value->child(0)), tmp(value));
            return;
        }

        case B3::VectorShr:
        case B3::VectorShl: {
            SIMDValue* value = m_value->as<SIMDValue>();
            SIMDLane lane = value->simdLane();

            int32_t mask = (elementByteSize(lane) * CHAR_BIT) - 1;

            if constexpr (isARM64()) {
                auto v = tmp(value->child(0));

                if (value->child(1)->hasInt32()) {
                    int32_t shiftImm = value->child(1)->asInt32() & mask;
                    if (!shiftImm) {
                        append(Air::MoveVector, v, tmp(value));
                        return;
                    }
                    if (value->opcode() == VectorShl)
                        append(VectorShl8, Arg::simdInfo(value->simdInfo()), v, Arg::imm(shiftImm), tmp(value));
                    else
                        append(value->signMode() == SIMDSignMode::Signed ? VectorSshr8 : VectorUshr8, Arg::simdInfo(value->simdInfo()), v, Arg::imm(shiftImm), tmp(value));
                    return;
                }

                auto shift = tmp(value->child(1));
                Tmp shiftAmount = m_code.newTmp(B3::GP);
                Tmp shiftVector = m_code.newTmp(B3::FP);

                append(And32, Arg::bitImm(mask), shift, shiftAmount);
                if (value->opcode() == VectorShr)
                    append(Neg32, shiftAmount);
                append(VectorSplatInt8, shiftAmount, shiftVector);
                append(value->signMode() == SIMDSignMode::Signed ? VectorSshl : VectorUshl, Arg::simdInfo(value->simdInfo()), v, shiftVector, tmp(value));
                return;
            }

            if constexpr (isX86()) {
                auto v = tmp(value->child(0));
                auto shift = tmp(value->child(1));

                Tmp shiftAmount = m_code.newTmp(B3::GP);
                Tmp shiftVector = m_code.newTmp(B3::FP);

                append(Move, shift, shiftAmount);
                append(And32, Arg::imm(mask), shiftAmount);
                if (value->opcode() == VectorShr && value->signMode() == SIMDSignMode::Signed && value->simdLane() == SIMDLane::i64x2) {
                    // x86 has no SIMD 64-bit signed right shift instruction, so we scalarize it here.
                    Tmp lower = m_code.newTmp(B3::GP);
                    Tmp upper = m_code.newTmp(B3::GP);
                    Tmp result = tmp(value);

                    append(Move, shiftAmount, m_ecx);
                    append(VectorExtractLaneInt64, Arg::imm(0), v, lower);
                    append(VectorExtractLaneInt64, Arg::imm(1), v, upper);
                    append(Rshift64, m_ecx, lower);
                    append(Rshift64, m_ecx, upper);
                    append(VectorSplatInt64, lower, result);
                    append(VectorReplaceLaneInt64, Arg::imm(1), upper, result);
                    return;
                }

                // Unlike ARM, x86 expects the shift provided as a *scalar*, stored in the lower 64 bits of a vector register.
                // So, we don't need to splat the shift amount like we do on ARM.
                append(Move64ToDouble, shiftAmount, shiftVector);

                // 8-bit shifts are pretty involved to implement on Intel, so they get their own instruction type with extra temps.
                if (value->opcode() == VectorShl && value->simdLane() == SIMDLane::i8x16) {
                    append(VectorUshl8, v, shiftVector, tmp(value), m_code.newTmp(B3::FP), m_code.newTmp(B3::FP));
                    return;
                }
                if (value->opcode() == VectorShr && value->simdLane() == SIMDLane::i8x16) {
                    append(value->signMode() == SIMDSignMode::Signed ? VectorSshr8 : VectorUshr8, v, shiftVector, tmp(value), m_code.newTmp(B3::FP), m_code.newTmp(B3::FP));
                    return;
                }

                if (value->opcode() == VectorShl)
                    append(VectorUshl, Arg::simdInfo(value->simdInfo()), v, shiftVector, tmp(value));
                else
                    append(value->signMode() == SIMDSignMode::Signed ? VectorSshr : VectorUshr, Arg::simdInfo(value->simdInfo()), v, shiftVector, tmp(value));
                return;
            }

            RELEASE_ASSERT_NOT_REACHED();
        }

        case B3::VectorEqual:
            emitSIMDCompare(Air::Arg::relCond(MacroAssembler::Equal), Air::Arg::doubleCond(MacroAssembler::DoubleEqualAndOrdered));
            return;
        case B3::VectorNotEqual:
            emitSIMDCompare(Air::Arg::relCond(MacroAssembler::NotEqual), Air::Arg::doubleCond(MacroAssembler::DoubleNotEqualOrUnordered));
            return;
        case B3::VectorLessThan:
            emitSIMDCompare(Air::Arg::relCond(MacroAssembler::LessThan), Air::Arg::doubleCond(MacroAssembler::DoubleLessThanAndOrdered));
            return;
        case B3::VectorLessThanOrEqual:
            emitSIMDCompare(Air::Arg::relCond(MacroAssembler::LessThanOrEqual), Air::Arg::doubleCond(MacroAssembler::DoubleLessThanOrEqualAndOrdered));
            return;
        case B3::VectorBelow:
            emitSIMDCompare(Air::Arg::relCond(MacroAssembler::Below));
            return;
        case B3::VectorBelowOrEqual:
            emitSIMDCompare(Air::Arg::relCond(MacroAssembler::BelowOrEqual));
            return;
        case B3::VectorGreaterThan:
            emitSIMDCompare(Air::Arg::relCond(MacroAssembler::GreaterThan), Air::Arg::doubleCond(MacroAssembler::DoubleGreaterThanAndOrdered));
            return;
        case B3::VectorGreaterThanOrEqual:
            emitSIMDCompare(Air::Arg::relCond(MacroAssembler::GreaterThanOrEqual), Air::Arg::doubleCond(MacroAssembler::DoubleGreaterThanOrEqualAndOrdered));
            return;
        case B3::VectorAbove:
            emitSIMDCompare(Air::Arg::relCond(MacroAssembler::Above));
            return;
        case B3::VectorAboveOrEqual:
            emitSIMDCompare(Air::Arg::relCond(MacroAssembler::AboveOrEqual));
            return;
        case B3::VectorAdd:
            if (isARM64()) {
                auto* outerValue = m_value->as<SIMDValue>();
                SIMDLane outerLane = outerValue->simdLane();
                if (outerLane == SIMDLane::i32x4 && tryEmitSumOfDotProducts())
                    return;

                // Try to fuse integer multiply-accumulate patterns into UMLAL/SMLAL
                // and UMLAL2/SMLAL2. These compute `Vd = Vd + (Vn * Vm) widened` on
                // the low (UMLAL/SMLAL) or upper (UMLAL2/SMLAL2) half of each input,
                // with the accumulator forwarded inside the multiplier pipeline, so
                // strictly at least as fast as UMULL/UMULL2 + ADD. We match:
                //
                //   A) VectorAdd(acc, M)                      -> 1 widening MAC
                //   B) VectorAdd(acc, VectorAdd(M, M))        -> 2 widening MACs (same operands)
                //   C) VectorAdd(acc, VectorAdd(M1, M2))      -> 2 widening MACs (distinct muls)
                //
                // where each M is VectorMulLow or VectorMulHigh with
                // signMode in {Signed, Unsigned} and `simdLane` matching the outer
                // VectorAdd's lane. Output lane must be one of i16x8 / i32x4 / i64x2
                // (i8x16 has no widening MLAL form). In case C the two operands can
                // mix Low and High freely. This is the quantized-matmul pattern
                // where a 16-byte load is consumed as extmul_low + extmul_high.
                if (outerLane == SIMDLane::i16x8 || outerLane == SIMDLane::i32x4 || outerLane == SIMDLane::i64x2) {
                    enum class MulKind : uint8_t { Low, High };

                    auto fusableMul = [&](Value* v) -> std::pair<SIMDValue*, MulKind> {
                        if (v->opcode() != B3::VectorMulLow && v->opcode() != B3::VectorMulHigh)
                            return { nullptr, MulKind::Low };
                        SIMDValue* s = v->as<SIMDValue>();
                        if (s->simdLane() != outerLane)
                            return { nullptr, MulKind::Low };
                        if (s->signMode() != SIMDSignMode::Unsigned && s->signMode() != SIMDSignMode::Signed)
                            return { nullptr, MulKind::Low };
                        MulKind kind = v->opcode() == B3::VectorMulHigh ? MulKind::High : MulKind::Low;
                        return { s, kind };
                    };

                    auto emitMulAdd = [&](SIMDValue* mul, MulKind kind, Tmp result) {
                        Air::Opcode op = kind == MulKind::High ? Air::VectorMulAddHigh : Air::VectorMulAddLow;
                        append(op, Arg::simdInfo(mul->simdInfo()), tmp(mul->child(0)), tmp(mul->child(1)), result);
                    };

                    auto tryMatchMulAccumulate = [&](Value* mulSide, Value* accumulator) -> bool {
                        if (!canBeInternal(mulSide))
                            return false;

                        // Case A: direct MulLow/MulHigh on one side.
                        auto [directMul, directKind] = fusableMul(mulSide);
                        if (directMul) {
                            commitInternal(mulSide);
                            auto result = tmp(m_value);
                            append(Air::MoveVector, tmp(accumulator), result);
                            emitMulAdd(directMul, directKind, result);
                            return true;
                        }

                        // Cases B & C: mulSide is an inner VectorAdd combining either two copies of one Mul or two distinct Muls.
                        if (mulSide->opcode() != B3::VectorAdd)
                            return false;
                        if (mulSide->as<SIMDValue>()->simdLane() != outerLane)
                            return false;

                        auto* p = mulSide->child(0);
                        auto* q = mulSide->child(1);

                        // Case B: p and q are the same Mul node (from shl-by-1 strength reduction). M has exactly 2 uses (both here).
                        if (p == q) {
                            auto [mulSimd, kind] = fusableMul(p);
                            if (!mulSimd)
                                return false;
                            if (m_useCounts.numUses(p) != 2 || m_valueToTmp[p])
                                return false;
                            commitInternal(mulSide);
                            commitInternal(p);
                            auto result = tmp(m_value);
                            append(Air::MoveVector, tmp(accumulator), result);
                            emitMulAdd(mulSimd, kind, result);
                            emitMulAdd(mulSimd, kind, result);
                            return true;
                        }

                        // Case C: p and q are distinct, both fusable Muls. Each side may independently be Low or High.
                        auto [pSimd, pKind] = fusableMul(p);
                        auto [qSimd, qKind] = fusableMul(q);
                        if (pSimd && qSimd && canBeInternal(p) && canBeInternal(q)) {
                            commitInternal(mulSide);
                            commitInternal(p);
                            commitInternal(q);
                            auto result = tmp(m_value);
                            append(Air::MoveVector, tmp(accumulator), result);
                            emitMulAdd(pSimd, pKind, result);
                            emitMulAdd(qSimd, qKind, result);
                            return true;
                        }

                        return false;
                    };

                    auto* left = m_value->child(0);
                    auto* right = m_value->child(1);
                    if (tryMatchMulAccumulate(left, right) || tryMatchMulAccumulate(right, left))
                        return;
                }
            }

            emitSIMDBinaryOp(Air::VectorAdd);
            return;
        case B3::VectorSub:
            emitSIMDBinaryOp(Air::VectorSub);
            return;
        case B3::VectorAddSat:
            emitSIMDBinaryOp(Air::VectorAddSat);
            return;
        case B3::VectorSubSat:
            emitSIMDBinaryOp(Air::VectorSubSat);
            return;
        case B3::VectorMul: {
            SIMDValue* value = m_value->as<SIMDValue>();
            if (value->simdLane() == SIMDLane::i64x2) {
                emitVectorMulInt64(value);
                return;
            }
            emitSIMDBinaryOp(Air::VectorMul);
            return;
        }
        case B3::VectorMulHigh:
            emitSIMDBinaryOp(Air::VectorMulHigh);
            return;
        case B3::VectorMulLow:
            emitSIMDBinaryOp(Air::VectorMulLow);
            return;
        case B3::VectorDotProduct:
            emitSIMDMonomorphicBinaryOp(Air::VectorDotProduct);
            return;
        case B3::VectorDiv:
            emitSIMDBinaryOp(Air::VectorDiv);
            return;
        case B3::VectorMin: {
            SIMDValue* value = m_value->as<SIMDValue>();
            if (isX86() && scalarTypeIsFloatingPoint(value->simdLane())) {
                emitVectorMinX86(value);
                return;
            }
            emitSIMDBinaryOp(Air::VectorMin);
            return;
        }
        case B3::VectorMax: {
            SIMDValue* value = m_value->as<SIMDValue>();
            if (isX86() && scalarTypeIsFloatingPoint(value->simdLane())) {
                emitVectorMaxX86(value);
                return;
            }
            emitSIMDBinaryOp(Air::VectorMax);
            return;
        }
        case B3::VectorPmin:
            emitSIMDBinaryOp(Air::VectorPmin);
            return;
        case B3::VectorPmax:
            emitSIMDBinaryOp(Air::VectorPmax);
            return;
        case B3::VectorNarrow:
            emitSIMDBinaryOp(Air::VectorNarrow);
            return;
        case B3::VectorAnd:
            emitSIMDBinaryOp(Air::VectorAnd);
            return;
        case B3::VectorAndnot:
            emitSIMDBinaryOp(Air::VectorAndnot);
            return;
        case B3::VectorOr: {
#if CPU(ARM64)
            // Match XAR (XOR-and-rotate-right) for i64x2: VectorOr of a left shift and an unsigned
            // right shift of the same x = VectorXor(a, b), with constant amounts summing to 64,
            // becomes XAR(a, b, rotateRight). Strength reduction turns a left shift by 1 into
            // VectorAdd(x, x), so that counts as a left shift too.
            if (m_procedure.policy().supportsSHA3()) {
                Value* left = m_value->child(0);
                Value* right = m_value->child(1);

                auto tryMatchXAR = [&]() -> bool {
                    struct ShiftInfo {
                        Value* shiftedValue { nullptr };
                        int8_t amount { 0 }; // positive = left shift, negative = right shift
                    };

                    auto extractShift = [&](Value* v) -> std::optional<ShiftInfo> {
                        // Vector shifts use the shift amount modulo the lane width.
                        if (v->opcode() == B3::VectorShl && v->as<SIMDValue>()->simdLane() == SIMDLane::i64x2 && v->child(1)->hasInt32())
                            return ShiftInfo { v->child(0), static_cast<int8_t>(v->child(1)->asInt32() & 63) };

                        if (v->opcode() == B3::VectorShr && v->as<SIMDValue>()->simdLane() == SIMDLane::i64x2 && v->as<SIMDValue>()->signMode() == SIMDSignMode::Unsigned && v->child(1)->hasInt32())
                            return ShiftInfo { v->child(0), static_cast<int8_t>(-(v->child(1)->asInt32() & 63)) };

                        // We lowered left-shift by 1 to VectorAdd(x, x)
                        if (v->opcode() == B3::VectorAdd && v->as<SIMDValue>()->simdLane() == SIMDLane::i64x2
                            && v->child(0) == v->child(1)) {
                            return ShiftInfo { v->child(0), 1 };
                        }

                        return std::nullopt;
                    };

                    auto leftInfo = extractShift(left);
                    auto rightInfo = extractShift(right);
                    if (!leftInfo || !rightInfo)
                        return false;

                    // Both shifts must operate on the same value.
                    if (leftInfo->shiftedValue != rightInfo->shiftedValue)
                        return false;
                    Value* shiftedValue = leftInfo->shiftedValue;

                    int8_t leftAmount = leftInfo->amount;
                    int8_t rightAmount = rightInfo->amount;

                    // For a rotate-right by n: one shift is positive (64-n), the other is negative (-n).
                    // Try both orderings since VectorOr is commutative.
                    int32_t rotateRight = 0;
                    if (rightAmount < 0 && leftAmount > 0) {
                        rotateRight = -rightAmount;
                        if (rotateRight < 1 || rotateRight > 63 || leftAmount != 64 - rotateRight)
                            return false;
                    } else if (leftAmount < 0 && rightAmount > 0) {
                        rotateRight = -leftAmount;
                        if (rotateRight < 1 || rotateRight > 63 || rightAmount != 64 - rotateRight)
                            return false;
                    } else
                        return false;

                    // Both ops must be foldable (single-use).
                    if (!canBeInternal(left) || !canBeInternal(right))
                        return false;

                    // Check if the shifted value is VectorXor(a, b) that we can fold.
                    // The XOR's use count depends on how the shifts reference it:
                    // - VectorShl/VectorShr(xor, const) adds 1 use
                    // - VectorAdd(xor, xor) adds 2 uses (both children reference xor)
                    unsigned expectedXorUses = 0;
                    expectedXorUses += (left->opcode() == B3::VectorAdd) ? 2 : 1;
                    expectedXorUses += (right->opcode() == B3::VectorAdd) ? 2 : 1;

                    if (shiftedValue->opcode() == B3::VectorXor
                        && m_useCounts.numUses(shiftedValue) == expectedXorUses
                        && !m_valueToTmp[shiftedValue]) {
                        commitInternal(left);
                        commitInternal(right);
                        commitInternal(shiftedValue);
                        append(Air::VectorXorRotateRight64, tmp(shiftedValue->child(0)), tmp(shiftedValue->child(1)), Arg::imm(rotateRight), tmp(m_value));
                        return true;
                    }

                    return false;
                };

                if (tryMatchXAR())
                    return;
            }
#endif
            emitSIMDBinaryOp(Air::VectorOr);
            return;
        }
        case B3::VectorXor: {
#if CPU(ARM64)
            // VectorXor(VectorXor(a, b), c) -> EOR3(a, b, c)
            // VectorXor(a, VectorXor(b, c)) -> EOR3(b, c, a)
            if (m_procedure.policy().supportsSHA3()) {
                for (unsigned childIdx = 0; childIdx < 2; ++childIdx) {
                    Value* inner = m_value->child(childIdx);
                    Value* other = m_value->child(1 - childIdx);
                    if (inner->opcode() == B3::VectorXor && canBeInternal(inner)) {
                        commitInternal(inner);
                        append(Air::VectorXor3, tmp(inner->child(0)), tmp(inner->child(1)), tmp(other), tmp(m_value));
                        return;
                    }
                }
            }
#endif
            emitSIMDBinaryOp(Air::VectorXor);
            return;
        }
        case B3::VectorUnzipEven:
            emitSIMDBinaryOp(Air::VectorUnzipEven);
            return;
        case B3::VectorUnzipOdd:
            emitSIMDBinaryOp(Air::VectorUnzipOdd);
            return;
        case B3::VectorZipLower:
            emitSIMDBinaryOp(Air::VectorZipLower);
            return;
        case B3::VectorZipHigher:
            emitSIMDBinaryOp(Air::VectorZipHigher);
            return;
        case B3::VectorTransposeEven:
            emitSIMDBinaryOp(Air::VectorTransposeEven);
            return;
        case B3::VectorTransposeOdd:
            emitSIMDBinaryOp(Air::VectorTransposeOdd);
            return;
        case B3::VectorReverse: {
            SIMDValue* value = m_value->as<SIMDValue>();
            unsigned groupSize = value->immediate();
            append(Air::VectorReverse, Arg::simdInfo(value->simdInfo()), Arg::imm(groupSize), tmp(value->child(0)), tmp(value));
            return;
        }
        case B3::VectorExtractPair: {
            SIMDValue* value = m_value->as<SIMDValue>();
            SIMDInfo info { SIMDLane::i8x16, SIMDSignMode::None };
            append(Air::VectorExtractPair, Arg::simdInfo(info), Arg::imm(value->immediate()), tmp(value->child(0)), tmp(value->child(1)), tmp(value));
            return;
        }
        case B3::VectorNot:
            emitSIMDUnaryOp(Air::VectorNot);
            return;
        case B3::VectorAbs: {
            SIMDValue* value = m_value->as<SIMDValue>();
            if (isX86()) {
                if (value->simdLane() == SIMDLane::i64x2) {
                    append(VectorAbsInt64, tmp(value->child(0)), tmp(value), m_code.newTmp(B3::FP));
                    return;
                }
                if (scalarTypeIsFloatingPoint(value->simdLane())) {
                    emitVectorAbsFloatX86(value);
                    return;
                }
            }
            emitSIMDUnaryOp(Air::VectorAbs);
            return;
        }
        case B3::VectorNeg:
            emitSIMDUnaryOp(Air::VectorNeg);
            return;
        case B3::VectorPopcnt:
            emitSIMDUnaryOp(Air::VectorPopcnt);
            return;
        case B3::VectorCeil:
            emitSIMDUnaryOp(Air::VectorCeil);
            return;
        case B3::VectorFloor:
            emitSIMDUnaryOp(Air::VectorFloor);
            return;
        case B3::VectorTrunc:
            emitSIMDUnaryOp(Air::VectorTrunc);
            return;
        case B3::VectorTruncSat:
        case B3::VectorRelaxedTruncSat:
            if (isX86()) {
                SIMDValue* value = m_value->as<SIMDValue>();
                Tmp v = tmp(value->child(0));
                Tmp result = tmp(value);

                switch (value->simdLane()) {
                case SIMDLane::f64x2:
                    if (value->signMode() == SIMDSignMode::Signed)
                        append(VectorTruncSatSignedFloat64, v, result, m_code.newTmp(B3::GP), m_code.newTmp(B3::FP));
                    else
                        append(VectorTruncSatUnsignedFloat64, v, result, m_code.newTmp(B3::GP), m_code.newTmp(B3::FP));
                    return;
                case SIMDLane::f32x4:
                    if (value->signMode() == SIMDSignMode::Signed)
                        append(Air::VectorTruncSat, Arg::simdInfo(value->simdInfo()), v, result, m_code.newTmp(B3::GP), m_code.newTmp(B3::FP), m_code.newTmp(B3::FP));
                    else if (value->opcode() == B3::VectorRelaxedTruncSat)
                        append(VectorRelaxedTruncUnsignedFloat32, v, result, m_code.newTmp(B3::GP), m_code.newTmp(B3::FP), m_code.newTmp(B3::FP));
                    else
                        append(VectorTruncSatUnsignedFloat32, v, result, m_code.newTmp(B3::GP), m_code.newTmp(B3::FP), m_code.newTmp(B3::FP));
                    return;
                default:
                    RELEASE_ASSERT_NOT_REACHED();
                }
            }
            emitSIMDUnaryOp(Air::VectorTruncSat);
            return;
        case B3::VectorConvert:
            if (isX86() && m_value->as<SIMDValue>()->signMode() == SIMDSignMode::Unsigned) {
                SIMDValue* value = m_value->as<SIMDValue>();
                append(VectorConvertUnsigned, tmp(value->child(0)), tmp(value), m_code.newTmp(B3::FP));
                return;
            }
            emitSIMDUnaryOp(Air::VectorConvert);
            return;
        case B3::VectorConvertLow:
            if (isX86()) {
                SIMDValue* value = m_value->as<SIMDValue>();
                if (value->signMode() == SIMDSignMode::Signed)
                    append(VectorConvertLowSignedInt32, tmp(value->child(0)), tmp(value));
                else
                    append(VectorConvertLowUnsignedInt32, tmp(value->child(0)), tmp(value), m_code.newTmp(B3::GP), m_code.newTmp(B3::FP));
                return;
            }
            emitSIMDUnaryOp(Air::VectorConvertLow);
            return;
        case B3::VectorNearest:
            emitSIMDUnaryOp(Air::VectorNearest);
            return;
        case B3::VectorSqrt:
            emitSIMDUnaryOp(Air::VectorSqrt);
            return;
        case B3::VectorExtendLow:
            emitSIMDUnaryOp(Air::VectorExtendLow);
            return;
        case B3::VectorExtendHigh:
            emitSIMDUnaryOp(Air::VectorExtendHigh);
            return;
        case B3::VectorPromote:
            emitSIMDUnaryOp(Air::VectorPromote);
            return;
        case B3::VectorDemote:
            emitSIMDUnaryOp(Air::VectorDemote);
            return;
        case B3::VectorAnyTrue:
            if (isARM64()) {
                emitVectorAnyTrueARM64(m_value->as<SIMDValue>());
                return;
            }
            emitSIMDMonomorphicUnaryOp(Air::VectorAnyTrue);
            return;
        case B3::VectorAllTrue:
            if (isARM64()) {
                emitVectorAllTrueARM64(m_value->as<SIMDValue>());
                return;
            }
            emitSIMDUnaryOp(Air::VectorAllTrue);
            return;
        case B3::VectorAvgRound:
            emitSIMDBinaryOp(Air::VectorAvgRound);
            return;
        case B3::VectorBitmask:
            if (isARM64()) {
                emitVectorBitmaskARM64(m_value->as<SIMDValue>());
                return;
            }
            emitSIMDUnaryOp(Air::VectorBitmask);
            return;
        case B3::VectorBitwiseSelect:
        case B3::VectorRelaxedLaneSelect: {
            SIMDValue* value = m_value->as<SIMDValue>();
            auto resultTmp = tmp(value);
            append(MoveVector, tmp(value->child(2)), resultTmp);
            if (isX86()) {
                // Intel has no bitwise-select instruction; expand it into and/andnot/or. The
                // blend mask is carried in the destination Tmp, matching the ARM64 op's contract.
                Tmp lhs = tmp(value->child(0));
                Tmp rhs = tmp(value->child(1));
                Tmp scratch = m_code.newTmp(FP);
                append(Air::VectorAnd, Arg::simdInfo({ SIMDLane::v128, SIMDSignMode::None }), lhs, resultTmp, scratch);
                append(Air::VectorAndnot, Arg::simdInfo({ SIMDLane::v128, SIMDSignMode::None }), rhs, resultTmp, resultTmp);
                append(Air::VectorOr, Arg::simdInfo({ SIMDLane::v128, SIMDSignMode::None }), scratch, resultTmp, resultTmp);
                return;
            }
            append(Air::VectorBitwiseSelect, tmp(value->child(0)), tmp(value->child(1)), resultTmp);
            return;
        }
        case B3::VectorExtaddPairwise:
            if (isX86()) {
                SIMDValue* value = m_value->as<SIMDValue>();
                if (value->simdLane() == SIMDLane::i16x8 && value->signMode() == SIMDSignMode::Unsigned)
                    append(VectorExtaddPairwiseUnsignedInt16, tmp(value->child(0)), tmp(value), m_code.newTmp(B3::FP));
                else
                    append(Air::VectorExtaddPairwise, Arg::simdInfo(value->simdInfo()), tmp(value->child(0)), tmp(value), m_code.newTmp(B3::GP), m_code.newTmp(B3::FP));
                return;
            }
            emitSIMDUnaryOp(Air::VectorExtaddPairwise);
            return;
        case B3::VectorMulSat:
            if constexpr (isX86()) {
                SIMDValue* value = m_value->as<SIMDValue>();
                append(Air::VectorMulSat, tmp(value->child(0)), tmp(value->child(1)), tmp(value), m_code.newTmp(GP), m_code.newTmp(FP));
                return;
            }
            emitSIMDMonomorphicBinaryOp(Air::VectorMulSat);
            return;
        case B3::VectorSwizzle: {
            if (m_value->numChildren() == 2) {
                emitSIMDMonomorphicBinaryOp(Air::VectorSwizzle);
                return;
            }

            ASSERT(isARM64());
            ASSERT(m_value->numChildren() == 3);
#if CPU(ARM64)
            // The tbl instruction requires these values to be adjacent.
            Tmp a(ARM64Registers::q30);
            Tmp b(ARM64Registers::q31);
#else
            Tmp a;
            Tmp b;
#endif
            append(Air::MoveVector, tmp(m_value->child(0)), a);
            append(Air::MoveVector, tmp(m_value->child(1)), b);
            append(Air::VectorSwizzle2, a, b, tmp(m_value->child(2)), tmp(m_value));
            return;
        }

        case B3::VectorRelaxedSwizzle:
            emitSIMDMonomorphicBinaryOp(Air::VectorSwizzle);
            return;

        case B3::VectorRelaxedMAdd: {
            SIMDValue* value = m_value->as<SIMDValue>();
            append(Air::VectorFusedMulAdd, Arg::simdInfo(value->simdInfo()), tmp(m_value->child(0)), tmp(m_value->child(1)), tmp(m_value->child(2)), tmp(m_value), m_code.newTmp(FP));
            return;
        }

        case B3::VectorRelaxedNMAdd: {
            SIMDValue* value = m_value->as<SIMDValue>();
            append(Air::VectorFusedNegMulAdd, Arg::simdInfo(value->simdInfo()), tmp(m_value->child(0)), tmp(m_value->child(1)), tmp(m_value->child(2)), tmp(m_value), m_code.newTmp(FP));
            return;
        }

        case B3::VectorRelaxedMin: {
            SIMDValue* value = m_value->as<SIMDValue>();
            append(Air::VectorRelaxedMin, Arg::simdInfo(value->simdInfo()), tmp(m_value->child(0)), tmp(m_value->child(1)), tmp(m_value));
            return;
        }

        case B3::VectorRelaxedMax: {
            SIMDValue* value = m_value->as<SIMDValue>();
            append(Air::VectorRelaxedMax, Arg::simdInfo(value->simdInfo()), tmp(m_value->child(0)), tmp(m_value->child(1)), tmp(m_value));
            return;
        }

        case B3::VectorRelaxedQ15Mulr:
            emitSIMDMonomorphicBinaryOp(Air::VectorRelaxedQ15Mulr);
            return;

        case B3::VectorRelaxedDotI8x16I7x16:
            append(Air::VectorRelaxedDotI8x16I7x16, tmp(m_value->child(0)), tmp(m_value->child(1)), tmp(m_value), m_code.newTmp(FP));
            return;

        case B3::VectorRelaxedDotI8x16I7x16Add:
            append(Air::VectorRelaxedDotI8x16I7x16Add, tmp(m_value->child(0)), tmp(m_value->child(1)), tmp(m_value->child(2)), tmp(m_value), m_code.newTmp(FP), m_code.newTmp(FP));
            return;

        case Fence: {
            FenceValue* fence = m_value->as<FenceValue>();
            if (!fence->write && !fence->read)
                return;
            if (!fence->write) {
                // A fence that reads but does not write is for protecting motion of stores.
                append(StoreFence);
                return;
            }
            if (!fence->read) {
                // A fence that writes but does not read is for protecting motion of loads.
                append(LoadFence);
                return;
            }
            append(MemoryFence);
            return;
        }

        case Trunc: {
            ASSERT(tmp(m_value->child(0)) == tmp(m_value));
            return;
        }

        case SExt8: {
            appendUnOp<SignExtend8To32, Air::Oops>(m_value->child(0));
            return;
        }

        case SExt16: {
            appendUnOp<SignExtend16To32, Air::Oops>(m_value->child(0));
            return;
        }

        case SExt8To64: {
            appendUnOp<SignExtend8To64, Air::Oops>(m_value->child(0));
            return;
        }

        case SExt16To64: {
            appendUnOp<SignExtend16To64, Air::Oops>(m_value->child(0));
            return;
        }

        case ZExt32: {
            Value* lowWord = m_value->child(0);
            // A load that traps has to read all of its bytes.
            if (m_procedure.policy().selection.extendsInstructionSelection && lowWord->opcode() == Trunc && lowWord->child(0)->type() == Int64 && !lowWord->child(0)->traps() && canBeInternal(lowWord)) {
                ArgPromise address = loadPromise(lowWord->child(0));
                if (isValidForm(Move32, address.kind(), Arg::Tmp) && address.peek().isValidForm(Move32, Width32)) {
                    commitInternal(lowWord);
                    append(address.inst(Move32, m_value, address.consume(*this), tmp(m_value)));
                    return;
                }
            }
            appendUnOp<Move32, Air::Oops>(lowWord);
            return;
        }

        case SExt32: {
            appendUnOp<SignExtend32To64, Air::Oops>(m_value->child(0));
            return;
        }

        case FloatToDouble: {
            appendUnOp<Air::Oops, Air::Oops, Air::Oops, ConvertFloatToDouble>(m_value->child(0));
            return;
        }

        case DoubleToFloat: {
            appendUnOp<Air::Oops, Air::Oops, ConvertDoubleToFloat>(m_value->child(0));
            return;
        }

        case ArgumentReg: {
            if (m_valueToTmp[m_value].isReg())
                return;
            Reg reg = m_value->as<ArgumentRegValue>()->argumentReg();
            bool isZeroExtended = m_procedure.policy().air.registers.zeroExtended.contains(reg, IgnoreVectors);
            m_prologue.append(Inst(isZeroExtended ? Move32 : moveForType(m_value->type()), m_value, Tmp(reg), tmp(m_value)));
            return;
        }

        case Const32:
        case Const64: {
            if (imm(m_value))
                append(Move, imm(m_value), tmp(m_value));
            else
                append(Move, Arg::bigImm(m_value->asInt()), tmp(m_value));
            return;
        }

        case ConstDouble: {
            append(MoveDouble, Arg::fpImm64(std::bit_cast<uint64_t>(m_value->asDouble())), tmp(m_value));
            return;
        }

        case ConstFloat: {
            uint32_t imm = std::bit_cast<uint32_t>(m_value->asFloat());

            if (Arg::isValidFPImm32Form(imm)) {
                append(MoveFloat, Arg::fpImm32(imm), tmp(m_value));
                return;
            }

            auto scratch = m_code.newTmp(GP);
            if (Arg::isValidImmForm(imm))
                append(Move, Arg::imm(imm), scratch);
            else
                append(Move, Arg::bigImm(imm), scratch);
            append(Move32ToFloat, scratch, tmp(m_value));
            return;
        }

        case Const128: {
            // We expect that the moveConstants() phase has run, and any constant vector referenced from stackmaps get fused.
            auto v128 = m_value->asV128();
            append(MoveVector, Arg::fpImm128(v128), tmp(m_value));
            return;
        }

        case BottomTuple: {
            forEachImmOrTmp(m_value, [&] (Arg tmp, Type type, unsigned) {
                switch (type.kind()) {
                case Void:
                case Tuple:
                    RELEASE_ASSERT_NOT_REACHED();
                    break;
                case Int32:
                case Int64:
                    ASSERT(Arg::isValidImmForm(0));
                    append(Move, imm(static_cast<int64_t>(0)), tmp.tmp());
                    break;
                case Float:
                    append(MoveFloat, Arg::fpImm32(0), tmp.tmp());
                    break;
                case Double:
                    append(MoveDouble, Arg::fpImm64(0), tmp.tmp());
                    break;
                case V128:
                    append(MoveVector, Arg::fpImm128(v128_t { }), tmp.tmp());
                    break;
                }
            });
            return;
        }

        case FramePointer: {
            ASSERT(tmp(m_value) == Tmp(GPRInfo::callFrameRegister));
            return;
        }

        case SlotBase: {
            append(
                pointerType() == Int64 ? Lea64 : Lea32,
                Arg::stack(m_value->as<SlotBaseValue>()->slot()),
                tmp(m_value));
            return;
        }

        case Equal:
        case NotEqual: {
            // FIXME: Teach this to match patterns that arise from subwidth CAS. The CAS's result has to
            // be either zero- or sign-extended, and the value it's compared to should also be zero- or
            // sign-extended in a matching way. It's not super clear that this is very profitable.
            // https://bugs.webkit.org/show_bug.cgi?id=169250
            if (m_value->child(0)->opcode() == AtomicStrongCAS
                && m_value->child(0)->as<AtomicValue>()->isCanonicalWidth()
                && m_value->child(0)->child(0) == m_value->child(1)
                && canBeInternal(m_value->child(0))
                && !crossesInterference(m_value->child(0))) {
                ASSERT(!m_locked.contains(m_value->child(0)->child(1)));
                ASSERT(!m_locked.contains(m_value->child(1)));

                commitInternal(m_value->child(0));
                appendCAS(m_value->child(0), m_value->opcode() == NotEqual);
                return;
            }

#if CPU(ARM64)
            if (m_value->child(1)->isInt(0) && tryAppendXorOrChainCompare(m_value->child(0))) {
                append(Air::SetOnFlags, Arg::relCond(m_value->opcode() == Equal ? MacroAssembler::Equal : MacroAssembler::NotEqual), tmp(m_value));
                return;
            }
#endif

            m_insts.last().append(createCompare(m_value));
            return;
        }
            
        case LessThan:
        case GreaterThan:
        case LessEqual:
        case GreaterEqual:
        case Above:
        case Below:
        case AboveEqual:
        case BelowEqual:
        case EqualOrUnordered: {
            m_insts.last().append(createCompare(m_value));
            return;
        }

        case Select: {
            if (m_value->type().isVector()) {
                // Conditional moves aren't available for vectors on currently
                // supported architectures, so we lower vector Select to a
                // branching construct.

                auto ifTrueBlock = newBlock();
                Air::BasicBlock* beginBlock;
                Air::BasicBlock* doneBlock;
                splitBlock(beginBlock, doneBlock);

                append(Air::MoveVector, tmp(m_value->child(2)), tmp(m_value));
                append(createBranch(m_value->child(0)));
                beginBlock->setSuccessors(ifTrueBlock, doneBlock);

                ifTrueBlock->append(Air::MoveVector, m_value, tmp(m_value->child(1)), tmp(m_value));
                ifTrueBlock->append(Air::Jump, m_value);
                ifTrueBlock->setSuccessors(doneBlock);
                return;
            }

            if (tryAppendSelectOfIncrementedValue())
                return;
            if (tryAppendSelectAsMinOrMax())
                return;

            MoveConditionallyConfig config;
            if (m_value->type().isInt()) {
                config.moveConditionally32 = MoveConditionally32;
                config.moveConditionally64 = MoveConditionally64;
                config.moveConditionallyTest32 = MoveConditionallyTest32;
                config.moveConditionallyTest64 = MoveConditionallyTest64;
                config.moveConditionallyDouble = MoveConditionallyDouble;
                config.moveConditionallyFloat = MoveConditionallyFloat;
                config.moveConditionallyDoubleWithZero = MoveConditionallyDoubleWithZero;
                config.moveConditionallyFloatWithZero = MoveConditionallyFloatWithZero;
            } else {
                // FIXME: it's not obvious that these are particularly efficient.
                // https://bugs.webkit.org/show_bug.cgi?id=169251
                config.moveConditionally32 = MoveDoubleConditionally32;
                config.moveConditionally64 = MoveDoubleConditionally64;
                config.moveConditionallyTest32 = MoveDoubleConditionallyTest32;
                config.moveConditionallyTest64 = MoveDoubleConditionallyTest64;
                config.moveConditionallyDouble = MoveDoubleConditionallyDouble;
                config.moveConditionallyFloat = MoveDoubleConditionallyFloat;
                config.moveConditionallyDoubleWithZero = MoveDoubleConditionallyDoubleWithZero;
                config.moveConditionallyFloatWithZero = MoveDoubleConditionallyFloatWithZero;
            }
            
            m_insts.last().append(createSelect(config));
            return;
        }

        case IToD: {
            auto tryAppendUToD = [&](Value* value) {
                if (!isValidForm(ConvertUInt32ToDouble, Arg::Tmp, Arg::Tmp))
                    return false;

                if (value->child(0)->type() != Int64)
                    return false;

                if (value->child(0)->opcode() != ZExt32)
                    return false;

                if (!canBeInternal(m_value->child(0)))
                    return false;

                append(ConvertUInt32ToDouble, tmp(value->child(0)->child(0)), tmp(value));
                commitInternal(m_value->child(0));
                return true;
            };

            if (tryAppendUToD(m_value))
                return;

            appendUnOp<ConvertInt32ToDouble, ConvertInt64ToDouble>(m_value->child(0));
            return;
        }

        case IToF: {
            auto tryAppendUToF = [&](Value* value) {
                if (!isValidForm(ConvertUInt32ToFloat, Arg::Tmp, Arg::Tmp))
                    return false;

                if (value->child(0)->type() != Int64)
                    return false;

                if (value->child(0)->opcode() != ZExt32)
                    return false;

                if (!canBeInternal(m_value->child(0)))
                    return false;

                append(ConvertUInt32ToFloat, tmp(value->child(0)->child(0)), tmp(value));
                commitInternal(m_value->child(0));
                return true;
            };

            if (tryAppendUToF(m_value))
                return;

            appendUnOp<ConvertInt32ToFloat, ConvertInt64ToFloat>(m_value->child(0));
            return;
        }

        case B3::CCall: {
            CCallValue* cCall = m_value->as<CCallValue>();
            bool deferToAfterRegAlloc = m_isRare && m_code.optLevel() >= 2;
            if (deferToAfterRegAlloc) {
                m_procedure.setUsesColdCCall(true);

                Vector<Arg, 8> args;
                args.append(Arg::special(m_code.cCallSpecial()));

                // We have a ton of flexibility regarding the callee argument, but currently, we don't
                // use it yet. It gets weird for reasons:
                // 1) We probably will never take advantage of this. We don't have C calls to locations
                //    loaded from addresses. We have JS calls like that, but those use Patchpoints.
                // 2) On X86_64 we still don't support call with BaseIndex.
                // 3) On non-X86, we don't natively support any kind of loading from address.
                // 4) We don't have an isValidForm() for the CCallSpecial so we have no smart way to
                //    decide.
                // FIXME: https://bugs.webkit.org/show_bug.cgi?id=151052
                args.append(tmp(cCall->child(0)));

                if (cCall->type() != Void) {
                    forEachImmOrTmp(cCall, [&](Arg arg, Type, unsigned) {
                        args.append(arg.tmp());
                    });
                }

                for (unsigned i = 1; i < cCall->numChildren(); ++i)
                    args.append(immOrTmp(cCall->child(i)));

                append(Inst(Air::ColdCCall, cCall, WTF::move(args)));
                return;
            }

            // Expand the call in place: marshal the arguments into their calling-convention
            // destinations, emit the call, then move the results out of the return registers.
            Vector<Arg> destinations = computeCCallingConvention(m_code, cCall);
            unsigned resultCount = cCallResultCount(m_code, cCall);

            Vector<Arg, 2> resultDsts;
            if (cCall->type() != Void) {
                forEachImmOrTmp(cCall, [&](Arg arg, Type, unsigned) {
                    resultDsts.append(arg.tmp());
                });
            }

            Vector<ShufflePair, 16> shufflePairs;
            bool hasRegisterSource = false;
            unsigned destinationIndex = 1;
            for (unsigned i = 1; i < cCall->numChildren(); ++i) {
                Value* child = cCall->child(i);
                Arg src = immOrTmp(child);
                Width width = cCallArgumentRegisterWidth(child->type());
                for (unsigned j = 0, len = cCallArgumentRegisterCount(child->type()); j < len; ++j) {
                    ShufflePair pair(src, destinations[destinationIndex++], width);
                    hasRegisterSource |= pair.src().isReg();
                    shufflePairs.append(pair);
                }
            }

            // At selection time every argument source is either an immediate or a fresh virtual
            // Tmp, never a physical register, so hasRegisterSource is effectively always false and
            // we take the efficient direct-lowering path. The createShuffle branch is kept only to
            // honor the general shuffle contract.
            if (hasRegisterSource) [[unlikely]] {
                m_procedure.setUsesShuffle(true);
                append(createShuffle(cCall, shufflePairs.span()));
            } else {
                // If none of the inputs are registers, then we can efficiently lower this
                // shuffle before register allocation. First we lower all of the moves to
                // memory, in the hopes that this is the last use of the operands. This
                // avoids creating interference between argument registers and arguments
                // that don't go into argument registers.
                for (const ShufflePair& pair : shufflePairs) {
                    if (pair.dst().isMemory())
                        m_insts.last().appendVector(pair.insts(m_code, cCall));
                }

                // Fill the argument registers by starting with the first one. This avoids
                // creating interference between things passed to low-numbered argument
                // registers and high-numbered argument registers. The assumption here is
                // that lower-numbered argument registers are more likely to be
                // incidentally clobbered.
                for (const ShufflePair& pair : shufflePairs) {
                    if (!pair.dst().isMemory())
                        m_insts.last().appendVector(pair.insts(m_code, cCall));
                }
            }

            // Indicate that we're using our original callee argument.
            destinations[0] = tmp(cCall->child(0));

            // Save where the original instruction put its result.
            Arg resultDst0 = resultCount >= 1 ? resultDsts[0] : Arg();
            Arg resultDst1 = resultCount >= 2 ? resultDsts[1] : Arg();

            append(buildCCall(m_code, cCall, destinations));

            switch (cCall->type().kind()) {
            case Void:
                break;
            case Tuple:
                append(Move, cCallResult(m_code, cCall, 0), resultDst0);
                append(Move, cCallResult(m_code, cCall, 1), resultDst1);
                break;
            case Float:
                append(MoveFloat, cCallResult(m_code, cCall, 0), resultDst0);
                break;
            case Double:
                append(MoveDouble, cCallResult(m_code, cCall, 0), resultDst0);
                break;
            case Int32: {
                Tmp result = cCallResult(m_code, cCall, 0);
                // RegisterPolicy::zeroExtended does not speak of C functions, which leave anything in the upper half.
                if (m_procedure.policy().air.registers.zeroExtended.contains(result.reg(), IgnoreVectors)) {
                    Tmp wide = m_code.newTmp(GP);
                    append(Move, result, wide);
                    result = wide;
                }
                append(Move32, result, resultDst0);
                break;
            }
            case Int64:
                append(Move, cCallResult(m_code, cCall, 0), resultDst0);
                break;
            case V128:
                append(MoveVector, cCallResult(m_code, cCall, 0), resultDst0);
                break;
            }
            return;
        }

        case Patchpoint: {
            PatchpointValue* patchpointValue = m_value->as<PatchpointValue>();
            ensureSpecial(m_patchpointSpecial);
            
            Vector<Arg, 8> args;
            args.append(Arg::special(m_patchpointSpecial));

            Vector<Inst, 2> after;
            auto generateResultOperand = [&] (Type type, ValueRep rep, Tmp tmp) {
                switch (rep.kind()) {
                case ValueRep::WarmAny:
                case ValueRep::ColdAny:
                case ValueRep::LateColdAny:
                case ValueRep::SomeRegister:
                case ValueRep::SomeEarlyRegister:
                case ValueRep::SomeLateRegister:
                    args.append(tmp);
                    return;
                case ValueRep::Register: {
                    Tmp reg = Tmp(rep.reg());
                    args.append(reg);
                    bool isZeroExtended = type == Int32 && m_procedure.policy().air.registers.zeroExtended.contains(rep.reg(), IgnoreVectors);
                    after.append(Inst(isZeroExtended ? Move32 : relaxedMoveForType(type), m_value, reg, tmp));
                    return;
                }
                case ValueRep::StackArgument: {
                    Arg arg = Arg::callArg(rep.offsetFromSP());
                    args.append(arg);
                    after.append(Inst(moveForType(type), m_value, arg, tmp));
                    return;
                }
                default:
                    RELEASE_ASSERT_NOT_REACHED();
                    return;
                }
            };

            if (patchpointValue->type() != Void) {
                forEachImmOrTmp(patchpointValue, [&] (Arg arg, Type type, unsigned index) {
                    generateResultOperand(type, patchpointValue->resultConstraints[index], arg.tmp());
                });
            }

            fillStackmap(args, patchpointValue, 0);
            for (auto& constraint : patchpointValue->resultConstraints) {
                if (constraint.isReg())
                    patchpointValue->lateClobbered().remove(constraint.reg());
            }

            for (unsigned i = patchpointValue->numGPScratchRegisters; i--;)
                args.append(m_code.newTmp(GP));
            for (unsigned i = patchpointValue->numFPScratchRegisters; i--;)
                args.append(m_code.newTmp(FP));

            appendPatch(patchpointValue, WTF::move(args));
            m_insts.last().appendVector(WTF::move(after));
            return;
        }

        case Extract: {
            Value* tupleValue = m_value->child(0);
            unsigned index = m_value->as<ExtractValue>()->index();

            const auto& tmps = tmpsForTuple(tupleValue);
            append(relaxedMoveForType(m_value->type()), tmps[index], tmp(m_value));
            return;
        }

        case CheckAdd:
        case CheckSub:
        case CheckMul: {
            CheckValue* checkValue = m_value->as<CheckValue>();

            Value* left = checkValue->child(0);
            Value* right = checkValue->child(1);

            Tmp result = tmp(m_value);

            // Handle checked negation.
            if (checkValue->opcode() == CheckSub && left->isInt(0)) {
                append(Move, tmp(right), result);

                Air::Opcode opcode =
                    opcodeForType(BranchNeg32, BranchNeg64, checkValue->type());
                CheckSpecial* special = ensureCheckSpecial(opcode, 2);

                Vector<Arg, 8> args;
                args.append(Arg::special(special));
                args.append(Arg::resCond(MacroAssembler::Overflow));
                args.append(result);

                fillStackmap(args, checkValue, 2);

                appendPatch(checkValue, WTF::move(args));
                return;
            }

            Air::Opcode opcode = Air::Oops;
            Commutativity commutativity = NotCommutative;
            StackmapSpecial::RoleMode stackmapRole = StackmapSpecial::SameAsRep;
            switch (m_value->opcode()) {
            case CheckAdd:
                opcode = opcodeForType(BranchAdd32, BranchAdd64, m_value->type());
                stackmapRole = StackmapSpecial::ForceLateUseUnlessRecoverable;
                commutativity = Commutative;
                break;
            case CheckSub:
                opcode = opcodeForType(BranchSub32, BranchSub64, m_value->type());
                break;
            case CheckMul:
                opcode = opcodeForType(BranchMul32, BranchMul64, checkValue->type());
                stackmapRole = StackmapSpecial::ForceLateUse;
                break;
            default:
                RELEASE_ASSERT_NOT_REACHED();
                break;
            }

            // FIXME: It would be great to fuse Loads into these. We currently don't do it because the
            // rule for stackmaps is that all addresses are just stack addresses. Maybe we could relax
            // this rule here.
            // https://bugs.webkit.org/show_bug.cgi?id=151228

            Vector<Arg, 2> sources;
            if (imm(right) && isValidForm(opcode, Arg::ResCond, Arg::Tmp, Arg::Imm, Arg::Tmp)) {
                sources.append(tmp(left));
                sources.append(imm(right));
            } else if (imm(right) && isValidForm(opcode, Arg::ResCond, Arg::Imm, Arg::Tmp)) {
                sources.append(imm(right));
                append(Move, tmp(left), result);
            } else if (isValidForm(opcode, Arg::ResCond, Arg::Tmp, Arg::Tmp, Arg::Tmp)) {
                sources.append(tmp(left));
                sources.append(tmp(right));
            }  else if (isValidForm(opcode, Arg::ResCond, Arg::Tmp, Arg::Tmp)) {
                if (commutativity == Commutative && preferRightForResult(left, right)) {
                    sources.append(tmp(left));
                    append(Move, tmp(right), result);
                } else {
                    sources.append(tmp(right));
                    append(Move, tmp(left), result);
                }
            } else if (isValidForm(opcode, Arg::ResCond, Arg::Tmp, Arg::Tmp, Arg::Tmp, Arg::Tmp)) {
                sources.append(tmp(left));
                sources.append(tmp(right));
                sources.append(m_code.newTmp(m_value->resultBank()));
            }

            // There is a really hilarious case that arises when we do BranchAdd32(%x, %x). We won't emit
            // such code, but the coalescing in our register allocator also does copy propagation, so
            // although we emit:
            //
            //     Move %tmp1, %tmp2
            //     BranchAdd32 %tmp1, %tmp2
            //
            // The register allocator may turn this into:
            //
            //     BranchAdd32 %rax, %rax
            //
            // Currently we handle this by ensuring that even this kind of addition can be undone. We can
            // undo it by using the carry flag. It's tempting to get rid of that code and just "fix" this
            // here by forcing LateUse on the stackmap. If we did that unconditionally, we'd lose a lot of
            // performance. So it's tempting to do it only if left == right. But that creates an awkward
            // constraint on Air: it means that Air would not be allowed to do any copy propagation.
            // Notice that the %rax,%rax situation happened after Air copy-propagated the Move we are
            // emitting. We know that copy-propagating over that Move causes add-to-self. But what if we
            // emit something like a Move - or even do other kinds of copy-propagation on tmp's -
            // somewhere else in this code. The add-to-self situation may only emerge after some other Air
            // optimizations remove other Move's or identity-like operations. That's why we don't use
            // LateUse here to take care of add-to-self.
            
            CheckSpecial* special = ensureCheckSpecial(opcode, 2 + sources.size(), stackmapRole);
            
            Vector<Arg, 8> args;
            args.append(Arg::special(special));

            args.append(Arg::resCond(MacroAssembler::Overflow));

            args.appendVector(sources);
            args.append(result);

            fillStackmap(args, checkValue, 2);

            appendPatch(checkValue, WTF::move(args));
            return;
        }

        case Check: {
            Inst branch = createBranch(m_value->child(0));

            CheckSpecial* special = ensureCheckSpecial(branch);

            CheckValue* checkValue = m_value->as<CheckValue>();

            Vector<Arg, 8> args;
            args.append(Arg::special(special));
            for (const Arg& arg : branch.args())
                args.append(arg);

            fillStackmap(args, checkValue, 1);

            appendPatch(checkValue, WTF::move(args));
            return;
        }

        case B3::WasmBoundsCheck: {
            WasmBoundsCheckValue* value = m_value->as<WasmBoundsCheckValue>();

            Value* ptr = value->child(0);
            Tmp pointer = tmp(ptr);

            Arg ptrPlusImm = m_code.newTmp(GP);
            append(Inst(moveForType(ptr->type()), value, pointer, ptrPlusImm));
            if (value->offset()) {
                if (imm(value->offset()))
                    append(Add64, imm(value->offset()), ptrPlusImm);
                else {
                    Arg bigImm = m_code.newTmp(GP);
                    append(Move, Arg::bigImm(value->offset()), bigImm);
                    append(Add64, bigImm, ptrPlusImm);
                }
            }

            Arg limit;
            switch (value->boundsType()) {
            case WasmBoundsCheckValue::Type::Pinned:
                limit = Arg(value->bounds().pinnedSize);
                break;

            case WasmBoundsCheckValue::Type::Maximum:
                limit = m_code.newTmp(GP);
                if (imm(value->bounds().maximum))
                    append(Move, imm(value->bounds().maximum), limit);
                else
                    append(Move, Arg::bigImm(value->bounds().maximum), limit);
                break;
            }

            // The overflow check (3-arg form) compares ptrPlusImm against the original
            // pointer Tmp with a 64-bit branch. For Int32 pointers (memory32), Move32
            // above already zero-extends and ZExt32(ptr) + offset cannot overflow 64 bits,
            // so the check is unnecessary — and unsafe, since the Int32 pointer Tmp's upper
            // bits are undefined and a Branch64 against it may spuriously fire.
            if (value->offset() && ptr->type() == Int64)
                append(Inst(Air::WasmBoundsCheck, value, ptrPlusImm, limit, pointer));
            else
                append(Inst(Air::WasmBoundsCheck, value, ptrPlusImm, limit));
            return;
        }

        case Upsilon: {
            Value* value = m_value->child(0);
            Value* phi = m_value->as<UpsilonValue>()->phi();
            if (value->type().isNumeric()) {
                Arg source = immOrTmpOrZeroReg(value);
                if (m_phisKeptZeroExtended.contains(phi) && (source.isZeroReg() || (source.isTmp() && mayHaveUpperHalf(value)))) {
                    append(Move32, source, m_phiToTmp[phi]);
                    return;
                }
                moveToTmp(relaxedMoveForType(value->type()), source, m_phiToTmp[phi]);
                return;
            }

            const Vector<Type>& tuple = m_procedure.tupleForType(value->type());
            const auto& valueTmps = tmpsForTuple(value);
            const auto& phiTmps = m_tuplePhiToTmps.find(phi)->value;
            ASSERT(valueTmps.size() == phiTmps.size());
            for (unsigned i = 0; i < valueTmps.size(); ++i)
                append(relaxedMoveForType(tuple[i]), valueTmps[i], phiTmps[i]);
            return;
        }

        case Phi: {
            // Snapshot the value of the Phi. It may change under us because you could do:
            // a = Phi()
            // Upsilon(@x, ^a)
            // @a => this should get the value of the Phi before the Upsilon, i.e. not @x.

            if (m_value->type().isNumeric()) {
                append(relaxedMoveForType(m_value->type()), m_phiToTmp[m_value], tmp(m_value));
                return;
            }

            const Vector<Type>& tuple = m_procedure.tupleForType(m_value->type());
            const auto& valueTmps = tmpsForTuple(m_value);
            const auto& phiTmps = m_tuplePhiToTmps.find(m_value)->value;
            ASSERT(valueTmps.size() == phiTmps.size());
            for (unsigned i = 0; i < valueTmps.size(); ++i)
                append(relaxedMoveForType(tuple[i]), phiTmps[i], valueTmps[i]);
            return;
        }

        case Set:
        case Get:
            RELEASE_ASSERT_NOT_REACHED();
            return;

        case Branch: {
            if (canBeInternal(m_value->child(0))) {
                if (tryAppendBranchOnInt32OverflowInMemory())
                    return;
                if (tryAppendBranchOnCarryInMemory())
                    return;
                if (tryAppendBranchOnInt32Overflow())
                    return;
#if CPU(ARM64)
                if (tryEmitConditionalCompareChain(m_value))
                    return;
                if (tryEmitXorOrChainBranch(m_value))
                    return;
#endif

                Value* branchChild = m_value->child(0);

                switch (branchChild->opcode()) {
                case BitAnd: {
                    Value* andValue = branchChild->child(0);
                    Value* andMask = branchChild->child(1);
                    Air::Opcode opcode = opcodeForType(BranchTestBit32, BranchTestBit64, andValue->type());

                    Value* testValue = nullptr;
                    Value* bitOffset = nullptr;
                    Value* internalNode = nullptr;
                    Value* negationNode = nullptr;
                    bool inverted = false;

                    // if (~(val >> x)&1)
                    if (andMask->isInt(1)
                        && andValue->opcode() == BitXor && (andValue->child(1)->isInt32(-1) || andValue->child(1)->isInt64(-1l))
                        && (andValue->child(0)->opcode() == SShr || andValue->child(0)->opcode() == ZShr)) {

                        negationNode = andValue;
                        testValue = andValue->child(0)->child(0);
                        bitOffset = andValue->child(0)->child(1);
                        internalNode = andValue->child(0);
                        inverted = !inverted;
                    }

                    // Turn if ((val >> x)&1) -> Bt val x
                    if (andMask->isInt(1) && (andValue->opcode() == SShr || andValue->opcode() == ZShr)) {
                        testValue = andValue->child(0);
                        bitOffset = andValue->child(1);
                        internalNode = andValue;
                    }

                    // Turn if (val & (1<<x)) -> Bt val x
                    if ((andMask->opcode() == Shl) && andMask->child(0)->isInt(1)) {
                        testValue = andValue;
                        bitOffset = andMask->child(1);
                        internalNode = andMask;
                    }

                    // if (~val & (1<<x)) or if ((~val >> x)&1)
                    if (!negationNode && testValue && testValue->opcode() == BitXor && (testValue->child(1)->isInt32(-1) || testValue->child(1)->isInt64(-1l))) {
                        negationNode = testValue;
                        testValue = testValue->child(0);
                        inverted = !inverted;
                    }

                    if (testValue && bitOffset) {
                        for (auto& basePromise : Vector<ArgPromise>::from(loadPromise(testValue), tmpPromise(testValue))) {
                            bool hasLoad = basePromise.kind() != Arg::Tmp;
                            bool canMakeInternal = (hasLoad ? canBeInternal(testValue) : !m_locked.contains(testValue))
                                && (!negationNode || canBeInternal(negationNode))
                                && (!internalNode || canBeInternal(internalNode));

                            if (basePromise && canMakeInternal) {
                                if (bitOffset->hasInt() && isValidForm(opcode, Arg::ResCond, basePromise.kind(), Arg::Imm)) {
                                    commitInternal(branchChild);
                                    commitInternal(internalNode);
                                    if (hasLoad)
                                        commitInternal(testValue);
                                    commitInternal(negationNode);
                                    append(basePromise.inst(opcode, m_value, Arg::resCond(MacroAssembler::NonZero).inverted(inverted), basePromise.consume(*this), Arg::imm(bitOffset->asInt())));
                                    return;
                                }

                                if (!m_locked.contains(bitOffset) && isValidForm(opcode, Arg::ResCond, basePromise.kind(), Arg::Tmp)) {
                                    commitInternal(branchChild);
                                    commitInternal(internalNode);
                                    if (hasLoad)
                                        commitInternal(testValue);
                                    commitInternal(negationNode);
                                    append(basePromise.inst(opcode, m_value, Arg::resCond(MacroAssembler::NonZero).inverted(inverted), basePromise.consume(*this), tmp(bitOffset)));
                                    return;
                                }
                            }
                        }
                    }
                    break;
                }
                case B3::VectorAnyTrue:
                case B3::VectorAllTrue:
                    if (isARM64()) {
                        commitInternal(branchChild);
                        SIMDValue* vectorTest = branchChild->as<SIMDValue>();
                        Tmp bits = branchChild->opcode() == B3::VectorAnyTrue ? emitVectorAnyTrueBitsARM64(vectorTest) : emitVectorAllTrueBitsARM64(vectorTest);
                        append(BranchTest32, Arg::resCond(MacroAssembler::NonZero), bits, bits);
                        return;
                    }
                    break;
                case AtomicWeakCAS:
                    if (!crossesInterference(branchChild)) {
                        commitInternal(branchChild);
                        appendCAS(branchChild, false);
                        return;
                    }
                    break;

                case AtomicStrongCAS:
                    // A branch is a comparison to zero.
                    // FIXME: Teach this to match patterns that arise from subwidth CAS.
                    // https://bugs.webkit.org/show_bug.cgi?id=169250
                    if (branchChild->child(0)->isInt(0)
                        && branchChild->as<AtomicValue>()->isCanonicalWidth()
                        && !crossesInterference(branchChild)) {
                        commitInternal(branchChild);
                        appendCAS(branchChild, true);
                        return;
                    }
                    break;

                case Equal:
                case NotEqual:
                    // FIXME: Teach this to match patterns that arise from subwidth CAS.
                    // https://bugs.webkit.org/show_bug.cgi?id=169250
                    if (branchChild->child(0)->opcode() == AtomicStrongCAS
                        && branchChild->child(0)->as<AtomicValue>()->isCanonicalWidth()
                        && canBeInternal(branchChild->child(0))
                        && branchChild->child(0)->child(0) == branchChild->child(1)
                        && !crossesInterference(branchChild->child(0))) {
                        commitInternal(branchChild);
                        commitInternal(branchChild->child(0));
                        appendCAS(branchChild->child(0), branchChild->opcode() == NotEqual);
                        return;
                    }
                    break;
                    
                default:
                    break;
                }
            }
            
            m_insts.last().append(createBranch(m_value->child(0)));
            return;
        }

        case B3::Jump: {
            append(Air::Jump);
            return;
        }
            
        case Identity:
        case Opaque: {
            ASSERT(tmp(m_value->child(0)) == tmp(m_value));
            return;
        }

        case Return: {
            if (!m_value->numChildren()) {
                append(RetVoid);
                return;
            }
            Value* value = m_value->child(0);
            Tmp returnValueGPR = Tmp(GPRInfo::returnValueGPR);
            Tmp returnValueFPR = Tmp(FPRInfo::returnValueFPR);
            switch (value->type().kind()) {
            case Void:
            case Tuple:
            case V128:
                // It's impossible for a void value to be used as a child. We use RetVoid
                // for void returns.
                RELEASE_ASSERT_NOT_REACHED();
                break;
            case Int32:
                moveToTmp(Move, immOrTmpOrZeroReg(value), returnValueGPR);
                append(Ret32, returnValueGPR);
                break;
            case Int64:
                moveToTmp(Move, immOrTmpOrZeroReg(value), returnValueGPR);
                append(Ret64, returnValueGPR);
                break;
            case Float:
                append(MoveFloat, tmp(value), returnValueFPR);
                append(RetFloat, returnValueFPR);
                break;
            case Double:
                append(MoveDouble, tmp(value), returnValueFPR);
                append(RetDouble, returnValueFPR);
                break;
            }
            return;
        }

        case B3::Oops: {
            append(Air::Oops);
            return;
        }
            
        case B3::EntrySwitch: {
            m_procedure.setUsesEntrySwitch(true);
            append(Air::EntrySwitch);
            return;
        }
            
        case AtomicWeakCAS:
        case AtomicStrongCAS: {
            appendCAS(m_value, false);
            return;
        }
            
        case AtomicXchgAdd: {
            AtomicValue* atomic = m_value->as<AtomicValue>();
            if (appendVoidAtomic(OPCODE_FOR_WIDTH(AtomicAdd, atomic->accessWidth())))
                return;
            
            Arg address = addr(atomic);
            Air::Opcode opcode = OPCODE_FOR_WIDTH(AtomicXchgAdd, atomic->accessWidth());
            if (isValidForm(opcode, Arg::Tmp, address.kind(), Arg::Tmp)) {
                appendTrapping(opcode, tmp(atomic->child(0)), address, tmp(atomic));
                return;
            }

            if (isValidForm(opcode, Arg::Tmp, address.kind())) {
                append(relaxedMoveForType(atomic->type()), tmp(atomic->child(0)), tmp(atomic));
                appendTrapping(opcode, tmp(atomic), address);
                return;
            }

            appendGeneralAtomic(OPCODE_FOR_CANONICAL_WIDTH(Add, atomic->accessWidth()), Commutative);
            return;
        }

        case AtomicXchgSub: {
            AtomicValue* atomic = m_value->as<AtomicValue>();
            if (appendVoidAtomic(OPCODE_FOR_WIDTH(AtomicSub, atomic->accessWidth())))
                return;
            
            appendGeneralAtomic(OPCODE_FOR_CANONICAL_WIDTH(Sub, atomic->accessWidth()));
            return;
        }
            
        case AtomicXchgAnd: {
            AtomicValue* atomic = m_value->as<AtomicValue>();
            if (appendVoidAtomic(OPCODE_FOR_WIDTH(AtomicAnd, atomic->accessWidth())))
                return;

            if (m_procedure.policy().supportsAtomicMemoryOperations()) {
                Arg address = addr(atomic);
                Air::Opcode opcode = OPCODE_FOR_WIDTH(AtomicXchgClear, atomic->accessWidth());
                if (isValidForm(opcode, Arg::Tmp, address.kind(), Arg::Tmp)) {
                    append(OPCODE_FOR_CANONICAL_WIDTH(Not, atomic->accessWidth()), tmp(atomic->child(0)), tmp(atomic));
                    appendTrapping(opcode, tmp(atomic), address, tmp(atomic));
                    return;
                }
            }
            
            appendGeneralAtomic(OPCODE_FOR_CANONICAL_WIDTH(And, atomic->accessWidth()), Commutative);
            return;
        }
            
        case AtomicXchgOr: {
            AtomicValue* atomic = m_value->as<AtomicValue>();
            if (appendVoidAtomic(OPCODE_FOR_WIDTH(AtomicOr, atomic->accessWidth())))
                return;

            Arg address = addr(atomic);
            Air::Opcode opcode = OPCODE_FOR_WIDTH(AtomicXchgOr, atomic->accessWidth());
            if (isValidForm(opcode, Arg::Tmp, address.kind(), Arg::Tmp)) {
                appendTrapping(opcode, tmp(atomic->child(0)), address, tmp(atomic));
                return;
            }
            
            appendGeneralAtomic(OPCODE_FOR_CANONICAL_WIDTH(Or, atomic->accessWidth()), Commutative);
            return;
        }
            
        case AtomicXchgXor: {
            AtomicValue* atomic = m_value->as<AtomicValue>();
            if (appendVoidAtomic(OPCODE_FOR_WIDTH(AtomicXor, atomic->accessWidth())))
                return;

            Arg address = addr(atomic);
            Air::Opcode opcode = OPCODE_FOR_WIDTH(AtomicXchgXor, atomic->accessWidth());
            if (isValidForm(opcode, Arg::Tmp, address.kind(), Arg::Tmp)) {
                appendTrapping(opcode, tmp(atomic->child(0)), address, tmp(atomic));
                return;
            }
            
            appendGeneralAtomic(OPCODE_FOR_CANONICAL_WIDTH(Xor, atomic->accessWidth()), Commutative);
            return;
        }
            
        case AtomicXchg: {
            AtomicValue* atomic = m_value->as<AtomicValue>();
            
            Arg address = addr(atomic);
            Air::Opcode opcode = OPCODE_FOR_WIDTH(AtomicXchg, atomic->accessWidth());
            if (isValidForm(opcode, Arg::Tmp, address.kind(), Arg::Tmp)) {
                appendTrapping(opcode, tmp(atomic->child(0)), address, tmp(atomic));
                return;
            }

            if (isValidForm(opcode, Arg::Tmp, address.kind())) {
                append(relaxedMoveForType(atomic->type()), tmp(atomic->child(0)), tmp(atomic));
                appendTrapping(opcode, tmp(atomic), address);
                return;
            }
            
            appendGeneralAtomic(Air::Nop);
            return;
        }
            
        default:
            break;
        }

        dataLog("FATAL: could not lower ", deepDump(m_procedure, m_value), "\n");
        RELEASE_ASSERT_NOT_REACHED();
    }
    
    IndexSet<Value*> m_locked; // These are values that will have no Tmp in Air.
    IndexMap<Value*, Tmp> m_valueToTmp; // These are values that must have a Tmp in Air. We say that a Value* with a non-null Tmp is "pinned".
    IndexMap<Value*, Tmp> m_phiToTmp; // Each Phi gets its own Tmp.
    IndexSet<Value*> m_phisKeptZeroExtended;
    HashMap<Value*, Vector<Tmp>> m_tupleValueToTmps; // This is the same as m_valueToTmp for Values that are Tuples.
    HashMap<Value*, Vector<Tmp>> m_tuplePhiToTmps; // This is the same as m_phiToTmp for Phis that are Tuples.
    IndexMap<B3::BasicBlock*, Air::BasicBlock*> m_blockToBlock;

    UseCounts m_useCounts;
    std::optional<PhiChildren> m_phiChildren;
    BlockWorklist m_fastWorklist;
    Dominators& m_dominators;

    struct InstGroups {
        void beginGroup() { starts.append(insts.size()); }
        Vector<Inst>& last() LIFETIME_BOUND { return insts; }

        Vector<Inst> insts;
        Vector<unsigned> starts;
    };
    InstGroups m_insts;
    Vector<Inst> m_prologue;
    
    B3::BasicBlock* m_block;
    bool m_isRare;
    unsigned m_index;
    Value* m_value;

    B3::BasicBlock* m_blockWithInterferenceSearches { nullptr };
    size_t m_valuesVisitedByInterferenceSearches { 0 };
    B3::BasicBlock* m_blockWithNextInterference { nullptr };
    IndexMap<Value*, unsigned> m_nextInterference;

    PatchpointSpecial* m_patchpointSpecial { nullptr };
    HashMap<CheckSpecial::Key, CheckSpecial*> m_checkSpecials;

    Procedure& m_procedure;
    Code& m_code;

    Air::BlockInsertionSet m_blockInsertionSet;

    Tmp m_eax;
    Tmp m_ecx;
    Tmp m_edx;
};

WTF_MAKE_TZONE_ALLOCATED_IMPL(LowerToAir::CompareChainNode);

} // anonymous namespace

void lowerToAir(Procedure& procedure)
{
    PhaseScope phaseScope(procedure, "lowerToAir"_s);
    LowerToAir lowerToAir(procedure);
    lowerToAir.run();
    Air::fixSpillsAfterTerminals(procedure.code());
}

} // namespace JSC::B3

#if !ASSERT_ENABLED
IGNORE_RETURN_TYPE_WARNINGS_END
#endif

WTF_ALLOW_UNSAFE_BUFFER_USAGE_END

#pragma pop_macro("RotateLeft32")
#pragma pop_macro("RotateLeft64")
#pragma pop_macro("RotateRight32")
#pragma pop_macro("RotateRight64")
#pragma pop_macro("StoreFence")
#pragma pop_macro("LoadFence")
#pragma pop_macro("MemoryFence")

#endif // ENABLE(B3_JIT)
