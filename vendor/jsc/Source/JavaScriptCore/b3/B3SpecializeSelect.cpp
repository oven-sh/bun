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

#include "config.h"
#include "B3SpecializeSelect.h"

#if ENABLE(B3_JIT)

#include "B3BasicBlockInlines.h"
#include "B3BlockInsertionSet.h"
#include "B3InsertionSetInlines.h"
#include "B3PhaseScope.h"
#include "B3ProcedureInlines.h"
#include "B3UpsilonValue.h"
#include "B3ValueInlines.h"
#include "CPU.h"
#include "Options.h"
#include <wtf/Borrow.h>

WTF_ALLOW_UNSAFE_BUFFER_USAGE_BEGIN

namespace JSC::B3 {

namespace {

namespace B3SpecializeSelectInternal {
static constexpr bool verbose = false;
}

class SpecializeSelect {
public:
    SpecializeSelect(Procedure& proc, bool shouldSpecialize, bool shouldConvertFloatingPointDiamond)
        : m_proc(proc)
        , m_blockInsertionSet(proc)
        , m_insertionSet(proc)
        , m_shouldSpecialize(shouldSpecialize)
        , m_shouldConvertFloatingPointDiamond(shouldConvertFloatingPointDiamond)
    {
    }

    bool run()
    {
        ASSERT(m_shouldSpecialize || m_shouldConvertFloatingPointDiamond);

        bool mayFindWork = m_proc.hasEverAdded(Select) && m_proc.hasEverAdded(Check);
        if (!mayFindWork && !shouldValidateIR(m_proc))
            m_shouldSpecialize = false;
        if (!m_shouldSpecialize && !m_shouldConvertFloatingPointDiamond)
            return false;
        for (BasicBlock* block : m_proc) {
            m_block = block;
            processCurrentBlock();
        }

        bool didSpecialize = m_blockInsertionSet.execute();
        RELEASE_ASSERT(mayFindWork || !didSpecialize);
        m_changed |= didSpecialize;
        if (!m_changed)
            return false;

        m_proc.resetReachability();
        m_proc.invalidateCFG();
        return true;
    }

private:
    void processCurrentBlock()
    {
        if (m_shouldSpecialize)
            specializeSelectsInCurrentBlock();

        if (m_shouldConvertFloatingPointDiamond)
            convertFloatingPointDiamondToSelect();
    }

    void specializeSelectsInCurrentBlock()
    {
        auto findCandidateSelect = [&](unsigned startIndex) -> std::optional<unsigned> {
            if (static_cast<size_t>(startIndex) + 2 >= m_block->size())
                return std::nullopt;
            auto values = m_block->values().span().subspan(startIndex, m_block->size() - 2 - startIndex);
            auto iter = std::ranges::find_if(values, [](Value* value) {
                return value->opcode() == Select && hasConstantArm(value);
            });
            if (iter == values.end())
                return std::nullopt;
            return startIndex + static_cast<unsigned>(iter - values.begin());
        };

        // Specialization needs a Select with a constant arm earlier in the same block. Most blocks
        // have none, so they return after this scan.
        auto candidateIndex = findCandidateSelect(0);
        if (!candidateIndex)
            return;

        for (m_index = *candidateIndex + 1; m_index + 1 < m_block->size(); ++m_index) {
            m_value = m_block->at(m_index);
            if (m_value->opcode() != Check)
                continue;

            Value* select = findSpecializableSelect();
            if (!select)
                continue;

            specialize(select);
            // Splitting moved everything above the Check, Selects included, into the new predecessor.
            candidateIndex = findCandidateSelect(m_index + 1);
            if (!candidateIndex)
                break;
            m_index = *candidateIndex;
        }

        m_insertionSet.execute(m_block);
    }

    static bool hasConstantArm(Value* select)
    {
        return select->child(1)->isConstant() || select->child(2)->isConstant();
    }

    // Find the Select to specialize against the Check at m_index: it must be reachable from the
    // Check's predicate via children, must lie close enough to the Check in this block, and
    // everything from it up to the Check must be cloneable.
    //
    // FIXME: Make this handle Branch as well as Check. A terminal cannot be reached by splitting
    // the block; the then/else blocks have to be inserted instead, which doubles the Phis and the
    // Upsilons.
    Value* findSpecializableSelect()
    {
        // The bound counts back over non-free values, skipping the Nops that earlier phases leave
        // behind, so it reflects "this many useful operations back".
        constexpr unsigned selectSpecializationBound = 5;
        unsigned startIndex = 0;
        unsigned remaining = selectSpecializationBound;
        for (unsigned i = m_index; i--;) {
            if (!m_block->at(i)->isFree()) {
                if (!remaining) {
                    startIndex = i + 1;
                    break;
                }
                --remaining;
            }
        }

        Value* select = nullptr;
        unsigned selectIndex = 0;
        m_value->child(0)->walk(
            [&] (Value* value) -> Value::WalkStatus {
                auto window = m_block->values().subspan(startIndex, m_index + 1 - startIndex);
                auto iter = std::ranges::find(window, value);
                if (iter == window.end())
                    return Value::IgnoreChildren;

                if (value->opcode() == Select && hasConstantArm(value)) {
                    select = value;
                    selectIndex = startIndex + (iter - window.begin());
                    return Value::Stop;
                }

                return Value::Continue;
            });

        if (!select)
            return nullptr;

        for (unsigned i = selectIndex; i <= m_index; ++i) {
            Value* value = m_block->at(i);
            if (value->kind().isCloningForbidden())
                return nullptr;

            // A Phi reads a slot written by its Upsilons, not its children, so remapping children
            // cannot rewire a clone of it: the clone would read a slot nothing writes. Cloning an
            // Upsilon is fine, since each arm then writes the original Phi.
            if (value->opcode() == Phi)
                return nullptr;
        }

        return select;
    }

    // Turn this:
    //
    //     @a = Select(@p, @x, 42)
    //     @b = Add(@a, 35)
    //     Check(@b)
    //
    // into this:
    //
    //     Branch(@p, #truecase, #falsecase)
    //
    //   BB#truecase:
    //     @b_truecase = Add(@x, 35)
    //     Check(@b_truecase)
    //     Upsilon(@x, ^a)
    //     Upsilon(@b_truecase, ^b)
    //     Jump(#continuation)
    //
    //   BB#falsecase:
    //     @b_falsecase = Add(42, 35)
    //     Check(@b_falsecase)
    //     Upsilon(42, ^a)
    //     Upsilon(@b_falsecase, ^b)
    //     Jump(#continuation)
    //
    //   BB#continuation:
    //     @a = Phi()
    //     @b = Phi()
    //
    // One arm replaces every use of the Select with a constant, and the Check consumes that
    // constant transitively, so constant folding can kill most of that arm.
    void specialize(Value* source)
    {
        if (B3SpecializeSelectInternal::verbose)
            dataLog("Specializing select: ", deepDump(m_proc, source), "\n");

        // This mutates m_index to account for the fact that m_block got the front of it chopped
        // off.
        BasicBlock* predecessor = m_blockInsertionSet.splitForward(m_block, m_index, &m_insertionSet);

        // Splitting commits the insertion set, which changes the exact position of the source.
        // That's why we do the search after splitting.
        size_t startIndex = predecessor->values().reverseFind(source);
        RELEASE_ASSERT(startIndex != notFound);

        // By BasicBlock convention, caseIndex == 0 => then, caseIndex == 1 => else.
        static constexpr unsigned numCases = 2;
        BasicBlock* cases[numCases];
        for (unsigned i = 0; i < numCases; ++i)
            cases[i] = m_blockInsertionSet.insertBefore(m_block);

        std::array<HashMap<Value*, Value*>, numCases> mappings { };

        // Save things we want to know about the source.
        Value* predicate = source->child(0);

        for (unsigned i = 0; i < numCases; ++i)
            mappings[i].add(source, source->child(1 + i));

        auto cloneValue = [&] (Value* value) {
            ASSERT(value != source);
            ASSERT(value->opcode() != Phi);

            for (unsigned i = 0; i < numCases; ++i) {
                Value* clone = m_proc.clone(value);
                for (Value*& child : clone->children()) {
                    if (Value* newChild = mappings[i].get(child))
                        child = newChild;
                }
                if (value->type() != Void)
                    mappings[i].add(value, clone);

                cases[i]->append(clone);
                if (value->type() != Void)
                    cases[i]->appendNew<UpsilonValue>(m_proc, value->origin(), clone, value);
            }

            value->replaceWithPhi();
        };

        // The jump that the splitter inserted is of no use to us.
        predecessor->removeLast(m_proc);

        // Handle the source, it's special.
        for (unsigned i = 0; i < numCases; ++i) {
            cases[i]->appendNew<UpsilonValue>(
                m_proc, source->origin(), source->child(1 + i), source);
        }
        source->replaceWithPhi();
        m_insertionSet.insertValue(m_index, source);

        // Now handle all values between the source and the check.
        for (size_t i = startIndex + 1; i < predecessor->size(); ++i) {
            Value* value = predecessor->at(i);
            value->owner = nullptr;

            cloneValue(value);

            if (value->type() != Void)
                m_insertionSet.insertValue(m_index, value);
            else
                m_proc.deleteValue(value);
        }

        // Finally, deal with the check.
        cloneValue(m_value);

        // Remove the values from the predecessor.
        predecessor->values().shrink(startIndex);

        predecessor->appendNew<Value>(m_proc, Branch, source->origin(), predicate);
        predecessor->setSuccessors(FrequentedBlock(cases[0]), FrequentedBlock(cases[1]));

        for (unsigned i = 0; i < numCases; ++i) {
            cases[i]->appendNew<Value>(m_proc, Jump, m_value->origin());
            cases[i]->setSuccessors(FrequentedBlock(m_block));
        }

        predecessor->updatePredecessorsAfter();
    }

    // Branches like `if (x < 0) x = -x` test the sign of a computed value and predict poorly. A
    // Select never mispredicts but computes both arms, so each arm may hold at most one operation.
    void convertFloatingPointDiamondToSelect()
    {
        Value* branch = m_block->last();
        if (branch->opcode() != Branch)
            return;
        if (m_block->taken().isRare() || m_block->notTaken().isRare())
            return;

        BasicBlock* thenBlock = m_block->taken().block();
        BasicBlock* elseBlock = m_block->notTaken().block();
        if (thenBlock == elseBlock)
            return;

        static constexpr unsigned maxPhis = 2;
        // One Upsilon per Phi, one arithmetic operation, and the Jump.
        static constexpr unsigned maxArmSize = maxPhis + 2;

        auto isCandidateArm = [](BasicBlock* arm) {
            return arm->size() <= maxArmSize && arm->numPredecessors() == 1 && arm->last()->opcode() == Jump;
        };
        if (!isCandidateArm(thenBlock) || !isCandidateArm(elseBlock))
            return;

        BasicBlock* join = thenBlock->taken().block();
        if (join == m_block || elseBlock->taken().block() != join)
            return;

        struct Arm {
            Vector<UpsilonValue*, maxPhis> upsilons;
            Value* operation { nullptr };
        };

        auto analyzeArm = [](BasicBlock* arm, Arm& result) -> bool {
            for (unsigned i = 0; i + 1 < arm->size(); ++i) {
                Value* value = arm->at(i);
                switch (value->opcode()) {
                case Upsilon: {
                    UpsilonValue* upsilon = value->as<UpsilonValue>();
                    if (!upsilon->child(0)->type().isFloat() || result.upsilons.size() == maxPhis)
                        return false;
                    if (result.upsilons.containsIf([&](UpsilonValue* existing) { return existing->phi() == upsilon->phi(); }))
                        return false;
                    result.upsilons.append(upsilon);
                    break;
                }
                case Neg:
                case Add:
                case Sub: {
                    if (!value->type().isFloat() || result.operation)
                        return false;
                    result.operation = value;
                    break;
                }
                default:
                    return false;
                }
            }
            if (result.upsilons.isEmpty())
                return false;
            if (result.operation && !result.upsilons.containsIf([&](UpsilonValue* upsilon) { return upsilon->child(0) == result.operation; }))
                return false;
            return true;
        };

        Arm thenArm;
        Arm elseArm;
        if (!analyzeArm(thenBlock, thenArm) || !analyzeArm(elseBlock, elseArm))
            return;
        if (thenArm.upsilons.size() != elseArm.upsilons.size())
            return;

        Vector<std::pair<UpsilonValue*, UpsilonValue*>, maxPhis> pairs;
        for (UpsilonValue* thenUpsilon : borrow(thenArm.upsilons)) {
            size_t matchIndex = elseArm.upsilons.findIf([&](UpsilonValue* elseUpsilon) {
                return elseUpsilon->phi() == thenUpsilon->phi();
            });
            if (matchIndex == notFound)
                return;
            pairs.append({ thenUpsilon, elseArm.upsilons[matchIndex] });
        }

        dataLogLnIf(B3SpecializeSelectInternal::verbose, "Converting the diamond at ", pointerDump(m_block), " into Selects.");

        Value* condition = branch->child(0);
        for (Arm* arm : { &thenArm, &elseArm }) {
            if (arm->operation)
                m_block->appendNonTerminal(arm->operation);
        }
        for (auto [thenUpsilon, elseUpsilon] : pairs) {
            Value* thenValue = thenUpsilon->child(0);
            Value* elseValue = elseUpsilon->child(0);
            Value* selected = thenValue;
            if (thenValue != elseValue) {
                selected = m_proc.add<Value>(Select, branch->origin(), condition, thenValue, elseValue);
                m_block->appendNonTerminal(selected);
            }
            thenUpsilon->child(0) = selected;
            m_block->appendNonTerminal(thenUpsilon);
        }

        for (UpsilonValue* elseUpsilon : borrow(elseArm.upsilons))
            m_proc.deleteValue(elseUpsilon);
        for (BasicBlock* arm : { thenBlock, elseBlock }) {
            Value* jump = arm->last();
            arm->at(0) = jump;
            arm->values().shrink(1);
            jump->replaceWithOops(arm);
            join->removePredecessor(arm);
        }

        branch->replaceWithJump(m_block, FrequentedBlock(join));
        join->addPredecessor(m_block);
        m_changed = true;
    }

    Procedure& m_proc;
    BlockInsertionSet m_blockInsertionSet;
    InsertionSet m_insertionSet;
    BasicBlock* m_block { nullptr };
    unsigned m_index { 0 };
    Value* m_value { nullptr };
    bool m_shouldSpecialize;
    const bool m_shouldConvertFloatingPointDiamond;
    bool m_changed { false };
};

} // anonymous namespace

bool specializeSelect(Procedure& proc)
{
    bool shouldSpecialize = proc.policy().upstream.specializesSelects && proc.usesSelect();
    // Wasm already has a select instruction so we assume wasm producers intentionally chose to leave a diamond.
    bool shouldConvertFloatingPointDiamond = isARM64() && !proc.isWasm();
    if (!shouldSpecialize && !shouldConvertFloatingPointDiamond)
        return false;

    PhaseScope phaseScope(proc, "specializeSelect"_s);
    SpecializeSelect specializeSelect(proc, shouldSpecialize, shouldConvertFloatingPointDiamond);
    return specializeSelect.run();
}

} // namespace JSC::B3

WTF_ALLOW_UNSAFE_BUFFER_USAGE_END

#endif // ENABLE(B3_JIT)
