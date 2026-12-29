/*
 * Copyright (C) 2015-2023 Apple Inc. All rights reserved.
 * Copyright (C) 2025-2026 the V8 project authors. All rights reserved.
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
#include "B3ReduceStrength.h"

#if ENABLE(B3_JIT)

#include "B3AtomicValue.h"
#include "B3BasicBlockInlines.h"
#include "B3BasicBlockUtils.h"
#include "B3BlockWorklist.h"
#include "B3BulkMemoryValue.h"
#include "B3ComputeDivisionMagic.h"
#include "B3ConstantReplacements.h"
#include "B3DominatingConditions.h"
#include "B3Dominators.h"
#include "B3EliminateDeadCode.h"
#include "B3InsertionSetInlines.h"
#include "B3IntRange.h"
#include "B3MemoryNumbering.h"
#include "B3MemoryValueInlines.h"
#include "B3NaturalLoops.h"
#include "B3PhaseScope.h"
#include "B3PhiChildren.h"
#include "B3ProcedureInlines.h"
#include "B3RangeReductions.h"
#include "B3SwitchValue.h"
#include "B3ValueKeyInlines.h"
#include "B3ValueInlines.h"
#include "B3WasmArrayElementValue.h"
#include "B3WasmArrayGetValue.h"
#include "B3WasmArrayLengthValue.h"
#include "B3WasmArrayNewValue.h"
#include "B3WasmArraySetValue.h"
#include "B3WasmRefTypeCheckValue.h"
#include "B3WasmStructFieldValue.h"
#include "B3WasmStructGetValue.h"
#include "B3WasmStructSetValue.h"
#include "JSCJSValueInlines.h"
#include "Options.h"
#include "SIMDShuffle.h"
#include <wtf/BitVector.h>
#include <wtf/HashMap.h>
#include <wtf/Hasher.h>
#include <wtf/IndexMap.h>
#include <wtf/LayeredHashMap.h>
#include <wtf/MathExtras.h>
#include <wtf/SetForScope.h>
#include <wtf/StdLibExtras.h>

WTF_ALLOW_UNSAFE_BUFFER_USAGE_BEGIN

namespace JSC::B3 {

namespace {

ALWAYS_INLINE bool areDistinctWasmGCReferences(Value* a, Value* b)
{
    auto isFreshWasmGCReference = [](Value* value) {
        return value->opcode() == WasmStructNew || value->opcode() == WasmArrayNew;
    };

    auto isWasmGCNull = [](Value* value) {
        return value->isInt64(JSValue::encode(jsNull()));
    };

    if (isFreshWasmGCReference(a) && isFreshWasmGCReference(b))
        return a != b;
    if (isFreshWasmGCReference(a) && isWasmGCNull(b))
        return true;
    if (isFreshWasmGCReference(b) && isWasmGCNull(a))
        return true;
    return false;
}

// Identifies the contents of one wasm-GC struct field or array element. `heap` is the abstract
// heap the access goes through: one per struct field of the type that declares it, so a subtype
// and its supertype agree, and one per array element type. `base` and `index` are the SSA values
// of the reference and array index (index is null for structs); accesses match only through the
// same Values. Since different Values may be the same object, a write bumps its slot's epoch
// rather than retiring entries by base; `slotEpoch` and `allEpoch` record the epochs of the
// access's slot and its kind's catch-all slot.
struct WasmGCAccessKey {
    Value* base { nullptr };
    Value* index { nullptr };
    uint64_t heap { 0 };
    uint32_t slotEpoch { 0 };
    uint32_t allEpoch { 0 };

    friend bool operator==(const WasmGCAccessKey&, const WasmGCAccessKey&) = default;

    unsigned hash() const { return WTF::computeHash(base, index, heap, slotEpoch, allEpoch); }
};

struct WasmGCAccessKeyTraits : HashTraits<WasmGCAccessKey> {
    static constexpr bool hasIsEmptyValueFunction = true;
    static bool isEmptyValue(const WasmGCAccessKey& key) { return !key.base; }
};

// What a redundant access at the same key can be replaced with. A value forwarded out of a store
// to a packed field still has to be narrowed the way the load would have narrowed it.
struct WasmGCAvailableValue {
    Value* value { nullptr };
    uint32_t packedMask { 0 };
};

// The goal of this phase is to:
//
// - Replace operations with less expensive variants. This includes constant folding and classic
//   strength reductions like turning Mul(x, 1 << k) into Shl(x, k).
//
// - Reassociate constant operations. For example, Load(Add(x, c)) is turned into Load(x, offset = c)
//   and Add(Add(x, c), d) is turned into Add(x, c + d).
//
// - Canonicalize operations. There are some cases where it's not at all obvious which kind of
//   operation is less expensive, but it's useful for subsequent phases - particularly LowerToAir -
//   to have only one way of representing things.
//
// Here are some of the rules we have:
//
// Canonical form of logical not: BitXor(value, 1). We may have to avoid using this form if we don't
// know for sure that 'value' is 0-or-1 (i.e. returnsBool). In that case we fall back on
// Equal(value, 0).
//
// Canonical form of commutative operations: if the operation involves a constant, the constant must
// come second. Add(x, constant) is canonical, while Add(constant, x) is not. If there are no
// constants then the canonical form involves the lower-indexed value first. Given Add(x, y), it's
// canonical if x->index() <= y->index().

namespace B3ReduceStrengthInternal {
static constexpr bool verbose = false;
}

static inline std::optional<SIMDLane> wideningLaneFor(SIMDLane lane)
{
    switch (lane) {
    case SIMDLane::i8x16: return SIMDLane::i16x8;
    case SIMDLane::i16x8: return SIMDLane::i32x4;
    case SIMDLane::i32x4: return SIMDLane::i64x2;
    default: return std::nullopt;
    }
}

struct CanonicalShuffleInfo {
    B3::Opcode opcode;
    SIMDLane lane;
    uint8_t groupSize; // For VectorReverse: 2, 4, or 8. 0 otherwise.
};

static inline std::optional<CanonicalShuffleInfo> canonicalShuffleInfo(CanonicalShuffle canonical)
{
    auto result = ([&] -> std::optional<CanonicalShuffleInfo> {
        switch (canonical) {
        case CanonicalShuffle::S64x2UnzipEven: return CanonicalShuffleInfo { VectorUnzipEven, SIMDLane::i64x2, 0 };
        case CanonicalShuffle::S64x2UnzipOdd: return CanonicalShuffleInfo { VectorUnzipOdd, SIMDLane::i64x2, 0 };
        case CanonicalShuffle::S32x4UnzipEven: return CanonicalShuffleInfo { VectorUnzipEven, SIMDLane::i32x4, 0 };
        case CanonicalShuffle::S32x4UnzipOdd: return CanonicalShuffleInfo { VectorUnzipOdd, SIMDLane::i32x4, 0 };
        case CanonicalShuffle::S32x4ZipLower: return CanonicalShuffleInfo { VectorZipLower, SIMDLane::i32x4, 0 };
        case CanonicalShuffle::S32x4ZipHigher: return CanonicalShuffleInfo { VectorZipHigher, SIMDLane::i32x4, 0 };
        case CanonicalShuffle::S32x4TransposeEven: return CanonicalShuffleInfo { VectorTransposeEven, SIMDLane::i32x4, 0 };
        case CanonicalShuffle::S32x4TransposeOdd: return CanonicalShuffleInfo { VectorTransposeOdd, SIMDLane::i32x4, 0 };
        case CanonicalShuffle::S32x2Reverse: return CanonicalShuffleInfo { VectorReverse, SIMDLane::i32x4, 8 };
        case CanonicalShuffle::S16x8UnzipEven: return CanonicalShuffleInfo { VectorUnzipEven, SIMDLane::i16x8, 0 };
        case CanonicalShuffle::S16x8UnzipOdd: return CanonicalShuffleInfo { VectorUnzipOdd, SIMDLane::i16x8, 0 };
        case CanonicalShuffle::S16x8ZipLower: return CanonicalShuffleInfo { VectorZipLower, SIMDLane::i16x8, 0 };
        case CanonicalShuffle::S16x8ZipHigher: return CanonicalShuffleInfo { VectorZipHigher, SIMDLane::i16x8, 0 };
        case CanonicalShuffle::S16x8TransposeEven: return CanonicalShuffleInfo { VectorTransposeEven, SIMDLane::i16x8, 0 };
        case CanonicalShuffle::S16x8TransposeOdd: return CanonicalShuffleInfo { VectorTransposeOdd, SIMDLane::i16x8, 0 };
        case CanonicalShuffle::S16x2Reverse: return CanonicalShuffleInfo { VectorReverse, SIMDLane::i16x8, 4 };
        case CanonicalShuffle::S16x4Reverse: return CanonicalShuffleInfo { VectorReverse, SIMDLane::i16x8, 8 };
        case CanonicalShuffle::S8x16UnzipEven: return CanonicalShuffleInfo { VectorUnzipEven, SIMDLane::i8x16, 0 };
        case CanonicalShuffle::S8x16UnzipOdd: return CanonicalShuffleInfo { VectorUnzipOdd, SIMDLane::i8x16, 0 };
        case CanonicalShuffle::S8x16ZipLower: return CanonicalShuffleInfo { VectorZipLower, SIMDLane::i8x16, 0 };
        case CanonicalShuffle::S8x16ZipHigher: return CanonicalShuffleInfo { VectorZipHigher, SIMDLane::i8x16, 0 };
        case CanonicalShuffle::S8x16TransposeEven: return CanonicalShuffleInfo { VectorTransposeEven, SIMDLane::i8x16, 0 };
        case CanonicalShuffle::S8x16TransposeOdd: return CanonicalShuffleInfo { VectorTransposeOdd, SIMDLane::i8x16, 0 };
        case CanonicalShuffle::S8x2Reverse: return CanonicalShuffleInfo { VectorReverse, SIMDLane::i8x16, 2 };
        case CanonicalShuffle::S8x4Reverse: return CanonicalShuffleInfo { VectorReverse, SIMDLane::i8x16, 4 };
        case CanonicalShuffle::S8x8Reverse: return CanonicalShuffleInfo { VectorReverse, SIMDLane::i8x16, 8 };
        default: return std::nullopt;
        }
    }());
    if (!result)
        return std::nullopt;

    if constexpr (isARM64())
        return result;

    if constexpr (isX86_64()) {
        // On x86-64, only certain opcode+lane combinations have efficient single-instruction mappings.
        switch (result->opcode) {
        case VectorZipLower:
        case VectorZipHigher:
            // All lanes supported via vpunpckl/h*
            return result;
        case VectorUnzipEven:
        case VectorUnzipOdd:
            if (result->lane == SIMDLane::i64x2 || result->lane == SIMDLane::i32x4)
                return result;
            return std::nullopt;
        case VectorTransposeEven:
        case VectorTransposeOdd:
            return std::nullopt; // No efficient x86-64 instruction
        case VectorReverse: {
            // On x86-64, only S32x2 reverse (REV64.4S → VPSHUFD 0xB1) is supported.
            if (result->lane == SIMDLane::i32x4 && result->groupSize == 8)
                return result;
            return std::nullopt;
        }
        default:
            return std::nullopt;
        }
    }

    return std::nullopt;
}

#define DUMP_INT_RANGE_AND_RETURN(range)                           \
    do {                                                           \
        if (B3ReduceStrengthInternal::verbose) [[unlikely]]        \
            dataLogLn("    IntRange for ", *value, " is ", range); \
        return range;                                              \
    } while (false);

class ReduceStrength {
public:
    ReduceStrength(Procedure& proc, ReduceStrengthPass pass)
        : m_proc(proc)
        , m_pass(pass)
        , m_insertionSet(proc)
        , m_root(proc.at(0))
    {
    }

    bool run()
    {
        m_changed = false;

        simplifyCFG();
        handleChangedCFGIfNecessary();

        // We definitely want to do DCE before we do CSE so that we don't hoist things. For
        // example:
        //
        // @dead = Mul(@a, @b)
        // ... lots of control flow and stuff
        // @thing = Mul(@a, @b)
        //
        // If we do CSE before DCE, we will remove @thing and keep @dead. Effectively, we will
        // "hoist" @thing. On the other hand, if we run DCE before CSE, we will kill @dead and
        // keep @thing. That's better, since we usually want things to stay wherever the client
        // put them. We're not actually smart enough to move things around at random.
        m_changed |= eliminateDeadCodeImpl(m_proc);

        reduceAllBlocksStrength();
        mergeTestsOfOneInterval();
        shareNewPartsOfAddresses();

        if (m_proc.optLevel() >= 2 && !m_changed && !m_mayHaveUnfoldedPhis)
            return false;

        simplifyCFG();
        handleChangedCFGIfNecessary();
        if (m_mayHaveUnfoldedPhis)
            simplifySSA();
        if (m_proc.optLevel() >= 2 || (m_numbering && m_changed))
            eliminateDeadCodeImpl(m_proc);
        return m_changed;
    }

    // Recompute the per-walk caches (dominators, value numbering, the Phi-to-Upsilon snapshot, and
    // block reachability) then walk every block, reducing the ones that may be reachable.
    void reduceAllBlocksStrength()
    {
        // lowerMacros expands every wasm-GC opcode, so the Final run cannot see one.
#if ENABLE(WEBASSEMBLY)
        m_trackWasmGCAccesses = m_pass == ReduceStrengthPass::Initial && m_proc.usesWasmGCAccesses();
#endif
        if (m_trackWasmGCAccesses) {
            computeWasmGCSpans();
            m_naturalLoops = &m_proc.naturalLoops();
            scanWasmGCAccesses();
            m_wasmGCMap.clear();
            m_wasmGCEpochs.shrink(0);
            m_wasmGCEpochs.grow(wasmGCSlotCount());
            m_wasmGCEpochsAtTail.resize(static_cast<size_t>(m_proc.size()) * wasmGCSlotCount());
        }

        {
            // The walk folds a Phi based on this snapshot of its Upsilons, so it must not create Phis or
            // Upsilons, nor delete values.
            PhiChildren phiChildren(m_proc);
            SetForScope phiChildrenScope(m_phiChildren, &phiChildren);
            SetForScope phiChildrenValueCountScope(m_phiChildrenValueCount, m_proc.values().size());
            m_blockStates = IndexMap<BasicBlock*, BlockState>(m_proc.size(), BlockState::Unvisited);
            m_enteredFromReachableBlock.clearAll();
            m_enteredFromReachableBlock.ensureSize(m_proc.size());
            m_valueForConstant.clear();
            m_proc.resetValueOwners(); // Used by Phi folding.

            m_dominators = &m_proc.dominators(); // Recompute if necessary.
            m_layeredCSE.clear();
            findValuesUsedForLowWord();
            m_integersConvertedFromDoubles.clear();
            m_valueOwnersAreCurrent = false;
            if (m_proc.optLevel() >= 1 && m_proc.policy().optimization.redundancyElimination == RedundancyElimination::MemoryNumbering) {
                m_numbering.emplace(m_proc);
                m_numbering->beginWalk(*m_dominators);
                m_conditions.reset(m_proc.values().size());
            }
            reduceAllBlocksStrengthInDominatorPreOrder();
            if (m_numbering)
                m_numbering->endWalk();
            m_valueForConstant.clear();

#if ASSERT_ENABLED
            BitVector snapshotUpsilonIndices;
            for (Value* phi : phiChildren.phis()) {
                for (Value* upsilon : phiChildren[phi]) {
                    ASSERT(upsilon->opcode() == Nop || (phi->opcode() == Phi && upsilon->as<UpsilonValue>()->phi() == phi));
                    snapshotUpsilonIndices.set(upsilon->index());
                }
            }
            for (Value* value : m_proc.values()) {
                if (value->opcode() == Upsilon)
                    ASSERT(snapshotUpsilonIndices.get(value->index()));
            }
#endif
        }

        handleChangedCFGIfNecessary();
    }

    // Walks the dominator tree in preorder, visiting each block's dominator children in CFG reverse post-order.
    // That ordering buys two properties at once, and the value numbering below relies on both:
    //
    //  - A block is visited after every block that dominates it, so pairing a layer of
    //    m_layeredCSE with each step down the tree leaves the map holding exactly the values that
    //    dominate the current position. No dominance test is needed at lookup time.
    //  - A block is visited after every predecessor that is not reached by a back edge. The
    //    immediate dominator of a block also dominates each of its predecessors, so a predecessor
    //    always sits in the subtree of a sibling that comes earlier in reverse-post-order.
    //
    // Plain reverse-post-order gives the second property but not the first, and a dominator walk
    // in any other child order gives the first but not the second.
    void reduceAllBlocksStrengthInDominatorPreOrder()
    {
        Vector<BasicBlock*, 64> lastChild;
        Vector<BasicBlock*, 64> childBefore;
        lastChild.fill(nullptr, m_proc.size());
        childBefore.fill(nullptr, m_proc.size());
        BasicBlock* root = nullptr;
        for (BasicBlock* block : m_proc.cachedBlocksInPostOrder() | std::views::reverse) {
            BasicBlock* parent = m_dominators->idom(block);
            ASSERT(parent != block);
            if (parent)
                childBefore[block->index()] = std::exchange(lastChild[parent->index()], block);
            else {
                ASSERT(!root);
                root = block;
            }
        }
        RELEASE_ASSERT(root);

        Vector<BasicBlock*, 16> stack;
        stack.append(root);
        while (!stack.isEmpty()) {
            BasicBlock* block = stack.takeLast();

            // A null entry closes the layer that the block pushing it opened.
            if (!block) {
                m_layeredCSE.dropLastLayer();
                if (m_numbering) {
                    m_numbering->leaveDominatorSubtree();
                    m_conditions.popLayer();
                }
                if (m_trackWasmGCAccesses)
                    m_wasmGCMap.dropLastLayer();
                continue;
            }
            stack.append(nullptr);

            m_layeredCSE.startLayer();
            if (m_numbering)
                enterBlockForNumbering(block);

            m_block = block;
            m_blockState = computeBlockReachability();

            if (m_trackWasmGCAccesses) {
                m_wasmGCMap.startLayer();
                beginWasmGCBlock(block);
            }

            // Every block an unreachable block dominates is unreachable too, and the whole region is
            // deleted right after the walk, so only the Upsilons feeding Phis elsewhere matter.
            if (m_blockState == BlockState::Unreachable)
                removeUpsilonsFromUnreachableBlock();
            else
                reduceBlockStrength();
            if (m_numbering)
                m_numbering->didFinishBlock(block);

            if (m_trackWasmGCAccesses)
                endWasmGCBlock(block);

            finishBlock(block);

            for (BasicBlock* child = lastChild[block->index()]; child; child = childBefore[child->index()])
                stack.append(child);
        }
    }

private:
    void reduceBlockStrength()
    {
        for (m_index = 0; m_index < m_block->size(); ++m_index) {
            if (B3ReduceStrengthInternal::verbose) {
                dataLog(
                    "Looking at ", *m_block, " #", m_index, ": ",
                    deepDump(m_proc, m_block->at(m_index)), "\n");
            }
            m_value = m_block->at(m_index);
            m_value->performSubstitution();
            if (m_numbering && !m_trackWasmGCAccesses) {
                switch (m_value->opcode()) {
                case Phi:
                    reduceValueStrength();
                    continue;
                case Nop:
                case Upsilon:
                case Jump:
                case Oops:
                case Return:
                case Set:
                case Get:
                    continue;
                default:
                    break;
                }
            }

            HeapRange writesBeforeReduction;
            if (m_trackWasmGCAccesses)
                writesBeforeReduction = m_value->effects().writes;

            // Many rules mutate the current value's children in place (e.g. Add(Add(x, c1), c2)
            // becomes Add(x, c1 + c2)), and the result may match another rule. Without fixpoint
            // iteration we re-run reductions on the same value until it stops changing or gets
            // replaced (Identity) / erased (Nop).
            Opcode opcodeBeforeReduction = m_value->opcode();
            HeapSet writesBeforeNumbering;
            if (m_numbering)
                writesBeforeNumbering = MemoryNumbering::writesOf(m_value);
            constexpr unsigned maxReductionAttempts = 8;
            bool reduced = false;
            for (unsigned attempt = 0; attempt < maxReductionAttempts; ++attempt) {
                bool savedChanged = std::exchange(m_changed, false);
                reduceValueStrength();
                bool changedThisAttempt = m_changed;
                m_changed |= savedChanged;
                if (!changedThisAttempt)
                    break;
                reduced = true;
                Opcode opcode = m_value->opcode();
                if (opcode == Identity || opcode == Nop)
                    break;
            }
            if (m_numbering)
                numberValue(opcodeBeforeReduction, writesBeforeNumbering);
            else
            if (m_proc.optLevel() >= 2)
                replaceIfRedundant();
            computeLowWordIfSufficient();

            // Runs after the reduction rules above, so that a cast the rules strip off the base
            // or a trap bit they drop is already reflected in the access this records.
            if (m_trackWasmGCAccesses)
                processWasmGCAccess(writesBeforeReduction, reduced);
        }
        m_insertionSet.execute(m_block);
    }

    void reduceValueStrength()
    {
        if (tryReduceWithRanges())
            return;
        if (tryCompareSelectOfConstants())
            return;
        if (tryCompareBeforeConstantReplacement())
            return;
        switch (m_value->opcode()) {
        case Phi: {
            auto upsilons = upsilonsInSnapshot(m_value);
            Value* input = uniquePhiInput(m_value, upsilons);
            if (!input)
                input = earlierPhiWithSameInputs(m_value, upsilons);
            if (!input) {
                // An Upsilon in a block the walk has not reached yet may still reduce to an input
                // already seen.
                if (hasUnfinishedPredecessor())
                    m_mayHaveUnfoldedPhis = true;
                break;
            }
            // Every path into a reachable block runs one of the Phi's Upsilons, and the walk only
            // removes an Upsilon that can never run or whose Phi is removed too, so the one remaining
            // input dominates the Phi. A block of unknown reachability may sit in a dead cycle, where
            // folding can leave a value using itself. An input defined in a block that strictly
            // dominates this one cannot depend on the Phi, so it is safe either way. A value still
            // waiting in an insertion set has no owner yet.
            if (m_blockState == BlockState::Unknown && !std::exchange(m_valueOwnersAreCurrent, true))
                m_proc.resetValueOwners();
            if (m_blockState == BlockState::Unknown
                && !(input->owner && m_dominators->strictlyDominates(input->owner, m_block))) {
                m_mayHaveUnfoldedPhis = true;
                break;
            }
            replacePhi(m_value, input, upsilons);
            break;
        }

        case Opaque:
            // Turn this: Opaque(Opaque(value))
            // Into this: Opaque(value)
            if (m_value->child(0)->opcode() == Opaque) {
                replaceWithIdentity(m_value->child(0));
                break;
            }
            break;
            
        case Add:
            handleCommutativity();

            if (tryAddIntegersBehindDoubles())
                break;
            
            if (m_value->child(0)->opcode() == Add && m_value->isInteger()) {
                // Turn this: Add(Add(value, constant1), constant2)
                // Into this: Add(value, constant1 + constant2)
                Value* newSum = m_value->child(1)->addConstant(m_proc, m_value->child(0)->child(1));
                if (newSum) {
                    m_insertionSet.insertValue(m_index, newSum);
                    m_value->child(0) = m_value->child(0)->child(0);
                    m_value->child(1) = newSum;
                    m_changed = true;
                    break;
                }
                
                // Turn this: Add(Add(value, constant), otherValue)
                // Into this: Add(Add(value, otherValue), constant)
                if (!m_value->child(1)->hasInt() && m_value->child(0)->child(1)->hasInt()) {
                    Value* value = m_value->child(0)->child(0);
                    Value* constant = m_value->child(0)->child(1);
                    Value* otherValue = m_value->child(1);
                    // This could create duplicate code if Add(value, constant) is used elsewhere.
                    // However, we already model adding a constant as if it was free in other places
                    // so let's just roll with it. The alternative would mean having to do good use
                    // counts, which reduceStrength() currently doesn't have.
                    m_value->child(0) = insertOrReusePartOfAddress(Add, value, otherValue);
                    m_value->child(1) = constant;
                    m_changed = true;
                    break;
                }
            }
            
            // Turn this: Add(otherValue, Add(value, constant))
            // Into this: Add(Add(value, otherValue), constant)
            if (m_value->isInteger()
                && !m_value->child(0)->hasInt()
                && m_value->child(1)->opcode() == Add
                && m_value->child(1)->child(1)->hasInt()) {
                Value* value = m_value->child(1)->child(0);
                Value* constant = m_value->child(1)->child(1);
                Value* otherValue = m_value->child(0);
                // This creates a duplicate add. That's dangerous but probably fine, see above.
                m_value->child(0) = insertOrReusePartOfAddress(Add, value, otherValue);
                m_value->child(1) = constant;
                m_changed = true;
                break;
            }
            
            // Turn this: Add(otherValue, ZExt32(Add(value, constant)))
            // Into this: Add(Add(ZExt32(value), otherValue), constant)
            if (tryTakeConstantOutOfExtendedSummand())
                break;

            // Turn this: Add(constant1, constant2)
            // Into this: constant1 + constant2
            if (Value* constantAdd = m_value->child(0)->addConstant(m_proc, m_value->child(1))) {
                replaceWithNewValue(constantAdd);
                break;
            }

            // Turn this: Integer Add(value, value)
            // Into this: Shl(value, 1)
            // This is a useful canonicalization. It's not meant to be a strength reduction.
            if (m_value->isInteger() && m_value->child(0) == m_value->child(1)) {
                replaceWithNew<Value>(
                    Shl, m_value->origin(), m_value->child(0),
                    m_insertionSet.insert<Const32Value>(m_index, m_value->origin(), 1));
                break;
            }

            // Turn this: Add(value, zero)
            // Into an Identity.
            if (m_value->child(1)->isInt(0)) {
                replaceWithIdentity(m_value->child(0));
                break;
            }

            if (m_value->isInteger()) {
                // Turn this: Integer Add(value, Neg(otherValue))
                // Into this: Sub(value, otherValue)
                if (m_value->child(1)->opcode() == Neg) {
                    replaceWithNew<Value>(Sub, m_value->origin(), m_value->child(0), m_value->child(1)->child(0));
                    break;
                }

                // Turn this: Integer Add(Neg(value), otherValue)
                // Into this: Sub(otherValue, value)
                if (m_value->child(0)->opcode() == Neg) {
                    replaceWithNew<Value>(Sub, m_value->origin(), m_value->child(1), m_value->child(0)->child(0));
                    break;
                }

                // Turn this: Integer Add(Sub(value, otherValue), otherValue)
                // Into this: value
                if (m_reducesWithRanges && m_value->child(0)->opcode() == Sub && m_value->child(0)->child(1) == m_value->child(1)) {
                    replaceWithIdentity(m_value->child(0)->child(0));
                    break;
                }
                if (m_reducesWithRanges && m_value->child(1)->opcode() == Sub && m_value->child(1)->child(1) == m_value->child(0)) {
                    replaceWithIdentity(m_value->child(1)->child(0));
                    break;
                }

                // Turn this: Integer Add(Sub(0, value), -1)
                // Into this: BitXor(value, -1)
                if (m_value->child(0)->opcode() == Sub
                    && m_value->child(1)->isInt(-1)
                    && m_value->child(0)->child(0)->isInt(0)) {
                    replaceWithNew<Value>(BitXor, m_value->origin(), m_value->child(0)->child(1), m_value->child(1));
                    break;
                }

                if (handleMulDistributivity())
                    break;
            }

            break;

        case Sub:
            if (tryAddIntegersBehindDoubles())
                break;

            // Turn this: Sub(BitXor(BitAnd(value, mask1), mask2), mask2)
            // Into this: SShr(Shl(value, amount), amount)
            // Conditions: 
            // 1. mask1 = (1 << width) - 1
            // 2. mask2 = 1 << (width - 1)
            // 3. amount = datasize - width
            // 4. 0 < width < datasize
            if (m_value->child(0)->opcode() == BitXor
                && m_value->child(0)->child(0)->opcode() == BitAnd
                && m_value->child(0)->child(0)->child(1)->hasInt()
                && m_value->child(0)->child(1)->hasInt()
                && m_value->child(1)->hasInt()) {
                uint64_t mask1 = m_value->child(0)->child(0)->child(1)->asInt();
                uint64_t mask2 = m_value->child(0)->child(1)->asInt();
                uint64_t mask3 = m_value->child(1)->asInt();
                uint64_t width = std::popcount(mask1);
                uint64_t datasize = m_value->child(0)->child(0)->type() == Int64 ? 64 : 32;
                bool isValidMask1 = mask1 && !(mask1 & (mask1 + 1)) && width < datasize;
                bool isValidMask2 = mask2 == mask3 && ((mask2 << 1) - 1) == mask1;
                if (isValidMask1 && isValidMask2) {
                    Value* amount = m_insertionSet.insert<Const32Value>(m_index, m_value->origin(), datasize - width);
                    Value* shlValue = m_insertionSet.insert<Value>(m_index, Shl, m_value->origin(), m_value->child(0)->child(0)->child(0), amount);
                    replaceWithNew<Value>(SShr, m_value->origin(), shlValue, amount);
                    break;
                }
            }

            // Turn this: Sub(constant1, constant2)
            // Into this: constant1 - constant2
            if (Value* constantSub = m_value->child(0)->subConstant(m_proc, m_value->child(1))) {
                replaceWithNewValue(constantSub);
                break;
            }

            if (m_value->isInteger()) {
                // Turn this: Sub(Neg(value), 1)
                // Into this: BitXor(value, -1)
                if (m_value->child(0)->opcode() == Neg && m_value->child(1)->isInt(1)) {
                    Value* minusOne;
                    if (m_value->child(0)->child(0)->type() == Int32)
                        minusOne = m_insertionSet.insert<Const32Value>(m_index, m_value->origin(), -1);
                    else
                        minusOne = m_insertionSet.insert<Const64Value>(m_index, m_value->origin(), -1);
                    replaceWithNew<Value>(BitXor, m_value->origin(), m_value->child(0)->child(0), minusOne);
                    break;
                }

                // Turn this: Sub(value, 0)
                // Into this: value
                if (m_value->child(1)->isInt(0)) {
                    replaceWithIdentity(m_value->child(0));
                    break;
                }

                // Turn this: Sub(value, constant)
                // Into this: Add(value, -constant)
                if (Value* negatedConstant = m_value->child(1)->negConstant(m_proc)) {
                    m_insertionSet.insertValue(m_index, negatedConstant);
                    replaceWithNew<Value>(
                        Add, m_value->origin(), m_value->child(0), negatedConstant);
                    break;
                }

                // Turn this: Sub(0, value)
                // Into this: Neg(value)
                if (m_value->child(0)->isInt(0)) {
                    replaceWithNew<Value>(Neg, m_value->origin(), m_value->child(1));
                    break;
                }

                // Turn this: Sub(value, value)
                // Into this: 0
                if (m_value->child(0) == m_value->child(1)) {
                    replaceWithNewValue(m_proc.addIntConstant(m_value, 0));
                    break;
                }

                // Turn this: Sub(value, Neg(otherValue))
                // Into this: Add(value, otherValue)
                if (m_value->child(1)->opcode() == Neg) {
                    replaceWithNew<Value>(Add, m_value->origin(), m_value->child(0), m_value->child(1)->child(0));
                    break;
                }

                // Turn this: Sub(Neg(value), value2)
                // Into this: Neg(Add(value, value2))
                if (m_value->child(0)->opcode() == Neg) {
                    replaceWithNew<Value>(Neg, m_value->origin(),
                        m_insertionSet.insert<Value>(m_index, Add, m_value->origin(), m_value->child(0)->child(0), m_value->child(1)));
                    break;
                }

                // Turn this: Sub(Sub(a, b), c)
                // Into this: Sub(a, Add(b, c))
                if (m_value->child(0)->opcode() == Sub) {
                    replaceWithNew<Value>(Sub, m_value->origin(), m_value->child(0)->child(0),
                        m_insertionSet.insert<Value>(m_index, Add, m_value->origin(), m_value->child(0)->child(1), m_value->child(1)));
                    break;
                }

                // Turn this: Sub(a, Sub(b, c))
                // Into this: Add(Sub(a, b), c)
                if (m_value->child(1)->opcode() == Sub) {
                    replaceWithNew<Value>(Add, m_value->origin(),
                        m_insertionSet.insert<Value>(m_index, Sub, m_value->origin(), m_value->child(0), m_value->child(1)->child(0)),
                        m_value->child(1)->child(1));
                    break;
                }

                // Turn this: Sub(Add(a, b), c)
                // Into this: Add(a, Sub(b, c))
                if (m_value->child(0)->opcode() == Add) {
                    replaceWithNew<Value>(Add, m_value->origin(), m_value->child(0)->child(0),
                        m_insertionSet.insert<Value>(m_index, Sub, m_value->origin(), m_value->child(0)->child(1), m_value->child(1)));
                    break;
                }

                if (handleMulDistributivity())
                    break;
            }

            break;

        case PurifyNaN:
            // Turn this: PurifyNaN(constant)
            // Into this: PNaN or constant
            if (Value* constant = m_value->child(0)->purifyNaNConstant(m_proc)) {
                replaceWithNewValue(constant);
                break;
            }

            switch (m_value->child(0)->opcode()) {
            case PurifyNaN: {
                replaceWithIdentity(m_value->child(0));
                break;
            }
            default:
                break;
            }
            break;
            
        case Neg:
            // Turn this: Neg(constant)
            // Into this: -constant
            if (Value* constant = m_value->child(0)->negConstant(m_proc)) {
                replaceWithNewValue(constant);
                break;
            }
            
            // Turn this: Neg(Neg(value))
            // Into this: value
            if (m_value->child(0)->opcode() == Neg) {
                replaceWithIdentity(m_value->child(0)->child(0));
                break;
            }

            if (m_value->isInteger()) {
                // Turn this: Integer Neg(Sub(value, otherValue))
                // Into this: Sub(otherValue, value)
                if (m_value->child(0)->opcode() == Sub) {
                    replaceWithNew<Value>(Sub, m_value->origin(), m_value->child(0)->child(1), m_value->child(0)->child(0));
                    break;
                }

                // Turn this: Integer Neg(Mul(value, c))
                // Into this: Mul(value, -c), as long as -c does not overflow
                if (m_value->child(0)->opcode() == Mul && m_value->child(0)->child(1)->hasInt()) {
                    int64_t factor = m_value->child(0)->child(1)->asInt();
                    if (m_value->type() == Int32 && factor != std::numeric_limits<int32_t>::min()) {
                        Value* newFactor = m_insertionSet.insert<Const32Value>(m_index, m_value->child(0)->child(1)->origin(), -factor);
                        replaceWithNew<Value>(Mul, m_value->origin(), m_value->child(0)->child(0), newFactor);
                    } else if (m_value->type() == Int64 && factor != std::numeric_limits<int64_t>::min()) {
                        Value* newFactor = m_insertionSet.insert<Const64Value>(m_index, m_value->child(0)->child(1)->origin(), -factor);
                        replaceWithNew<Value>(Mul, m_value->origin(), m_value->child(0)->child(0), newFactor);
                    }
                }
            }


            break;

        case Mul:
            handleCommutativity();

            // Turn this: Mul(constant1, constant2)
            // Into this: constant1 * constant2
            if (Value* value = m_value->child(0)->mulConstant(m_proc, m_value->child(1))) {
                replaceWithNewValue(value);
                break;
            }

            if (m_value->child(1)->hasInt()) {
                int64_t factor = m_value->child(1)->asInt();

                // Turn this: Mul(value, 0)
                // Into this: 0
                // Note that we don't do this for doubles because that's wrong. For example, -1 * 0
                // and 1 * 0 yield different results.
                if (!factor) {
                    replaceWithIdentity(m_value->child(1));
                    break;
                }

                // Turn this: Mul(value, 1)
                // Into this: value
                if (factor == 1) {
                    replaceWithIdentity(m_value->child(0));
                    break;
                }

                // Turn this: Mul(value, -1)
                // Into this: Neg(value)
                if (factor == -1) {
                    replaceWithNew<Value>(Neg, m_value->origin(), m_value->child(0));
                    break;
                }
                
                // Turn this: Mul(value, constant)
                // Into this: Shl(value, log2(constant))
                if (hasOneBitSet(factor)) {
                    unsigned shiftAmount = WTF::fastLog2(static_cast<uint64_t>(factor));
                    replaceWithNew<Value>(
                        Shl, m_value->origin(), m_value->child(0),
                        m_insertionSet.insert<Const32Value>(
                            m_index, m_value->origin(), shiftAmount));
                    break;
                }
            }

            if (m_value->isInteger()) {
                // Turn this: Integer Mul(value, Neg(otherValue))
                // Into this: Neg(Mul(value, otherValue))
                if (m_value->child(1)->opcode() == Neg) {
                    Value* newMul = m_insertionSet.insert<Value>(m_index, Mul, m_value->origin(), m_value->child(0), m_value->child(1)->child(0));
                    replaceWithNew<Value>(Neg, m_value->origin(), newMul);
                    break;
                }
                // Turn this: Integer Mul(Neg(value), otherValue)
                // Into this: Neg(Mul(value, value2))
                if (m_value->child(0)->opcode() == Neg) {
                    Value* newMul = m_insertionSet.insert<Value>(m_index, Mul, m_value->origin(), m_value->child(0)->child(0), m_value->child(1));
                    replaceWithNew<Value>(Neg, m_value->origin(), newMul);
                    break;
                }
            }

            if (m_value->isFP()) {
                if (m_value->child(1)->hasFloat()) {
                    uint32_t value = std::bit_cast<uint32_t>(m_value->child(1)->asFloat());
                    // Turn this: Mul(value, 2.0)
                    // Into this: Add(value, value)
                    if (value == std::bit_cast<uint32_t>(2.0f)) {
                        replaceWithNew<Value>(Add, m_value->origin(), m_value->child(0), m_value->child(0));
                        break;
                    }

                    // Turn this: Mul(value, -1.0)
                    // Into this: Sub(-0.0, value)
                    if (value == std::bit_cast<uint32_t>(-1.0f)) {
                        Value* constant = m_insertionSet.insert<ConstFloatValue>(m_index, m_value->origin(), -0.0f);
                        replaceWithNew<Value>(Sub, m_value->origin(), constant, m_value->child(0));
                        break;
                    }

                    // Turn this: Mul(value, -2.0)
                    // Into this: Sub(-0.0, Add(value, value))
                    // Both Mul and Sub(Add(...)) are arithmetic operations, so sNaN → qNaN behavior is preserved.
                    // We use Sub(-0.0, x) instead of Neg(x) because Neg is non-arithmetic and would not quiet sNaN.
                    if (value == std::bit_cast<uint32_t>(-2.0f)) {
                        Value* add = m_insertionSet.insert<Value>(m_index, Add, m_value->origin(), m_value->child(0), m_value->child(0));
                        Value* negZero = m_insertionSet.insert<ConstFloatValue>(m_index, m_value->origin(), -0.0f);
                        replaceWithNew<Value>(Sub, m_value->origin(), negZero, add);
                        break;
                    }
                }
                if (m_value->child(1)->hasDouble()) {
                    uint64_t value = std::bit_cast<uint64_t>(m_value->child(1)->asDouble());
                    // Turn this: Mul(value, 2.0)
                    // Into this: Add(value, value)
                    if (value == std::bit_cast<uint64_t>(2.0)) {
                        replaceWithNew<Value>(Add, m_value->origin(), m_value->child(0), m_value->child(0));
                        break;
                    }

                    // Turn this: Mul(value, -1.0)
                    // Into this: Sub(-0.0, value)
                    if (value == std::bit_cast<uint64_t>(-1.0)) {
                        Value* constant = m_insertionSet.insert<ConstDoubleValue>(m_index, m_value->origin(), -0.0);
                        replaceWithNew<Value>(Sub, m_value->origin(), constant, m_value->child(0));
                        break;
                    }

                    // Turn this: Mul(value, -2.0)
                    // Into this: Sub(-0.0, Add(value, value))
                    // Both Mul and Sub(Add(...)) are arithmetic operations, so sNaN → qNaN behavior is preserved.
                    // We use Sub(-0.0, x) instead of Neg(x) because Neg is non-arithmetic and would not quiet sNaN.
                    if (value == std::bit_cast<uint64_t>(-2.0)) {
                        Value* add = m_insertionSet.insert<Value>(m_index, Add, m_value->origin(), m_value->child(0), m_value->child(0));
                        Value* negZero = m_insertionSet.insert<ConstDoubleValue>(m_index, m_value->origin(), -0.0);
                        replaceWithNew<Value>(Sub, m_value->origin(), negZero, add);
                        break;
                    }
                }
            }
            break;

        case MulHigh:
            handleCommutativity();

            // Turn this: MulHigh(constant1, constant2)
            // Into this: (constant1 * constant2) >> shift
            if (Value* value = m_value->child(0)->mulHighConstant(m_proc, m_value->child(1))) {
                replaceWithNewValue(value);
                break;
            }
            break;

        case UMulHigh:
            handleCommutativity();

            // Turn this: UMulHigh(constant1, constant2)
            // Into this: (constant1 * constant2) >> shift
            if (Value* value = m_value->child(0)->uMulHighConstant(m_proc, m_value->child(1))) {
                replaceWithNewValue(value);
                break;
            }
            break;

        case Div:
            // Turn this: Div(constant1, constant2)
            // Into this: constant1 / constant2
            // Note that this uses Div<Chill> semantics. That's fine, because the rules for Div
            // are strictly weaker: it has corner cases where it's allowed to do anything it
            // likes.
            if (replaceWithNewValue(m_value->child(0)->divConstant(m_proc, m_value->child(1))))
                break;

            if (m_value->isFP()) {
                if (m_value->child(1)->hasFloat()) {
                    float divisor = m_value->child(1)->asFloat();
                    // Turn this: Div(value, -1.0)
                    // Into this: Sub(-0.0, value)
                    // Both Div and Sub are arithmetic operations, so sNaN → qNaN behavior is preserved.
                    // We use Sub(-0.0, x) instead of Neg(x) because Neg is non-arithmetic and would not quiet sNaN.
                    if (std::bit_cast<uint32_t>(divisor) == std::bit_cast<uint32_t>(-1.0f)) {
                        Value* negZero = m_insertionSet.insert<ConstFloatValue>(m_index, m_value->origin(), -0.0f);
                        replaceWithNew<Value>(Sub, m_value->origin(), negZero, m_value->child(0));
                        break;
                    }
                    // Turn this: Div(value, power_of_2)
                    // Into this: Mul(value, 1.0 / power_of_2)
                    // Both Div and Mul are arithmetic operations, so sNaN → qNaN behavior is preserved.
                    // All reciprocals of normal powers of two are exactly representable in IEEE 754.
                    if (std::isnormal(divisor) && (std::bit_cast<uint32_t>(divisor) & 0x007FFFFF) == 0) {
                        Value* reciprocal = m_insertionSet.insert<ConstFloatValue>(m_index, m_value->origin(), 1.0f / divisor);
                        replaceWithNew<Value>(Mul, m_value->origin(), m_value->child(0), reciprocal);
                        break;
                    }
                }
                if (m_value->child(1)->hasDouble()) {
                    double divisor = m_value->child(1)->asDouble();
                    // Turn this: Div(value, -1.0)
                    // Into this: Sub(-0.0, value)
                    // Both Div and Sub are arithmetic operations, so sNaN → qNaN behavior is preserved.
                    // We use Sub(-0.0, x) instead of Neg(x) because Neg is non-arithmetic and would not quiet sNaN.
                    if (std::bit_cast<uint64_t>(divisor) == std::bit_cast<uint64_t>(-1.0)) {
                        Value* negZero = m_insertionSet.insert<ConstDoubleValue>(m_index, m_value->origin(), -0.0);
                        replaceWithNew<Value>(Sub, m_value->origin(), negZero, m_value->child(0));
                        break;
                    }
                    // Turn this: Div(value, power_of_2)
                    // Into this: Mul(value, 1.0 / power_of_2)
                    // Both Div and Mul are arithmetic operations, so sNaN → qNaN behavior is preserved.
                    // All reciprocals of normal powers of two are exactly representable in IEEE 754.
                    if (std::isnormal(divisor) && (std::bit_cast<uint64_t>(divisor) & 0x000FFFFFFFFFFFFFULL) == 0) {
                        Value* reciprocal = m_insertionSet.insert<ConstDoubleValue>(m_index, m_value->origin(), 1.0 / divisor);
                        replaceWithNew<Value>(Mul, m_value->origin(), m_value->child(0), reciprocal);
                        break;
                    }
                }
            }

            if (m_value->child(1)->hasInt()) {
                switch (m_value->child(1)->asInt()) {
                case -1:
                    // Turn this: Div(value, -1)
                    // Into this: Neg(value)
                    replaceWithNew<Value>(Neg, m_value->origin(), m_value->child(0));
                    break;

                case 0:
                    // Turn this: Div(value, 0)
                    // Into this: 0
                    // We can do this because it's precisely correct for ChillDiv and for Div we
                    // are allowed to do whatever we want.
                    replaceWithIdentity(m_value->child(1));
                    break;

                case 1:
                    // Turn this: Div(value, 1)
                    // Into this: value
                    replaceWithIdentity(m_value->child(0));
                    break;

                default:
                    // Perform super comprehensive strength reduction of division. Currently we
                    // only do this for 32-bit divisions, since we need a high multiply
                    // operation. We emulate it using 64-bit multiply. We can't emulate 64-bit
                    // high multiply with a 128-bit multiply because we don't have a 128-bit
                    // multiply. We could do it with a patchpoint if we cared badly enough.

                    if (m_value->type() != Int32)
                        break;
                    
                    if (m_proc.optLevel() < 2)
                        break;

                    int32_t divisor = m_value->child(1)->asInt32();
                    DivisionMagic<int32_t> magic = computeSignedDivisionMagic(divisor);
                    Value* dividend = m_value->child(0);

                    Value* magicQuotient = nullptr;
                    if constexpr (isARM64() || isX86()) {
                        if (!(divisor > 0 && magic.magicMultiplier < 0) && !(divisor < 0 && magic.magicMultiplier > 0)) {
                            magicQuotient = m_insertionSet.insert<Value>(m_index, MulHigh, m_value->origin(),
                                dividend,
                                m_insertionSet.insert<Const32Value>(m_index, m_value->origin(), magic.magicMultiplier));
                        }
                    }

                    if (!magicQuotient) {
                        magicQuotient = m_insertionSet.insert<Value>(
                            m_index, Trunc, m_value->origin(),
                            m_insertionSet.insert<Value>(
                                m_index, ZShr, m_value->origin(),
                                m_insertionSet.insert<Value>(
                                    m_index, Mul, m_value->origin(),
                                    m_insertionSet.insert<Value>(
                                        m_index, SExt32, m_value->origin(), dividend),
                                    m_insertionSet.insert<Const64Value>(
                                        m_index, m_value->origin(), magic.magicMultiplier)),
                                m_insertionSet.insert<Const32Value>(
                                    m_index, m_value->origin(), 32)));
                    }

                    if (divisor > 0 && magic.magicMultiplier < 0) {
                        magicQuotient = m_insertionSet.insert<Value>(
                            m_index, Add, m_value->origin(), magicQuotient, dividend);
                    } else if (divisor < 0 && magic.magicMultiplier > 0) {
                        magicQuotient = m_insertionSet.insert<Value>(
                            m_index, Sub, m_value->origin(), magicQuotient, dividend);
                    }

                    if (magic.shift > 0) {
                        magicQuotient = m_insertionSet.insert<Value>(
                            m_index, SShr, m_value->origin(), magicQuotient,
                            m_insertionSet.insert<Const32Value>(
                                m_index, m_value->origin(), magic.shift));
                    }

                    replaceWithIdentity(
                        m_insertionSet.insert<Value>(
                            m_index, Add, m_value->origin(), magicQuotient,
                            m_insertionSet.insert<Value>(
                                m_index, ZShr, m_value->origin(), magicQuotient,
                                m_insertionSet.insert<Const32Value>(
                                    m_index, m_value->origin(), 31))));
                    break;
                }
                break;
            }
            break;

        case UDiv:
            // Turn this: UDiv(constant1, constant2)
            // Into this: constant1 / constant2
            if (replaceWithNewValue(m_value->child(0)->uDivConstant(m_proc, m_value->child(1))))
                break;

            if (m_value->child(1)->hasInt()) {
                switch (m_value->child(1)->asInt()) {
                case 0:
                    // Turn this: UDiv(value, 0)
                    // Into this: 0
                    // We can do whatever we want here so we might as well do the chill thing,
                    // in case we add chill versions of UDiv in the future.
                    replaceWithIdentity(m_value->child(1));
                    break;

                case 1:
                    // Turn this: UDiv(value, 1)
                    // Into this: value
                    replaceWithIdentity(m_value->child(0));
                    break;
                default:
                    // Perform comprehensive strength reduction for unsigned division.
                    // Currently we only do this for 32-bit divisions, since we need a high multiply
                    // operation. We emulate it using 64-bit multiply. We can't emulate 64-bit
                    // high multiply with a 128-bit multiply because we don't have a 128-bit
                    // multiply. We could do it with a patchpoint if we cared badly enough.

                    if (m_value->type() != Int32)
                        break;

                    if (m_proc.optLevel() < 2)
                        break;

                    uint32_t divisor = static_cast<uint32_t>(m_value->child(1)->asInt32());
                    DivisionMagic<uint32_t> magic = computeUnsignedDivisionMagic(divisor);
                    Value* dividend = m_value->child(0);

                    // Power of 2 case: magic.magicMultiplier == 0
                    // Turn this: UDiv(value, 2^k)
                    // Into this: ZShr(value, k)
                    if (!magic.magicMultiplier) {
                        ASSERT(!magic.add && !magic.preShift);
                        replaceWithNew<Value>(
                            ZShr, m_value->origin(), dividend,
                            m_insertionSet.insert<Const32Value>(
                                m_index, m_value->origin(), magic.shift));
                        break;
                    }

                    // Optimization for 33-bit magic constants on 64-bit targets
                    // (Mitsunari & Hoshino 2026). When magic.add is true, the full
                    // multiplier c = magicMultiplier | (1 << 32) is 33 bits. We fold c
                    // and the post-shift into a single UMulHigh64:
                    //   x / d = Trunc(UMulHigh64(ZExt32(x), c << (31 - shift)))
                    // This replaces 5 operations (mul + sub + 2 shifts + add) with 1 multiply.
                    // https://arxiv.org/abs/2604.07902
                    if (magic.add) {
                        if constexpr (isARM64() || isX86()) {
                            ASSERT(!magic.preShift);
                            uint64_t fullMagic = static_cast<uint64_t>(magic.magicMultiplier) | (1ULL << 32);
                            uint64_t shiftedMagic = fullMagic << (31 - magic.shift);
                            Value* ext = m_insertionSet.insert<Value>(m_index, ZExt32, m_value->origin(), dividend);
                            Value* mulHigh = m_insertionSet.insert<Value>(
                                m_index, UMulHigh, m_value->origin(), ext,
                                m_insertionSet.insert<Const64Value>(m_index, m_value->origin(), static_cast<int64_t>(shiftedMagic)));
                            replaceWithNew<Value>(Trunc, m_value->origin(), mulHigh);
                            break;
                        }
                    }

                    // Apply pre-shift if needed (for even divisor optimization)
                    if (magic.preShift > 0) {
                        dividend = m_insertionSet.insert<Value>(
                            m_index, ZShr, m_value->origin(), dividend,
                            m_insertionSet.insert<Const32Value>(
                                m_index, m_value->origin(), magic.preShift));
                    }

                    // Compute the high part of the multiplication: UMulHigh(dividend, magic)
                    Value* magicQuotient = nullptr;
                    if constexpr (isARM64() || isX86()) {
                        magicQuotient = m_insertionSet.insert<Value>(m_index, UMulHigh, m_value->origin(),
                            dividend,
                            m_insertionSet.insert<Const32Value>(m_index, m_value->origin(), magic.magicMultiplier));
                    }

                    if (!magicQuotient) {
                        // Fallback: use 64-bit multiply and extract high 32 bits
                        // UMulHigh(a, b) = (ZExt32(a) * ZExt32(b)) >> 32
                        magicQuotient = m_insertionSet.insert<Value>(
                            m_index, Trunc, m_value->origin(),
                            m_insertionSet.insert<Value>(
                                m_index, ZShr, m_value->origin(),
                                m_insertionSet.insert<Value>(
                                    m_index, Mul, m_value->origin(),
                                    m_insertionSet.insert<Value>(
                                        m_index, ZExt32, m_value->origin(), dividend),
                                    m_insertionSet.insert<Const64Value>(
                                        m_index, m_value->origin(), static_cast<uint64_t>(magic.magicMultiplier))),
                                m_insertionSet.insert<Const32Value>(
                                    m_index, m_value->origin(), 32)));
                    }

                    // If 'add' is true, we use the "round down" algorithm from Hacker's Delight:
                    // quotient = (((n - muluh(n,m)) >> 1) + muluh(n,m)) >> shift
                    if (magic.add) {
                        ASSERT(!magic.preShift); // preShift optimization should have eliminated the add case
                        Value* diff = m_insertionSet.insert<Value>(m_index, Sub, m_value->origin(), dividend, magicQuotient);
                        diff = m_insertionSet.insert<Value>(m_index, ZShr, m_value->origin(), diff, m_insertionSet.insert<Const32Value>(m_index, m_value->origin(), 1));
                        magicQuotient = m_insertionSet.insert<Value>(m_index, Add, m_value->origin(), diff, magicQuotient);
                    }

                    // Apply the final shift if needed
                    if (magic.shift > 0) {
                        magicQuotient = m_insertionSet.insert<Value>(
                            m_index, ZShr, m_value->origin(), magicQuotient,
                            m_insertionSet.insert<Const32Value>(
                                m_index, m_value->origin(), magic.shift));
                    }

                    replaceWithIdentity(magicQuotient);
                    break;
                }
            }
            break;

        case Mod:
            // Turn this: Mod(constant1, constant2)
            // Into this: constant1 % constant2
            // Note that this uses Mod<Chill> semantics.
            if (replaceWithNewValue(m_value->child(0)->modConstant(m_proc, m_value->child(1))))
                break;

            // Modulo by constant is more efficient if we turn it into Div, and then let Div get
            // optimized.
            if (m_value->child(1)->hasInt()) {
                switch (m_value->child(1)->asInt()) {
                case 0:
                    // Turn this: Mod(value, 0)
                    // Into this: 0
                    // This is correct according to ChillMod semantics.
                    replaceWithIdentity(m_value->child(1));
                    break;

                default:
                    if (m_proc.optLevel() < 2)
                        break;
                    
                    // Turn this: Mod(N, D)
                    // Into this: Sub(N, Mul(Div(N, D), D))
                    //
                    // This is a speed-up because we use our existing Div optimizations.
                    //
                    // Here's an easier way to look at it:
                    //     N % D = N - N / D * D
                    //
                    // Note that this does not work for D = 0 and ChillMod. The expected result is 0.
                    // That's why we have a special-case above.
                    //     X % 0 = X - X / 0 * 0 = X     (should be 0)
                    //
                    // This does work for the D = -1 special case.
                    //     -2^31 % -1 = -2^31 - -2^31 / -1 * -1
                    //                = -2^31 - -2^31 * -1
                    //                = -2^31 - -2^31
                    //                = 0

                    Kind divKind = Div;
                    divKind.setIsChill(m_value->isChill());

                    replaceWithIdentity(
                        m_insertionSet.insert<Value>(
                            m_index, Sub, m_value->origin(),
                            m_value->child(0),
                            m_insertionSet.insert<Value>(
                                m_index, Mul, m_value->origin(),
                                m_insertionSet.insert<Value>(
                                    m_index, divKind, m_value->origin(),
                                    m_value->child(0), m_value->child(1)),
                                m_value->child(1))));
                    break;
                }
                break;
            }
            
            break;

        case UMod:
            // Turn this: UMod(constant1, constant2)
            // Into this: constant1 % constant2
            replaceWithNewValue(m_value->child(0)->uModConstant(m_proc, m_value->child(1)));
            // FIXME: We should do what we do for Mod since the same principle applies here.
            // https://bugs.webkit.org/show_bug.cgi?id=164809
            break;

        case FMax:
            replaceWithNewValue(m_value->child(0)->fMaxConstant(m_proc, m_value->child(1)));
            break;

        case FMin:
            replaceWithNewValue(m_value->child(0)->fMinConstant(m_proc, m_value->child(1)));
            break;

        case BitAnd:
            handleCommutativity();

            // Turn this: BitAnd(constant1, constant2)
            // Into this: constant1 & constant2
            if (Value* constantBitAnd = m_value->child(0)->bitAndConstant(m_proc, m_value->child(1))) {
                replaceWithNewValue(constantBitAnd);
                break;
            }

            // Turn this: BitAnd(BitAnd(value, constant1), constant2)
            // Into this: BitAnd(value, constant1 & constant2).
            if (m_value->child(0)->opcode() == BitAnd) {
                Value* newConstant = m_value->child(1)->bitAndConstant(m_proc, m_value->child(0)->child(1));
                if (newConstant) {
                    m_insertionSet.insertValue(m_index, newConstant);
                    m_value->child(0) = m_value->child(0)->child(0);
                    m_value->child(1) = newConstant;
                    m_changed = true;
                }
            }

            // Turn this: BitAnd(valueX, valueX)
            // Into this: valueX.
            if (m_value->child(0) == m_value->child(1)) {
                replaceWithIdentity(m_value->child(0));
                break;
            }

            // Turn this: BitAnd(value, zero-constant)
            // Into this: zero-constant.
            if (m_value->child(1)->isInt(0)) {
                replaceWithIdentity(m_value->child(1));
                break;
            }

            // Turn this: BitAnd(ZShr(value, shiftAmount), mask)
            // Conditions:
            // 1. mask = (1 << width) - 1
            // 2. 0 <= shiftAmount < datasize
            // 3. 0 < width < datasize
            // 4. shiftAmount + width >= datasize
            // Into this: ZShr(value, shiftAmount)
            if (m_value->child(0)->opcode() == ZShr
                && m_value->child(0)->child(1)->hasInt()
                && m_value->child(0)->child(1)->asInt() >= 0
                && m_value->child(1)->hasInt()) {
                uint64_t shiftAmount = m_value->child(0)->child(1)->asInt();
                uint64_t mask = m_value->child(1)->asInt();
                bool isValidMask = mask && !(mask & (mask + 1));
                uint64_t datasize = m_value->child(0)->child(0)->type() == Int64 ? 64 : 32;
                uint64_t width = std::popcount(mask);
                if (shiftAmount < datasize && isValidMask && shiftAmount + width >= datasize) {
                    replaceWithIdentity(m_value->child(0));
                    break;
                }
            }

            // Turn this: BitAnd(Shl(value, shiftAmount), maskShift)
            // Into this: Shl(BitAnd(value, mask), shiftAmount)
            // Conditions:
            // 1. maskShift = mask << shiftAmount
            // 2. mask = (1 << width) - 1
            // 3. 0 <= shiftAmount < datasize
            // 4. 0 < width < datasize
            // 5. shiftAmount + width <= datasize
            if (m_value->child(0)->opcode() == Shl
                && m_value->child(0)->child(1)->hasInt()
                && m_value->child(0)->child(1)->asInt() >= 0
                && m_value->child(1)->hasInt()) {
                uint64_t shiftAmount = m_value->child(0)->child(1)->asInt();
                uint64_t maskShift = m_value->child(1)->asInt();
                uint64_t maskShiftAmount = WTF::ctz(maskShift);
                uint64_t mask = maskShift >> maskShiftAmount;
                uint64_t width = std::popcount(mask);
                uint64_t datasize = m_value->child(0)->child(0)->type() == Int64 ? 64 : 32;
                bool isValidShiftAmount = shiftAmount == maskShiftAmount && shiftAmount < datasize;
                bool isValidMask = mask && !(mask & (mask + 1)) && width < datasize;
                if (isValidShiftAmount && isValidMask && shiftAmount + width <= datasize) {
                    Value* maskValue;
                    if (datasize == 32)
                        maskValue = m_insertionSet.insert<Const32Value>(m_index, m_value->origin(), mask);
                    else
                        maskValue = m_insertionSet.insert<Const64Value>(m_index, m_value->origin(), mask);
                    Value* bitAnd = m_insertionSet.insert<Value>(m_index, BitAnd, m_value->origin(), m_value->child(0)->child(0), maskValue);
                    replaceWithNew<Value>(Shl, m_value->origin(), bitAnd, m_value->child(0)->child(1));
                    break;
                }
            }

            // Turn this: BitAnd(value, all-ones)
            // Into this: value.
            if ((m_value->type() == Int64 && m_value->child(1)->isInt64(std::numeric_limits<uint64_t>::max()))
                || (m_value->type() == Int32 && m_value->child(1)->isInt32(std::numeric_limits<uint32_t>::max()))) {
                replaceWithIdentity(m_value->child(0));
                break;
            }

            // Turn this: BitAnd(64-bit value, 32 ones)
            // Into this: ZExt32(Trunc(64-bit value))
            if (m_value->child(1)->isInt64(0xffffffffllu)) {
                Value* newValue = m_insertionSet.insert<Value>(
                    m_index, ZExt32, m_value->origin(),
                    m_insertionSet.insert<Value>(m_index, Trunc, m_value->origin(), m_value->child(0)));
                replaceWithIdentity(newValue);
                break;
            }

            // Turn this: BitAnd(SExt8(value), mask) where (mask & 0xffffff00) == 0
            // Into this: BitAnd(value, mask)
            if (m_value->child(0)->opcode() == SExt8 && m_value->child(1)->hasInt32()
                && !(m_value->child(1)->asInt32() & 0xffffff00)) {
                m_value->child(0) = m_value->child(0)->child(0);
                m_changed = true;
                break;
            }

            // Turn this: BitAnd(SExt16(value), mask) where (mask & 0xffff0000) == 0
            // Into this: BitAnd(value, mask)
            if (m_value->child(0)->opcode() == SExt16 && m_value->child(1)->hasInt32()
                && !(m_value->child(1)->asInt32() & 0xffff0000)) {
                m_value->child(0) = m_value->child(0)->child(0);
                m_changed = true;
                break;
            }

            // Turn this: BitAnd(SExt32(value), mask) where (mask & 0xffffffff00000000) == 0
            // Into this: BitAnd(ZExt32(value), mask)
            if (m_value->child(0)->opcode() == SExt32 && m_value->child(1)->hasInt64()
                && !(m_value->child(1)->asInt64() & 0xffffffff00000000llu)) {
                m_value->child(0) = m_insertionSet.insert<Value>(
                    m_index, ZExt32, m_value->origin(), m_value->child(0)->child(0));
                m_changed = true;
                break;
            }

            // Turn this: BitAnd(Op(value, constant1), constant2)
            //     where !(constant1 & constant2)
            //       and Op is BitOr or BitXor
            // into this: BitAnd(value, constant2)
            if (m_value->child(1)->hasInt()) {
                bool replaced = false;
                int64_t constant2 = m_value->child(1)->asInt();
                switch (m_value->child(0)->opcode()) {
                case BitOr:
                case BitXor:
                    if (m_value->child(0)->child(1)->hasInt()
                        && !(m_value->child(0)->child(1)->asInt() & constant2)) {
                        m_value->child(0) = m_value->child(0)->child(0);
                        m_changed = true;
                        replaced = true;
                        break;
                    }
                    break;
                default:
                    break;
                }
                if (replaced)
                    break;
            }

            // Turn this: BitAnd(BitXor(x1, allOnes), BitXor(x2, allOnes)
            // Into this: BitXor(BitOr(x1, x2), allOnes)
            // By applying De Morgan laws
            if (m_value->child(0)->opcode() == BitXor
                && m_value->child(1)->opcode() == BitXor
                && ((m_value->type() == Int64
                        && m_value->child(0)->child(1)->isInt64(std::numeric_limits<uint64_t>::max())
                        && m_value->child(1)->child(1)->isInt64(std::numeric_limits<uint64_t>::max()))
                    || (m_value->type() == Int32
                        && m_value->child(0)->child(1)->isInt32(std::numeric_limits<uint32_t>::max())
                        && m_value->child(1)->child(1)->isInt32(std::numeric_limits<uint32_t>::max())))) {
                Value* bitOr = m_insertionSet.insert<Value>(m_index, BitOr, m_value->origin(), m_value->child(0)->child(0), m_value->child(1)->child(0));
                replaceWithNew<Value>(BitXor, m_value->origin(), bitOr, m_value->child(1)->child(1));
                break;
            }

            // Turn this: BitAnd(BitXor(x, allOnes), c)
            // Into this: BitXor(BitOr(x, ~c), allOnes)
            // This is a variation on the previous optimization, treating c as if it were BitXor(~c, allOnes)
            // It does not reduce the number of operations, but provides some normalization (we try to get BitXor by allOnes at the outermost point), and some chance to float Xors to a place where they might get eliminated.
            if (m_value->child(0)->opcode() == BitXor
                && m_value->child(1)->hasInt()
                && ((m_value->type() == Int64
                        && m_value->child(0)->child(1)->isInt64(std::numeric_limits<uint64_t>::max()))
                    || (m_value->type() == Int32
                        && m_value->child(0)->child(1)->isInt32(std::numeric_limits<uint32_t>::max())))) {
                Value* newConstant = m_value->child(1)->bitXorConstant(m_proc, m_value->child(0)->child(1));
                ASSERT(newConstant);
                m_insertionSet.insertValue(m_index, newConstant);
                Value* bitOr = m_insertionSet.insert<Value>(m_index, BitOr, m_value->origin(), m_value->child(0)->child(0), newConstant);
                replaceWithNew<Value>(BitXor, m_value->origin(), bitOr, m_value->child(0)->child(1));
                break;
            }

            break;

        case BitOr:
            handleCommutativity();

            // Turn this: BitOr(constant1, constant2)
            // Into this: constant1 | constant2
            if (Value* constantBitOr = m_value->child(0)->bitOrConstant(m_proc, m_value->child(1))) {
                replaceWithNewValue(constantBitOr);
                break;
            }

            // Turn this: BitOr(BitOr(value, constant1), constant2)
            // Into this: BitOr(value, constant1 | constant2).
            if (m_value->child(0)->opcode() == BitOr) {
                Value* newConstant = m_value->child(1)->bitOrConstant(m_proc, m_value->child(0)->child(1));
                if (newConstant) {
                    m_insertionSet.insertValue(m_index, newConstant);
                    m_value->child(0) = m_value->child(0)->child(0);
                    m_value->child(1) = newConstant;
                    m_changed = true;
                }
            }

            // Turn this: BitOr(valueX, valueX)
            // Into this: valueX.
            if (m_value->child(0) == m_value->child(1)) {
                replaceWithIdentity(m_value->child(0));
                break;
            }

            // Turn this: BitOr(value, zero-constant)
            // Into this: value.
            if (m_value->child(1)->isInt(0)) {
                replaceWithIdentity(m_value->child(0));
                break;
            }

            // Turn this: BitOr(value, all-ones)
            // Into this: all-ones.
            if ((m_value->type() == Int64 && m_value->child(1)->isInt64(std::numeric_limits<uint64_t>::max()))
                || (m_value->type() == Int32 && m_value->child(1)->isInt32(std::numeric_limits<uint32_t>::max()))) {
                replaceWithIdentity(m_value->child(1));
                break;
            }

            // Turn this: BitOr(BitXor(x1, allOnes), BitXor(x2, allOnes)
            // Into this: BitXor(BitAnd(x1, x2), allOnes)
            // By applying De Morgan laws
            if (m_value->child(0)->opcode() == BitXor
                && m_value->child(1)->opcode() == BitXor
                && ((m_value->type() == Int64
                        && m_value->child(0)->child(1)->isInt64(std::numeric_limits<uint64_t>::max())
                        && m_value->child(1)->child(1)->isInt64(std::numeric_limits<uint64_t>::max()))
                    || (m_value->type() == Int32
                        && m_value->child(0)->child(1)->isInt32(std::numeric_limits<uint32_t>::max())
                        && m_value->child(1)->child(1)->isInt32(std::numeric_limits<uint32_t>::max())))) {
                Value* bitAnd = m_insertionSet.insert<Value>(m_index, BitAnd, m_value->origin(), m_value->child(0)->child(0), m_value->child(1)->child(0));
                replaceWithNew<Value>(BitXor, m_value->origin(), bitAnd, m_value->child(1)->child(1));
                break;
            }

            // Turn this: BitOr(BitXor(x, allOnes), c)
            // Into this: BitXor(BitAnd(x, ~c), allOnes)
            // This is a variation on the previous optimization, treating c as if it were BitXor(~c, allOnes)
            // It does not reduce the number of operations, but provides some normalization (we try to get BitXor by allOnes at the outermost point), and some chance to float Xors to a place where they might get eliminated.
            if (m_value->child(0)->opcode() == BitXor
                && m_value->child(1)->hasInt()
                && ((m_value->type() == Int64
                        && m_value->child(0)->child(1)->isInt64(std::numeric_limits<uint64_t>::max()))
                    || (m_value->type() == Int32
                        && m_value->child(0)->child(1)->isInt32(std::numeric_limits<uint32_t>::max())))) {
                Value* newConstant = m_value->child(1)->bitXorConstant(m_proc, m_value->child(0)->child(1));
                ASSERT(newConstant);
                m_insertionSet.insertValue(m_index, newConstant);
                Value* bitAnd = m_insertionSet.insert<Value>(m_index, BitAnd, m_value->origin(), m_value->child(0)->child(0), newConstant);
                replaceWithNew<Value>(BitXor, m_value->origin(), bitAnd, m_value->child(0)->child(1));
                break;
            }

            if (handleBitAndDistributivity())
                break;

            if (handleRotateFromShiftXorOr())
                break;

            break;

        case BitXor:
            handleCommutativity();

            // Turn this: BitXor(constant1, constant2)
            // Into this: constant1 ^ constant2
            if (Value* constantBitXor = m_value->child(0)->bitXorConstant(m_proc, m_value->child(1))) {
                replaceWithNewValue(constantBitXor);
                break;
            }

            // Turn this: BitXor(BitXor(value, constant1), constant2)
            // Into this: BitXor(value, constant1 ^ constant2).
            if (m_value->child(0)->opcode() == BitXor) {
                Value* newConstant = m_value->child(1)->bitXorConstant(m_proc, m_value->child(0)->child(1));
                if (newConstant) {
                    m_insertionSet.insertValue(m_index, newConstant);
                    m_value->child(0) = m_value->child(0)->child(0);
                    m_value->child(1) = newConstant;
                    m_changed = true;
                }
            }

            // Turn this: BitXor(compare, 1)
            // Into this: invertedCompare
            if (m_value->child(1)->isInt32(1)) {
                if (Value* invertedCompare = m_value->child(0)->invertedCompare(m_proc)) {
                    replaceWithNewValue(invertedCompare);
                    break;
                }
            }

            // Turn this: BitXor(valueX, valueX)
            // Into this: zero-constant.
            if (m_value->child(0) == m_value->child(1)) {
                replaceWithNewValue(m_proc.addIntConstant(m_value, 0));
                break;
            }

            // Turn this: BitXor(value, zero-constant)
            // Into this: value.
            if (m_value->child(1)->isInt(0)) {
                replaceWithIdentity(m_value->child(0));
                break;
            }
                
            if (handleBitAndDistributivity())
                break;

            if (handleRotateFromShiftXorOr())
                break;

            break;

        case Shl:
            maskConstantShiftAmount();

            // Turn this: Shl(constant1, constant2)
            // Into this: constant1 << constant2
            if (Value* constant = m_value->child(0)->shlConstant(m_proc, m_value->child(1))) {
                replaceWithNewValue(constant);
                break;
            }

            // Turn this: Shl(<S|Z>Shr(@x, @const), @const)
            // Into this: BitAnd(@x, -(1<<@const))
            if ((m_value->child(0)->opcode() == SShr || m_value->child(0)->opcode() == ZShr)
                && m_value->child(0)->child(1)->hasInt()
                && m_value->child(1)->hasInt()
                && m_value->child(0)->child(1)->asInt() == m_value->child(1)->asInt()) {
                int shiftAmount = m_value->child(1)->asInt() & (m_value->type() == Int32 ? 31 : 63);
                Value* newConst = m_proc.addIntConstant(m_value, - static_cast<int64_t>(1ull << shiftAmount));
                m_insertionSet.insertValue(m_index, newConst);
                replaceWithNew<Value>(BitAnd, m_value->origin(), m_value->child(0)->child(0), newConst);
                break;
            }

            // Turn this: Shl(Add(value, constant1), constant2)
            // Into this: Add(Shl(value, constant2), constant1 << constant2)
            if (m_proc.policy().loops.unrolls
                && m_value->child(0)->opcode() == Add
                && m_value->child(0)->child(1)->hasInt()
                && m_value->child(1)->hasInt32()) {
                Value* shifted = insertOrReusePartOfAddress(Shl, m_value->child(0)->child(0), m_value->child(1));
                Value* constant = m_value->child(0)->child(1)->shlConstant(m_proc, m_value->child(1));
                m_insertionSet.insertValue(m_index, constant);
                replaceWithNew<Value>(Add, m_value->origin(), shifted, constant);
                break;
            }

            // Turn this: Shl(ZExt32(Add(value, constant1)), constant2)
            // Into this: Add(Shl(ZExt32(value), constant2), constant1 << constant2)
            if (std::optional<ExtendedSum> sum = sumBehindZeroExtension(m_value->child(0), true); sum && m_value->child(1)->hasInt32()) {
                Value* shifted = insertOrReusePartOfAddress(Shl, insertOrReuse(ZExt32, sum->value), m_value->child(1));
                Value* constant = m_insertionSet.insert<Const64Value>(m_index, m_value->origin(), sum->constant)->shlConstant(m_proc, m_value->child(1));
                m_insertionSet.insertValue(m_index, constant);
                replaceWithNew<Value>(Add, m_value->origin(), shifted, constant);
                break;
            }

            handleShiftAmount();
            break;

        case SShr:
            maskConstantShiftAmount();

            // Turn this: SShr(constant1, constant2)
            // Into this: constant1 >> constant2
            if (Value* constant = m_value->child(0)->sShrConstant(m_proc, m_value->child(1))) {
                replaceWithNewValue(constant);
                break;
            }

            if (m_value->child(1)->hasInt32()
                && m_value->child(0)->opcode() == Shl
                && m_value->child(0)->child(1)->hasInt32()
                && m_value->child(1)->asInt32() == m_value->child(0)->child(1)->asInt32()) {
                switch (m_value->child(1)->asInt32()) {
                case 16:
                    if (m_value->type() == Int32) {
                        // Turn this: SShr(Shl(value, 16), 16)
                        // Into this: SExt16(value)
                        replaceWithNew<Value>(SExt16, m_value->origin(), m_value->child(0)->child(0));
                    }
                    break;

                case 24:
                    if (m_value->type() == Int32) {
                        // Turn this: SShr(Shl(value, 24), 24)
                        // Into this: SExt8(value)
                        replaceWithNew<Value>(SExt8, m_value->origin(), m_value->child(0)->child(0));
                    }
                    break;

                case 32:
                    if (m_value->type() == Int64) {
                        // Turn this: SShr(Shl(value, 32), 32)
                        // Into this: SExt32(Trunc(value))
                        replaceWithNew<Value>(
                            SExt32, m_value->origin(),
                            m_insertionSet.insert<Value>(
                                m_index, Trunc, m_value->origin(),
                                m_value->child(0)->child(0)));
                    }
                    break;

                case 48:
                    if (m_value->type() == Int64) {
                        // Turn this: SShr(Shl(value, 48), 48)
                        // Into this: SExt16To64(Trunc(value))
                        replaceWithNew<Value>(
                            SExt16To64, m_value->origin(),
                            m_insertionSet.insert<Value>(
                                m_index, Trunc, m_value->origin(),
                                m_value->child(0)->child(0)));
                    }
                    break;

                case 56:
                    if (m_value->type() == Int64) {
                        // Turn this: SShr(Shl(value, 56), 56)
                        // Into this: SExt8To64(Trunc(value))
                        replaceWithNew<Value>(
                            SExt8To64, m_value->origin(),
                            m_insertionSet.insert<Value>(
                                m_index, Trunc, m_value->origin(),
                                m_value->child(0)->child(0)));
                    }
                    break;

                default:
                    break;
                }

                if (m_value->opcode() != SShr)
                    break;
            }

            // Turn this: SShr(Mul(value, constant << amount), amount)
            // Into this: Mul(value, constant)
            // This is exact when the Mul cannot overflow.
            if (m_value->child(1)->hasInt32()
                && m_value->child(0)->opcode() == Mul
                && m_value->child(0)->child(1)->hasInt()) {
                int32_t amount = m_value->child(1)->asInt32();
                Value* multiply = m_value->child(0);
                int64_t multiplier = multiply->child(1)->asInt();
                if (amount > 0
                    && static_cast<size_t>(amount) < sizeofType(m_value->type()) * 8
                    && !(multiplier & ((static_cast<int64_t>(1) << amount) - 1))
                    && !rangeFor(multiply->child(0)).couldOverflowMul(rangeFor(multiply->child(1)), m_value->type())) {
                    replaceWithNew<Value>(Mul, m_value->origin(), multiply->child(0),
                        m_insertionSet.insertIntConstant(m_index, m_value, multiplier >> amount));
                    break;
                }
            }

            handleShiftAmount();
            break;

        case ZShr:
            maskConstantShiftAmount();

            // Turn this: ZShr(constant1, constant2)
            // Into this: (unsigned)constant1 >> constant2
            if (Value* constant = m_value->child(0)->zShrConstant(m_proc, m_value->child(1))) {
                replaceWithNewValue(constant);
                break;
            }

            // Turn this: ZShr(Shl(value, amount)), amount)
            // Into this: BitAnd(value, mask)
            // Conditions:
            // 1. 0 <= amount < datasize
            // 2. width = datasize - amount
            // 3. mask is !(mask & (mask + 1)) where bitCount(mask) == width
            if (m_value->child(0)->opcode() == Shl
                && m_value->child(0)->child(1)->hasInt()
                && m_value->child(0)->child(1)->asInt() >= 0
                && m_value->child(1)->hasInt()
                && m_value->child(1)->asInt() >= 0) {
                uint64_t amount1 = m_value->child(0)->child(1)->asInt();
                uint64_t amount2 = m_value->child(1)->asInt();
                uint64_t datasize = m_value->child(0)->child(0)->type() == Int64 ? 64 : 32;
                if (amount1 == amount2 && amount1 < datasize) {
                    uint64_t width = datasize - amount1;
                    uint64_t mask = (1ULL << width) - 1ULL;
                    Value* maskValue;
                    if (datasize == 32)
                        maskValue = m_insertionSet.insert<Const32Value>(m_index, m_value->origin(), mask);
                    else
                        maskValue = m_insertionSet.insert<Const64Value>(m_index, m_value->origin(), mask);
                    replaceWithNew<Value>(BitAnd, m_value->origin(), m_value->child(0)->child(0), maskValue);
                    break;
                }
            }

            // Turn this: ZShr(BitAnd(value, maskShift), shiftAmount)
            // Into this: BitAnd(ZShr(value, shiftAmount), mask)
            // Conditions:
            // 1. maskShift = mask << shiftAmount
            // 2. mask = (1 << width) - 1
            // 3. 0 <= shiftAmount < datasize
            // 4. 0 < width < datasize
            // 5. shiftAmount + width <= datasize
            if (m_value->child(0)->opcode() == BitAnd
                && m_value->child(0)->child(1)->hasInt()
                && m_value->child(1)->hasInt()
                && m_value->child(1)->asInt() >= 0) {
                uint64_t shiftAmount = m_value->child(1)->asInt();
                uint64_t maskShift = m_value->child(0)->child(1)->asInt();
                uint64_t maskShiftAmount = WTF::ctz(maskShift);
                uint64_t mask = maskShift >> maskShiftAmount;
                uint64_t width = std::popcount(mask);
                uint64_t datasize = m_value->child(0)->child(0)->type() == Int64 ? 64 : 32;
                bool isValidShiftAmount = maskShiftAmount == shiftAmount && shiftAmount < datasize;
                bool isValidMask = mask && !(mask & (mask + 1)) && width < datasize;
                if (isValidShiftAmount && isValidMask && shiftAmount + width <= datasize) {
                    Value* maskValue;
                    if (datasize == 32)
                        maskValue = m_insertionSet.insert<Const32Value>(m_index, m_value->origin(), mask);
                    else
                        maskValue = m_insertionSet.insert<Const64Value>(m_index, m_value->origin(), mask);
                    Value* shiftValue = m_insertionSet.insert<Value>(m_index, ZShr, m_value->origin(), m_value->child(0)->child(0), m_value->child(1));
                    replaceWithNew<Value>(BitAnd, m_value->origin(), shiftValue, maskValue);
                    break;
                }
            }

            handleShiftAmount();
            break;

        case RotR:
            maskConstantShiftAmount();

            // Turn this: RotR(constant1, constant2)
            // Into this: (constant1 >> constant2) | (constant1 << sizeof(constant1) * 8 - constant2)
            if (Value* constant = m_value->child(0)->rotRConstant(m_proc, m_value->child(1))) {
                replaceWithNewValue(constant);
                break;
            }

            handleShiftAmount();
            break;

        case RotL:
            maskConstantShiftAmount();

            // Turn this: RotL(constant1, constant2)
            // Into this: (constant1 << constant2) | (constant1 >> sizeof(constant1) * 8 - constant2)
            if (Value* constant = m_value->child(0)->rotLConstant(m_proc, m_value->child(1))) {
                replaceWithNewValue(constant);
                break;
            }

            handleShiftAmount();
            break;

        case PopCount:
            // Turn this: PopCount(constant)
            // Into this: the number of bits set in constant
            if (m_value->child(0)->hasInt32()) {
                replaceWithNewValue(m_proc.addIntConstant(m_value, std::popcount(static_cast<uint32_t>(m_value->child(0)->asInt32()))));
                break;
            }
            if (m_value->child(0)->hasInt64()) {
                replaceWithNewValue(m_proc.addIntConstant(m_value, std::popcount(static_cast<uint64_t>(m_value->child(0)->asInt64()))));
                break;
            }
            break;

        case Abs:
            // Turn this: Abs(constant)
            // Into this: fabs<value->type()>(constant)
            if (Value* constant = m_value->child(0)->absConstant(m_proc)) {
                replaceWithNewValue(constant);
                break;
            }

            // Turn this: Abs(Abs(value))
            // Into this: Abs(value)
            if (m_value->child(0)->opcode() == Abs) {
                replaceWithIdentity(m_value->child(0));
                break;
            }
                
            // Turn this: Abs(Neg(value))
            // Into this: Abs(value)
            if (m_value->child(0)->opcode() == Neg) {
                m_value->child(0) = m_value->child(0)->child(0);
                m_changed = true;
                break;
            }

            // Turn this: Abs(BitwiseCast(value))
            // Into this: BitwiseCast(And(value, mask-top-bit))
            if (m_value->child(0)->opcode() == BitwiseCast) {
                Value* mask;
                if (m_value->type() == Double)
                    mask = m_insertionSet.insert<Const64Value>(m_index, m_value->origin(), ~(1ll << 63));
                else
                    mask = m_insertionSet.insert<Const32Value>(m_index, m_value->origin(), ~(1l << 31));

                Value* bitAnd = m_insertionSet.insert<Value>(m_index, BitAnd, m_value->origin(),
                    m_value->child(0)->child(0),
                    mask);
                Value* cast = m_insertionSet.insert<Value>(m_index, BitwiseCast, m_value->origin(), bitAnd);
                replaceWithIdentity(cast);
                break;
            }
            break;

        case Ceil:
            // Turn this: Ceil(constant)
            // Into this: ceil<value->type()>(constant)
            if (Value* constant = m_value->child(0)->ceilConstant(m_proc)) {
                replaceWithNewValue(constant);
                break;
            }

            // Turn this: Ceil(roundedValue)
            // Into this: roundedValue
            if (m_value->child(0)->isRounded()) {
                replaceWithIdentity(m_value->child(0));
                break;
            }
            break;

        case FTrunc:
            // Turn this: FTrunc(constant)
            // Into this: trunc<value->type()>(constant)
            if (Value* constant = m_value->child(0)->fTruncConstant(m_proc)) {
                replaceWithNewValue(constant);
                break;
            }

            // Turn this: FTrunc(roundedValue)
            // Into this: roundedValue
            if (m_value->child(0)->isRounded()) {
                replaceWithIdentity(m_value->child(0));
                break;
            }
            break;

        case Floor:
            // Turn this: Floor(constant)
            // Into this: floor<value->type()>(constant)
            if (Value* constant = m_value->child(0)->floorConstant(m_proc)) {
                replaceWithNewValue(constant);
                break;
            }

            // Turn this: Floor(roundedValue)
            // Into this: roundedValue
            if (m_value->child(0)->isRounded()) {
                replaceWithIdentity(m_value->child(0));
                break;
            }
            break;

        case Sqrt:
            // Turn this: Sqrt(constant)
            // Into this: sqrt<value->type()>(constant)
            if (Value* constant = m_value->child(0)->sqrtConstant(m_proc)) {
                replaceWithNewValue(constant);
                break;
            }
            break;

        case BitwiseCast:
            // Turn this: BitwiseCast(constant)
            // Into this: std::bit_cast<value->type()>(constant)
            if (Value* constant = m_value->child(0)->bitwiseCastConstant(m_proc)) {
                replaceWithNewValue(constant);
                break;
            }

            // Turn this: BitwiseCast(BitwiseCast(value))
            // Into this: value
            if (m_value->child(0)->opcode() == BitwiseCast) {
                replaceWithIdentity(m_value->child(0)->child(0));
                break;
            }
            break;

        case SExt8:
            // Turn this: SExt8(constant)
            // Into this: static_cast<int8_t>(constant)
            if (m_value->child(0)->hasInt32()) {
                int32_t result = static_cast<int8_t>(m_value->child(0)->asInt32());
                replaceWithNewValue(m_proc.addIntConstant(m_value, result));
                break;
            }

            // Turn this: SExt8(SExt8(value))
            //   or this: SExt8(SExt16(value))
            // Into this: SExt8(value)
            if (m_value->child(0)->opcode() == SExt8 || m_value->child(0)->opcode() == SExt16) {
                m_value->child(0) = m_value->child(0)->child(0);
                m_changed = true;
            }

            if (m_value->child(0)->opcode() == BitAnd && m_value->child(0)->child(1)->hasInt32()) {
                Value* input = m_value->child(0)->child(0);
                int32_t mask = m_value->child(0)->child(1)->asInt32();
                
                // Turn this: SExt8(BitAnd(input, mask)) where (mask & 0xff) == 0xff
                // Into this: SExt8(input)
                if ((mask & 0xff) == 0xff) {
                    m_value->child(0) = input;
                    m_changed = true;
                    break;
                }
                
                // Turn this: SExt8(BitAnd(input, mask)) where (mask & 0x80) == 0
                // Into this: BitAnd(input, const & 0x7f)
                if (!(mask & 0x80)) {
                    replaceWithNew<Value>(
                        BitAnd, m_value->origin(), input,
                        m_insertionSet.insert<Const32Value>(
                            m_index, m_value->origin(), mask & 0x7f));
                    break;
                }
            }
            
            if (!m_proc.hasQuirks()) {
                // Turn this: SExt8(AtomicXchg___)
                // Into this: AtomicXchg___
                if (isAtomicXchg(m_value->child(0)->opcode())
                    && m_value->child(0)->as<AtomicValue>()->accessWidth() == Width8) {
                    replaceWithIdentity(m_value->child(0));
                    break;
                }
            }
            break;

        case SExt16:
            // Turn this: SExt16(constant)
            // Into this: static_cast<int16_t>(constant)
            if (m_value->child(0)->hasInt32()) {
                int32_t result = static_cast<int16_t>(m_value->child(0)->asInt32());
                replaceWithNewValue(m_proc.addIntConstant(m_value, result));
                break;
            }

            // Turn this: SExt16(SExt16(value))
            // Into this: SExt16(value)
            if (m_value->child(0)->opcode() == SExt16) {
                m_value->child(0) = m_value->child(0)->child(0);
                m_changed = true;
            }

            // Turn this: SExt16(SExt8(value))
            // Into this: SExt8(value)
            if (m_value->child(0)->opcode() == SExt8) {
                replaceWithIdentity(m_value->child(0));
                break;
            }

            if (m_value->child(0)->opcode() == BitAnd && m_value->child(0)->child(1)->hasInt32()) {
                Value* input = m_value->child(0)->child(0);
                int32_t mask = m_value->child(0)->child(1)->asInt32();
                
                // Turn this: SExt16(BitAnd(input, mask)) where (mask & 0xffff) == 0xffff
                // Into this: SExt16(input)
                if ((mask & 0xffff) == 0xffff) {
                    m_value->child(0) = input;
                    m_changed = true;
                    break;
                }
                
                // Turn this: SExt16(BitAnd(input, mask)) where (mask & 0x8000) == 0
                // Into this: BitAnd(input, const & 0x7fff)
                if (!(mask & 0x8000)) {
                    replaceWithNew<Value>(
                        BitAnd, m_value->origin(), input,
                        m_insertionSet.insert<Const32Value>(
                            m_index, m_value->origin(), mask & 0x7fff));
                    break;
                }
            }

            if (!m_proc.hasQuirks()) {
                // Turn this: SExt16(AtomicXchg___)
                // Into this: AtomicXchg___
                if (isAtomicXchg(m_value->child(0)->opcode())
                    && m_value->child(0)->as<AtomicValue>()->accessWidth() == Width16) {
                    replaceWithIdentity(m_value->child(0));
                    break;
                }
            }
            break;

        case SExt8To64:
            // Turn this: SExt8To64(constant)
            // Into this: static_cast<int8_t>(constant)
            if (m_value->child(0)->hasInt32()) {
                int64_t result = static_cast<int8_t>(m_value->child(0)->asInt32());
                replaceWithNewValue(m_proc.addIntConstant(m_value, result));
                break;
            }

            // Turn this: SExt8To64(SExt8(value))
            //   or this: SExt8To64(SExt16(value))
            // Into this: SExt8To64(value)
            if (m_value->child(0)->opcode() == SExt8 || m_value->child(0)->opcode() == SExt16) {
                m_value->child(0) = m_value->child(0)->child(0);
                m_changed = true;
            }

            if (m_value->child(0)->opcode() == BitAnd && m_value->child(0)->child(1)->hasInt32()) {
                Value* input = m_value->child(0)->child(0);
                int32_t mask = m_value->child(0)->child(1)->asInt32();

                // Turn this: SExt8To64(BitAnd(input, mask)) where (mask & 0xff) == 0xff
                // Into this: SExt8To64(input)
                if ((mask & 0xff) == 0xff) {
                    m_value->child(0) = input;
                    m_changed = true;
                    break;
                }

                // Turn this: SExt8To64(BitAnd(input, mask)) where (mask & 0x80) == 0
                // Into this: ZExt32(BitAnd(input, mask & 0x7f))
                if (!(mask & 0x80)) {
                    Const32Value* maskValue = m_insertionSet.insert<Const32Value>(m_index, m_value->origin(), mask & 0x7f);
                    Value* bitAndValue = m_insertionSet.insert<Value>(m_index, BitAnd, m_value->origin(), input, maskValue);
                    replaceWithNew<Value>(ZExt32, m_value->origin(), bitAndValue);
                    break;
                }
            }
            break;

        case SExt16To64:
            // Turn this: SExt16To64(constant)
            // Into this: static_cast<int16_t>(constant)
            if (m_value->child(0)->hasInt32()) {
                int64_t result = static_cast<int16_t>(m_value->child(0)->asInt32());
                replaceWithNewValue(m_proc.addIntConstant(m_value, result));
                break;
            }

            // Turn this: SExt16To64(SExt16(value))
            // Into this: SExt16To64(value)
            if (m_value->child(0)->opcode() == SExt16) {
                m_value->child(0) = m_value->child(0)->child(0);
                m_changed = true;
            }

            // Turn this: SExt16To64(SExt8(value))
            // Into this: SExt8To64(value)
            if (m_value->child(0)->opcode() == SExt8) {
                replaceWithNew<Value>(SExt8To64, m_value->origin(), m_value->child(0));
                break;
            }

            if (m_value->child(0)->opcode() == BitAnd && m_value->child(0)->child(1)->hasInt32()) {
                Value* input = m_value->child(0)->child(0);
                int32_t mask = m_value->child(0)->child(1)->asInt32();

                // Turn this: SExt16To64(BitAnd(input, mask)) where (mask & 0xffff) == 0xffff
                // Into this: SExt16To64(input)
                if ((mask & 0xffff) == 0xffff) {
                    m_value->child(0) = input;
                    m_changed = true;
                    break;
                }

                // Turn this: SExt16To64(BitAnd(input, mask)) where (mask & 0x8000) == 0
                // Into this: ZExt32(BitAnd(input, mask & 0x7fff))
                if (!(mask & 0x8000)) {
                    Const32Value* maskValue = m_insertionSet.insert<Const32Value>(m_index, m_value->origin(), mask & 0x7fff);
                    Value* bitAndValue = m_insertionSet.insert<Value>(m_index, BitAnd, m_value->origin(), input, maskValue);
                    replaceWithNew<Value>(ZExt32, m_value->origin(), bitAndValue);
                    break;
                }
            }
            break;

        case SExt32:
            // Turn this: SExt32(constant)
            // Into this: static_cast<int64_t>(constant)
            if (m_value->child(0)->hasInt32()) {
                replaceWithNewValue(m_proc.addIntConstant(m_value, m_value->child(0)->asInt32()));
                break;
            }

            // Turn this: SExt32(BitAnd(input, mask)) where (mask & 0x80000000) == 0
            // Into this: ZExt32(BitAnd(input, mask))
            if (m_value->child(0)->opcode() == BitAnd && m_value->child(0)->child(1)->hasInt32()
                && !(m_value->child(0)->child(1)->asInt32() & 0x80000000)) {
                replaceWithNew<Value>(ZExt32, m_value->origin(), m_value->child(0));
                break;
            }

            // Turn this: SExt32(SExt8(value))
            // Into this: SExt8To64(value)
            if (m_value->child(0)->opcode() == SExt8) {
                replaceWithNew<Value>(SExt8To64, m_value->origin(), m_value->child(0)->child(0));
                break;
            }

            // Turn this: SExt32(SExt16(value))
            // Into this: SExt16To64(value)
            if (m_value->child(0)->opcode() == SExt16) {
                replaceWithNew<Value>(SExt16To64, m_value->origin(), m_value->child(0)->child(0));
                break;
            }
            break;

        case ZExt32:
            // Turn this: ZExt32(constant)
            // Into this: static_cast<uint64_t>(static_cast<uint32_t>(constant))
            if (m_value->child(0)->hasInt32()) {
                replaceWithNewValue(
                    m_proc.addIntConstant(
                        m_value,
                        static_cast<uint64_t>(static_cast<uint32_t>(m_value->child(0)->asInt32()))));
                break;
            }
            break;

        case Trunc:
            // Turn this: Trunc(int64Constant)
            // Into this: static_cast<int32_t>(int64Constant)
            if (m_value->child(0)->hasInt64()) {
                replaceWithNewValue(m_proc.addIntConstant(m_value, static_cast<int32_t>(m_value->child(0)->asInt64())));
                break;
            }

            // Turn this: Trunc(doubleConstant)
            // Into this: std::bit_cast<float>(static_cast<int32_t>(std::bit_cast<int64_t>(doubleConstant)))
            if (m_value->child(0)->hasDouble()) {
                double value = m_value->child(0)->asDouble();
                replaceWithNewValue(m_proc.addConstant(m_value->origin(), m_value->type(), std::bit_cast<int64_t>(value)));
                break;
            }

            // Turn this: Trunc(SExt32(value)) or Trunc(ZExt32(value))
            // Into this: value
            if (m_value->child(0)->opcode() == SExt32 || m_value->child(0)->opcode() == ZExt32) {
                replaceWithIdentity(m_value->child(0)->child(0));
                break;
            }

            // Turn this: Trunc(SExt8To64(value))
            // Into this: SExt8(value)
            if (m_value->child(0)->opcode() == SExt8To64) {
                replaceWithNew<Value>(SExt8, m_value->origin(), m_value->child(0)->child(0));
                break;
            }

            // Turn this: Trunc(SExt16To64(value))
            // Into this: SExt16(value)
            if (m_value->child(0)->opcode() == SExt16To64) {
                replaceWithNew<Value>(SExt16, m_value->origin(), m_value->child(0)->child(0));
                break;
            }

            // Trunc(SShr(..., $12)) cases
            if (m_value->child(0)->opcode() == SShr && m_value->child(0)->child(1)->hasInt32()) {
                int32_t shiftAmountConstant = m_value->child(0)->child(1)->asInt32();
                auto sshrArg0 = m_value->child(0)->child(0);

                // Turn this: Trunc(SShr(Shl(SExt32(@a), $c), $c)) where (c & 63) <= 32
                // Into this: @a
                // SExt32 makes the top 33 bits copies of the sign bit, so shifting out up to 32 of them
                // and shifting back in loses nothing.
                if (sshrArg0->opcode() == Shl && sshrArg0->child(1)->hasInt32()
                    && sshrArg0->child(0)->opcode() == SExt32) {
                    unsigned shlAmount = sshrArg0->child(1)->asInt32() & 63;
                    unsigned sshrAmount = shiftAmountConstant & 63;
                    if (shlAmount == sshrAmount && sshrAmount <= 32) {
                        replaceWithIdentity(sshrArg0->child(0)->child(0));
                        break;
                    }
                }

                // Trunc(SShr(@a, $12)
                auto isInt52ToInt32 = [](Value* value) {
                    return value->opcode() == Trunc
                        && value->child(0)->opcode() == SShr && value->child(0)->child(1)->hasInt32() && value->child(0)->child(1)->asInt32() == JSValue::int52ShiftAmount;
                };

                // This is specially handled here. We know that Int52 -> Int32 conversion is
                //
                //     Trunc(SShr(@a, $12))
                //
                //  Thus, attempt to wipe conversion round-trip.
                if (isInt52ToInt32(m_value)) {
                    // Turn this: Trunc(SShr(@tree, $12)) where @tree adds and subtracts Shl(SExt32(@x), $12) and constants
                    // Into this: the same tree on the Int32 @x values and constants
                    Vector<Value*, maxShiftedInt52TreeNodes> visited;
                    if (canTruncateShiftedInt52(sshrArg0, maxShiftedInt52TreeDepth, visited)) {
                        Vector<std::pair<Value*, Value*>, 16> memo;
                        replaceWithIdentity(truncateShiftedInt52(sshrArg0, memo));
                        break;
                    }

                    switch (sshrArg0->opcode()) {
                    case Add: {
                        // Turn this: Trunc(SShr(Add(@a, constant), $12))
                        // Into this: Add(Trunc(SShr(@a, $12), converted-constant)
                        if (sshrArg0->child(1)->hasInt64()
                            && !(sshrArg0->child(1)->asInt64() & ((1LL << JSValue::int52ShiftAmount) - 1))) {
                            auto* shiftAmount = m_value->child(0)->child(1);
                            int64_t constant = sshrArg0->child(1)->asInt64();
                            auto* shifted = m_insertionSet.insert<Value>(m_index, SShr, m_value->child(0)->origin(), sshrArg0->child(0), shiftAmount);
                            auto* lhs = m_insertionSet.insert<Value>(m_index, Trunc, m_value->origin(), shifted);
                            auto* rhs = m_insertionSet.insert<Const32Value>(m_index, m_value->origin(), static_cast<int32_t>(constant >> JSValue::int52ShiftAmount));
                            replaceWithNew<Value>(Add, m_value->origin(), rhs, lhs);
                            break;
                        }
                        break;
                    }
                    default:
                        break;
                    }
                    break;
                }
            }

            if (Value* narrow = m_lowWords.get(m_value->child(0))) {
                replaceWithIdentity(narrow);
                break;
            }

            if (m_narrowsIntegers && m_integersConvertedFromDoubles.contains(m_value->child(0))) {
                Value* wide = m_value->child(0);
                auto isExtendedFrom32Bits = [](Value* value) {
                    return value->opcode() == SExt32 || value->opcode() == ZExt32 || value->hasInt64();
                };
                if (isExtendedFrom32Bits(wide->child(0)) && isExtendedFrom32Bits(wide->child(1))) {
                    Value* left = lowWordOf(wide->child(0));
                    Value* right = lowWordOf(wide->child(1));
                    replaceWithNew<Value>(wide->opcode(), m_value->origin(), left, right);
                    break;
                }
            }

            // Turn this: Trunc(Op(value, constant))
            //     where !(constant & 0xffffffff)
            //       and Op is Add, Sub, BitOr, or BitXor
            // into this: Trunc(value)
            switch (m_value->child(0)->opcode()) {
            case Add:
            case Sub:
            case BitOr:
            case BitXor:
                if (m_value->child(0)->child(1)->hasInt64()
                    && !(m_value->child(0)->child(1)->asInt64() & 0xffffffffll)) {
                    m_value->child(0) = m_value->child(0)->child(0);
                    m_changed = true;
                    break;
                }
                break;
            default:
                break;
            }
            break;

        case IToD:
            // Turn this: IToD(constant)
            // Into this: ConstDouble(constant)
            if (Value* constant = m_value->child(0)->iToDConstant(m_proc)) {
                replaceWithNewValue(constant);
                break;
            }
            break;

        case IToF:
            // Turn this: IToF(constant)
            // Into this: ConstFloat(constant)
            if (Value* constant = m_value->child(0)->iToFConstant(m_proc)) {
                replaceWithNewValue(constant);
                break;
            }
            break;

        case FloatToDouble:
            // We cannot convert some FloatToDouble(DoubleToFloat(value)) to value, because double-to-float will trancate some range of double values into one float.
            // Example:
            //     static_cast<double>(static_cast<float>(1.1)) != 1.1

            // Turn this: FloatToDouble(constant)
            // Into this: ConstDouble(constant)
            if (Value* constant = m_value->child(0)->floatToDoubleConstant(m_proc)) {
                replaceWithNewValue(constant);
                break;
            }
            break;

        case DoubleToFloat:
            // We do not have the following pattern.
            //     Turn this: DoubleToFloat(FloatToDouble(value))
            //     Into this: value
            // because this breaks NaN bit patterns, which is tested via wasm spec tests.

            // Turn this: DoubleToFloat(constant)
            // Into this: ConstFloat(constant)
            if (Value* constant = m_value->child(0)->doubleToFloatConstant(m_proc)) {
                replaceWithNewValue(constant);
                break;
            }
            break;

        case Select:
            // Turn this: Select(constant, a, b)
            // Into this: constant ? a : b
            if (m_value->child(0)->hasInt32()) {
                replaceWithIdentity(
                    m_value->child(0)->asInt32() ? m_value->child(1) : m_value->child(2));
                break;
            }

            // Turn this: Select(Equal(x, 0), a, b)
            // Into this: Select(x, b, a)
            if (m_value->child(0)->opcode() == Equal && m_value->child(0)->child(1)->isInt(0)) {
                m_value->child(0) = m_value->child(0)->child(0);
                std::swap(m_value->child(1), m_value->child(2));
                m_changed = true;
                break;
            }

            // Turn this: Select(BitXor(bool, 1), a, b)
            // Into this: Select(bool, b, a)
            if (m_value->child(0)->opcode() == BitXor
                && m_value->child(0)->child(1)->isInt32(1)
                && m_value->child(0)->child(0)->returnsBool()) {
                m_value->child(0) = m_value->child(0)->child(0);
                std::swap(m_value->child(1), m_value->child(2));
                m_changed = true;
                break;
            }

            // Turn this: Select(BitAnd(bool, xyz1), a, b)
            // Into this: Select(bool, a, b)
            if (m_value->child(0)->opcode() == BitAnd
                && m_value->child(0)->child(1)->hasInt()
                && m_value->child(0)->child(1)->asInt() & 1
                && m_value->child(0)->child(0)->returnsBool()) {
                m_value->child(0) = m_value->child(0)->child(0);
                m_changed = true;
                break;
            }

            // Turn this: Select(stuff, x, x)
            // Into this: x
            if (m_value->child(1) == m_value->child(2)) {
                replaceWithIdentity(m_value->child(1));
                break;
            }

            // Turn this: Select(x, x, b) where x = Select(predicate, a, 0) and a is never zero
            // Into this: Select(predicate, a, b)
            // Turn this: Select(x, x, b) where x = Select(predicate, 0, a) and a is never zero
            // Into this: Select(predicate, b, a)
            if (Value* inner = m_value->child(0); inner == m_value->child(1)
                && inner->opcode() == Select
                && (inner->child(1)->isInt(0) || inner->child(2)->isInt(0))) {
                bool zeroWhenTrue = inner->child(1)->isInt(0);
                Value* nonZero = zeroWhenTrue ? inner->child(2) : inner->child(1);
                IntRange range = rangeFor(nonZero);
                if (!range.contains(0)) {
                    Value* fallback = m_value->child(2);
                    m_value->child(0) = inner->child(0);
                    m_value->child(1) = zeroWhenTrue ? fallback : nonZero;
                    m_value->child(2) = zeroWhenTrue ? nonZero : fallback;
                    m_changed = true;
                    break;
                }
            }
            break;

        case Load8Z:
        case Load8S:
        case Load16Z:
        case Load16S:
        case Load:
        case Store8:
        case Store16:
        case Store: {
            Value* address = m_value->lastChild();
            MemoryValue* memory = m_value->as<MemoryValue>();

            // Turn this: Load(Add(address, offset1), offset = offset2)
            // Into this: Load(address, offset = offset1 + offset2)
            //
            // Also turns this: Store(value, Add(address, offset1), offset = offset2)
            // Into this: Store(value, address, offset = offset1 + offset2)
            if (address->opcode() == Add && address->child(1)->hasIntPtr()) {
                intptr_t offset = address->child(1)->asIntPtr();
                if (!sumOverflows<intptr_t>(offset, memory->offset())) {
                    offset += memory->offset();
                    Value::OffsetType smallOffset = static_cast<Value::OffsetType>(offset);
                    if (smallOffset == offset && !isKnownDereferenceableOnlyThroughAddress(memory, address->child(0), smallOffset)) {
                        address = address->child(0);
                        memory->lastChild() = address;
                        memory->setOffset(smallOffset);
                        m_changed = true;
                    }
                }
            }

            // Turn this: Load(constant1, offset = constant2)
            // Into this: Load(constant1 + constant2)
            //
            // This is a fun canonicalization. It purely regresses naively generated code. We rely
            // on constant materialization to be smart enough to materialize this constant the smart
            // way. We want this canonicalization because we want to know if two memory accesses see
            // the same address.
            //
            // Whoever handles the fault of a trapping access may read the pointer out of its base register.
            if (memory->offset() && !memory->traps()) {
                if (Value* newAddress = address->addConstant(m_proc, memory->offset())) {
                    m_insertionSet.insertValue(m_index, newAddress);
                    address = newAddress;
                    memory->lastChild() = newAddress;
                    memory->setOffset(0);
                    m_changed = true;
                }
            }

            if (m_value->opcode() == Store) {
                // Turn this: Store(float-constant, address)
                // Into this: Store(int32-constant, address)
                if (m_value->child(0)->hasFloat()) {
                    float value = m_value->child(0)->asFloat();
                    Value* constant = m_insertionSet.insert<Const32Value>(m_index, m_value->child(0)->origin(), std::bit_cast<int32_t>(value));
                    m_value->child(0) = constant;
                    m_changed = true;
                }

                // Turn this: Store(double-constant, address)
                // Into this: Store(int64-constant, address)
                if (m_value->child(0)->hasDouble()) {
                    double value = m_value->child(0)->asDouble();
                    Value* constant = m_insertionSet.insert<Const64Value>(m_index, m_value->child(0)->origin(), std::bit_cast<int64_t>(value));
                    m_value->child(0) = constant;
                    m_changed = true;
                }
            }

            break;
        }

        case MemoryMove: {
            if (m_value->child(2)->hasInt()) {
                auto* memoryCopy = m_value->as<BulkMemoryValue>();
                uint64_t count = m_value->child(2)->asInt();
                constexpr uint64_t threshold = 128;
                if (count <= threshold) {
                    int32_t offset = 0;
                    Vector<MemoryValue*, 16> loads;

                    // A GC safe move only emits 128-bit and 64-bit accesses, which are single-copy
                    // atomic per 8-byte word when 8-byte aligned. gcSafeMemcpy relies on the same.
                    if (memoryCopy->isGCSafe())
                        RELEASE_ASSERT(!(count % sizeof(uint64_t)));

                    if (count >= 16 && m_proc.usesSIMD()) {
                        while (count >= 16) {
                            MemoryValue* load = m_insertionSet.insert<MemoryValue>(m_index, Load, V128, m_value->origin(), m_value->child(1), offset);
                            load->setRange(memoryCopy->readRange());
                            loads.append(load);
                            offset += 16;
                            count -= 16;
                        }
                    }

                    while (count >= 8) {
                        MemoryValue* load = m_insertionSet.insert<MemoryValue>(m_index, Load, Int64, m_value->origin(), m_value->child(1), offset);
                        load->setRange(memoryCopy->readRange());
                        loads.append(load);
                        offset += 8;
                        count -= 8;
                    }

                    while (count >= 4) {
                        MemoryValue* load = m_insertionSet.insert<MemoryValue>(m_index, Load, Int32, m_value->origin(), m_value->child(1), offset);
                        load->setRange(memoryCopy->readRange());
                        loads.append(load);
                        offset += 4;
                        count -= 4;
                    }

                    while (count >= 2) {
                        MemoryValue* load = m_insertionSet.insert<MemoryValue>(m_index, Load16Z, Int32, m_value->origin(), m_value->child(1), offset);
                        load->setRange(memoryCopy->readRange());
                        loads.append(load);
                        offset += 2;
                        count -= 2;
                    }

                    while (count >= 1) {
                        MemoryValue* load = m_insertionSet.insert<MemoryValue>(m_index, Load8Z, Int32, m_value->origin(), m_value->child(1), offset);
                        load->setRange(memoryCopy->readRange());
                        loads.append(load);
                        offset += 1;
                        count -= 1;
                    }

                    for (auto* load : loads) {
                        switch (load->accessWidth()) {
                        case Width128:
                            m_insertionSet.insert<MemoryValue>(m_index, Store, m_value->origin(), load, m_value->child(0), load->offset(), memoryCopy->writeRange());
                            break;
                        case Width64:
                            m_insertionSet.insert<MemoryValue>(m_index, Store, m_value->origin(), load, m_value->child(0), load->offset(), memoryCopy->writeRange());
                            break;
                        case Width32:
                            m_insertionSet.insert<MemoryValue>(m_index, Store, m_value->origin(), load, m_value->child(0), load->offset(), memoryCopy->writeRange());
                            break;
                        case Width16:
                            m_insertionSet.insert<MemoryValue>(m_index, Store16, m_value->origin(), load, m_value->child(0), load->offset(), memoryCopy->writeRange());
                            break;
                        case Width8:
                            m_insertionSet.insert<MemoryValue>(m_index, Store8, m_value->origin(), load, m_value->child(0), load->offset(), memoryCopy->writeRange());
                            break;
                        }
                    }

                    m_value->replaceWithNop();
                    m_changed = true;
                    break;
                }
            }
            break;
        }

        case MemoryFill8:
        case MemoryFill16:
        case MemoryFill32:
        case MemoryFill64:
        case MemoryFill128: {
            if (!m_value->child(2)->hasInt())
                break;
            auto* memoryFill = m_value->as<BulkMemoryValue>();
            unsigned elementSize = bytesForWidth(memoryFill->fillWidth());
            uint64_t count = m_value->child(2)->asInt();
            constexpr uint64_t threshold = 128;
            if (count > threshold / elementSize)
                break;

            int32_t byteCount = count * elementSize;
            if (byteCount) {
                Width storeWidth = std::min(memoryFill->widestFillStoreWidth(m_proc), widthForBytes(std::bit_floor(static_cast<unsigned>(byteCount))));
                int32_t storeSize = bytesForWidth(storeWidth);
                Value* pattern = memoryFill->splatFillPattern(m_proc, storeWidth, [&](Value* value) {
                    m_insertionSet.insertValue(m_index, value);
                });
                Opcode store = storeOpcode(storeWidth == Width128 ? FP : GP, storeWidth);
                int32_t offset = 0;
                for (; offset + storeSize <= byteCount; offset += storeSize)
                    m_insertionSet.insert<MemoryValue>(m_index, store, m_value->origin(), pattern, m_value->child(0), offset, memoryFill->writeRange());
                if (offset < byteCount)
                    m_insertionSet.insert<MemoryValue>(m_index, store, m_value->origin(), pattern, m_value->child(0), byteCount - storeSize, memoryFill->writeRange());
            }

            m_value->replaceWithNop();
            m_changed = true;
            break;
        }

        case CCall: {
            // Turn this: Call(fmod, constant1, constant2)
            // Into this: fcall-constant(constant1, constant2)
            if (m_value->type() == Double
                && m_value->numChildren() == 3
                && m_value->child(0)->isIntPtr(reinterpret_cast<intptr_t>(tagCFunction<OperationPtrTag>(Math::fmodDouble)))
                && m_value->child(1)->type() == Double
                && m_value->child(2)->type() == Double) {
                replaceWithNewValue(m_value->child(1)->modConstant(m_proc, m_value->child(2)));
            }
            break;
        }
        case Equal:
            handleCommutativity();

            if (tryFoldSignComparison())
                break;

            // Turn this: Equal(bool, 0)
            // Into this: BitXor(bool, 1)
            if (m_value->child(0)->returnsBool() && m_value->child(1)->isInt32(0)) {
                replaceWithNew<Value>(
                    BitXor, m_value->origin(), m_value->child(0),
                    m_insertionSet.insert<Const32Value>(m_index, m_value->origin(), 1));
                break;
            }
            
            // Turn this Equal(bool, 1)
            // Into this: bool
            if (m_value->child(0)->returnsBool() && m_value->child(1)->isInt32(1)) {
                replaceWithIdentity(m_value->child(0));
                break;
            }

            if (m_value->child(0)->isInteger() && m_value->child(0) == m_value->child(1)) {
                auto* constant = m_proc.addBoolConstant(m_value->origin(), TriState::True);
                ASSERT(constant);
                replaceWithNewValue(constant);
                break;
            }

            // Only NaN compares unequal to itself.
            if (m_reducesWithRanges && m_value->child(0) == m_value->child(1) && magnitudeBound(m_value->child(0))) {
                replaceWithNewValue(m_proc.addBoolConstant(m_value->origin(), TriState::True));
                break;
            }

            // Two distinct freshly-allocated wasm-GC references, or a fresh reference and
            // null, are never the same object.
            if (areDistinctWasmGCReferences(m_value->child(0), m_value->child(1))) {
                replaceWithNewValue(m_proc.addBoolConstant(m_value->origin(), TriState::False));
                break;
            }

            // Turn this: Equal(const1, const2)
            // Into this: const1 == const2
            replaceWithNewValue(
                m_proc.addBoolConstant(
                    m_value->origin(),
                    m_value->child(0)->equalConstant(m_value->child(1))));
            break;
            
        case NotEqual:
            handleCommutativity();

            if (tryFoldSignComparison())
                break;

            if (m_reducesWithRanges && m_value->child(0) == m_value->child(1) && magnitudeBound(m_value->child(0))) {
                replaceWithNewValue(m_proc.addBoolConstant(m_value->origin(), TriState::False));
                break;
            }

            if (m_value->child(0)->returnsBool()) {
                // Turn this: NotEqual(bool, 0)
                // Into this: bool
                if (m_value->child(1)->isInt32(0)) {
                    replaceWithIdentity(m_value->child(0));
                    break;
                }
                
                // Turn this: NotEqual(bool, 1)
                // Into this: Equal(bool, 0)
                if (m_value->child(1)->isInt32(1)) {
                    replaceWithNew<Value>(
                        Equal, m_value->origin(), m_value->child(0),
                        m_insertionSet.insertIntConstant(m_index, m_value->origin(), Int32, 0));
                    break;
                }
            }

            if (m_value->child(0)->isInteger() && m_value->child(0) == m_value->child(1)) {
                auto* constant = m_proc.addBoolConstant(m_value->origin(), TriState::False);
                ASSERT(constant);
                replaceWithNewValue(constant);
                break;
            }

            // Two distinct freshly-allocated wasm-GC references, or a fresh reference and
            // null, are never the same object.
            if (areDistinctWasmGCReferences(m_value->child(0), m_value->child(1))) {
                replaceWithNewValue(m_proc.addBoolConstant(m_value->origin(), TriState::True));
                break;
            }

            // Turn this: NotEqual(const1, const2)
            // Into this: const1 != const2
            replaceWithNewValue(
                m_proc.addBoolConstant(
                    m_value->origin(),
                    m_value->child(0)->notEqualConstant(m_value->child(1))));
            break;

        case LessThan:
        case GreaterThan:
        case LessEqual:
        case GreaterEqual:
        case Above:
        case Below:
        case AboveEqual:
        case BelowEqual: {
            CanonicalizedComparison comparison = canonicalizeComparison(m_value);
            TriState result = TriState::Indeterminate;
            switch (comparison.opcode) {
            case LessThan:
                result = comparison.operands[1]->greaterThanConstant(comparison.operands[0]);
                break;
            case GreaterThan:
                result = comparison.operands[1]->lessThanConstant(comparison.operands[0]);
                break;
            case LessEqual:
                result = comparison.operands[1]->greaterEqualConstant(comparison.operands[0]);
                break;
            case GreaterEqual:
                result = comparison.operands[1]->lessEqualConstant(comparison.operands[0]);
                break;
            case Above:
                result = comparison.operands[1]->belowConstant(comparison.operands[0]);
                break;
            case Below:
                result = comparison.operands[1]->aboveConstant(comparison.operands[0]);
                break;
            case AboveEqual:
                result = comparison.operands[1]->belowEqualConstant(comparison.operands[0]);
                break;
            case BelowEqual:
                result = comparison.operands[1]->aboveEqualConstant(comparison.operands[0]);
                break;
            default:
                RELEASE_ASSERT_NOT_REACHED();
                break;
            }

            if (auto* constant = m_proc.addBoolConstant(m_value->origin(), result)) {
                replaceWithNewValue(constant);
                break;
            }

            if (comparison.opcode != m_value->opcode()) {
                // Canonicalization flipped the comparison (e.g. AboveEqual(0, x) -> BelowEqual(x, 0)).
                // Apply any immediate equality fold so we don't depend on a second pass.
                if (!tryFoldComparisonToEquality(comparison.opcode, comparison.operands[0], comparison.operands[1]))
                    replaceWithNew<Value>(comparison.opcode, m_value->origin(), comparison.operands[0], comparison.operands[1]);
                break;
            }

            if (tryFoldComparisonToEquality(m_value->opcode(), m_value->child(0), m_value->child(1)))
                break;

            if (m_value->child(0)->isInteger() && m_value->child(0) == m_value->child(1)) {
                switch (m_value->opcode()) {
                case LessThan:
                case GreaterThan:
                case Above:
                case Below: {
                    auto* constant = m_proc.addBoolConstant(m_value->origin(), TriState::False);
                    ASSERT(constant);
                    replaceWithNewValue(constant);
                    break;
                }
                case LessEqual:
                case GreaterEqual:
                case AboveEqual:
                case BelowEqual: {
                    auto* constant = m_proc.addBoolConstant(m_value->origin(), TriState::True);
                    ASSERT(constant);
                    replaceWithNewValue(constant);
                    break;
                }
                default:
                    RELEASE_ASSERT_NOT_REACHED();
                    break;
                }
                break;
            }

            // Turn this: Compare(SShr(value, n), const)
            // Into this: Compare(value, (const << n))
            //     where const does not overflow.
            if (m_value->child(1)->hasInt()
                && m_value->child(0)->opcode() == SShr
                && m_value->child(0)->child(1)->hasInt32()) {
                switch (m_value->opcode()) {
                case LessThan:
                case GreaterThan:
                case LessEqual:
                case GreaterEqual: {
                    break;
                }
                case Above:
                case Below:
                case AboveEqual:
                case BelowEqual: {
                    auto tryOptimize = [&]<typename UIntType>(uint32_t shiftAmount, UIntType constant) {
                        auto opcode = m_value->opcode();
                        if (opcode == AboveEqual) {
                            // Convert AboveEqual => Above
                            // x >= constant => x > (constant - 1)
                            if (!constant)
                                return false;
                            constant -= 1;
                            opcode = Above;
                        } else if (opcode == BelowEqual) {
                            // Convert BelowEqual => Below
                            // x <= constant => x < (constant + 1)
                            if (constant == std::numeric_limits<UIntType>::max())
                                return false;
                            constant += 1;
                            opcode = Below;
                        }

                        if (!constant)
                            return false;

                        unsigned bit = getMSBSet(constant);
                        unsigned remaining = (sizeof(UIntType) * 8) - 1 - bit;
                        if (shiftAmount >= remaining)
                            return false;

                        if (opcode == Above) {
                            // (value >> n) > const
                            // => value > (const << n)
                            //
                            // 0b1111 >> 2 > 0b11 => false
                            // 0b1111 > 0b1111 => false
                            //
                            // 0b1100 >> 2 > 0b11 => false
                            // 0b1100 > 0b1111 => false
                            //
                            UIntType shiftedConstant = constant << shiftAmount;
                            shiftedConstant |= ((static_cast<UIntType>(1) << shiftAmount) - 1);
                            replaceWithNew<Value>(Above, m_value->origin(), m_value->child(0)->child(0), m_insertionSet.insertValue(m_index, m_proc.addIntConstant(m_value->child(1), shiftedConstant)));
                            return true;
                        }

                        ASSERT(opcode == Below);
                        // (value >> n) < const
                        // => value < (const << n)
                        //
                        // 0b1111 >> 2 < 0b11 => false
                        // 0b1111 < 0b1111 => false
                        //
                        // 0b1100 >> 2 < 0b11 => false
                        // 0b1100 < 0b1100 => false
                        //
                        UIntType shiftedConstant = constant << shiftAmount;
                        replaceWithNew<Value>(Below, m_value->origin(), m_value->child(0)->child(0), m_insertionSet.insertValue(m_index, m_proc.addIntConstant(m_value->child(1), shiftedConstant)));
                        return true;
                    };

                    uint32_t shiftAmount = static_cast<uint32_t>(m_value->child(0)->child(1)->asInt32());
                    if (m_value->child(1)->hasInt32()) {
                        if (tryOptimize.operator()<uint32_t>(shiftAmount, m_value->child(1)->asInt32()))
                            return;
                    } else if (m_value->child(1)->hasInt64()) {
                        if (tryOptimize.operator()<uint64_t>(shiftAmount, m_value->child(1)->asInt64()))
                            return;
                    }
                    break;
                }
                default:
                    RELEASE_ASSERT_NOT_REACHED();
                    break;
                }
            }
            break;
        }

        case EqualOrUnordered:
            handleCommutativity();

            // Turn this: Equal(const1, const2)
            // Into this: isunordered(const1, const2) || const1 == const2.
            // Turn this: Equal(value, const_NaN)
            // Into this: 1.
            replaceWithNewValue(
                m_proc.addBoolConstant(
                    m_value->origin(),
                    m_value->child(1)->equalOrUnorderedConstant(m_value->child(0))));
            break;

        case CheckAdd: {
            if (replaceWithNewValue(m_value->child(0)->checkAddConstant(m_proc, m_value->child(1))))
                break;

            handleCommutativity();
            
            if (m_value->child(1)->isInt(0)) {
                replaceWithIdentity(m_value->child(0));
                break;
            }

            IntRange leftRange = rangeFor(m_value->child(0));
            IntRange rightRange = rangeFor(m_value->child(1));
            if (!leftRange.couldOverflowAdd(rightRange, m_value->type())) {
                replaceWithNew<Value>(Add, m_value->origin(), m_value->child(0), m_value->child(1));
                break;
            }
            break;
        }

        case CheckSub: {
            if (replaceWithNewValue(m_value->child(0)->checkSubConstant(m_proc, m_value->child(1))))
                break;

            if (m_value->child(1)->isInt(0)) {
                replaceWithIdentity(m_value->child(0));
                break;
            }

            if (Value* negatedConstant = m_value->child(1)->checkNegConstant(m_proc)) {
                m_insertionSet.insertValue(m_index, negatedConstant);
                m_value->as<CheckValue>()->convertToAdd();
                m_proc.didAddOpcode(CheckAdd);
                m_value->child(1) = negatedConstant;
                m_changed = true;
                break;
            }

            IntRange leftRange = rangeFor(m_value->child(0));
            IntRange rightRange = rangeFor(m_value->child(1));
            if (!leftRange.couldOverflowSub(rightRange, m_value->type())) {
                replaceWithNew<Value>(Sub, m_value->origin(), m_value->child(0), m_value->child(1));
                break;
            }
            break;
        }

        case CheckMul: {
            if (replaceWithNewValue(m_value->child(0)->checkMulConstant(m_proc, m_value->child(1))))
                break;

            handleCommutativity();

            if (m_value->child(1)->hasInt()) {
                bool modified = true;
                switch (m_value->child(1)->asInt()) {
                case 0:
                    replaceWithNewValue(m_proc.addIntConstant(m_value, 0));
                    break;
                case 1:
                    replaceWithIdentity(m_value->child(0));
                    break;
                case 2:
                    m_value->as<CheckValue>()->convertToAdd();
                    m_proc.didAddOpcode(CheckAdd);
                    m_value->child(1) = m_value->child(0);
                    m_changed = true;
                    break;
                default:
                    modified = false;
                    break;
                }
                if (modified)
                    break;
            }

            IntRange leftRange = rangeFor(m_value->child(0));
            IntRange rightRange = rangeFor(m_value->child(1));
            if (!leftRange.couldOverflowMul(rightRange, m_value->type())) {
                replaceWithNew<Value>(Mul, m_value->origin(), m_value->child(0), m_value->child(1));
                break;
            }
            break;
        }

        case Patchpoint: {
            // Turn this: Patchpoint(truncatesDoubleToInt64, IToD(integer))
            // Into this: integer
            auto* patchpoint = m_value->as<PatchpointValue>();
            if (!m_reducesWithRanges || !patchpoint->pureFunction || !patchpoint->pureFunction->truncatesDoubleToInt64)
                break;
            if (Value* integer = exactIntegerBehind(m_value->child(0), 53))
                replaceWithIdentity(integer);
            break;
        }

        case Check: {
            CheckValue* checkValue = m_value->as<CheckValue>();
            
            if (checkValue->child(0)->isLikeZero()) {
                checkValue->replaceWithNop();
                m_changed = true;
                break;
            }

            if (checkValue->child(0)->isLikeNonZero()) {
                PatchpointValue* patchpoint =
                    m_insertionSet.insert<PatchpointValue>(m_index, Void, checkValue->origin());

                patchpoint->effects = Effects();
                patchpoint->effects.reads = HeapRange::top();
                patchpoint->effects.exitsSideways = true;

                for (unsigned i = 1; i < checkValue->numChildren(); ++i)
                    patchpoint->append(checkValue->constrainedChild(i));

                patchpoint->setGenerator(checkValue->generator());

                // Replace the rest of the block with an Oops. The terminal becomes a Bottom rather
                // than the Oops itself because it may produce a value (e.g. a Patchpoint with a
                // slow path successor) that successors, not yet pruned, still use.
                for (unsigned i = m_index + 1; i < m_block->size(); ++i) {
                    Value* value = m_block->at(i);
                    if (value->opcode() == Phi) {
                        for (Value* upsilon : upsilonsInSnapshot(value))
                            upsilon->replaceWithNop();
                    }
                    value->replaceWithBottom(m_insertionSet, m_index);
                }
                m_insertionSet.insert<Value>(m_block->size(), Oops, checkValue->origin());
                for (BasicBlock* successor : m_block->successorBlocks())
                    successor->removePredecessor(m_block);
                m_block->clearSuccessors();

                // Replace ourselves last.
                checkValue->replaceWithNop();
                m_changedCFG = true;
                // The Upsilons just removed may have fed a Phi the walk already visited.
                m_mayHaveUnfoldedPhis = true;
                break;
            }

            if (checkValue->child(0)->opcode() == NotEqual
                && checkValue->child(0)->child(1)->isInt(0)) {
                checkValue->child(0) = checkValue->child(0)->child(0);
                m_changed = true;
            }
            break;
        }

        case Branch: {
            // Turn this: Branch(NotEqual(x, 0))
            // Into this: Branch(x)
            if (m_value->child(0)->opcode() == NotEqual && m_value->child(0)->child(1)->isInt(0)) {
                m_value->child(0) = m_value->child(0)->child(0);
                m_changed = true;
            }

            // Turn this: Branch(Equal(x, 0), then, else)
            // Into this: Branch(x, else, then)
            if (m_value->child(0)->opcode() == Equal && m_value->child(0)->child(1)->isInt(0)) {
                m_value->child(0) = m_value->child(0)->child(0);
                swapSuccessorsOfBranch();
                m_changed = true;
            }
            
            // Turn this: Branch(BitXor(bool, 1), then, else)
            // Into this: Branch(bool, else, then)
            if (m_value->child(0)->opcode() == BitXor
                && m_value->child(0)->child(1)->isInt32(1)
                && m_value->child(0)->child(0)->returnsBool()) {
                m_value->child(0) = m_value->child(0)->child(0);
                swapSuccessorsOfBranch();
                m_changed = true;
            }

            // Turn this: Branch(BitAnd(bool, xyb1), then, else)
            // Into this: Branch(bool, then, else)
            if (m_value->child(0)->opcode() == BitAnd
                && m_value->child(0)->child(1)->hasInt()
                && m_value->child(0)->child(1)->asInt() & 1
                && m_value->child(0)->child(0)->returnsBool()) {
                m_value->child(0) = m_value->child(0)->child(0);
                m_changed = true;
            }

            TriState triState = m_value->child(0)->asTriState();

            // Turn this: Branch(0, then, else)
            // Into this: Jump(else)
            if (triState == TriState::False) {
                replaceTerminalWithJump(m_block->notTaken());
                break;
            }

            // Turn this: Branch(not 0, then, else)
            // Into this: Jump(then)
            if (triState == TriState::True) {
                replaceTerminalWithJump(m_block->taken());
                break;
            }

            if (m_proc.optLevel() >= 2) {
                // If a check for the same property dominates us, we can kill the branch. This sort
                // of makes sense here because it's cheap, but hacks like this show that we're going
                // to need SCCP.
                if (m_layeredCSE.find(ValueKey(Check, Void, m_value->child(0)))) {
                    // The Check would have side-exited if child(0) was non-zero. So, it must be
                    // zero here.
                    replaceTerminalWithJump(m_block->notTaken());
                }
            }
            if (m_numbering && m_value->opcode() == Branch && m_block->taken().block() != m_block->notTaken().block()) {
                TriState known = m_conditions.isNonZero(m_numbering->representativeOf(m_value->child(0)));
                if (known == TriState::Indeterminate) {
                    if (Value* opposite = m_numbering->representativeOfOppositeComparison(m_value->child(0)))
                        known = invert(m_conditions.isNonZero(opposite));
                }
                if (known != TriState::Indeterminate)
                    replaceTerminalWithJump(known == TriState::True ? m_block->taken() : m_block->notTaken());
            }
            break;
        }

        case Switch: {
            // Turn this: Switch(constant, ...)
            // Into this: Jump(the matching case, or the fall-through)
            if (!m_value->child(0)->hasInt())
                break;
            SwitchValue* switchValue = m_value->as<SwitchValue>();
            int64_t key = m_value->child(0)->asInt();
            FrequentedBlock target = m_block->fallThrough();
            for (unsigned i = 0; i < switchValue->numCaseValues(); ++i) {
                if (switchValue->caseValue(i) == key) {
                    target = m_block->successor(i);
                    break;
                }
            }
            replaceTerminalWithJump(target);
            break;
        }

        case Const32:
        case Const64:
        case Const128:
        case ConstFloat:
        case ConstDouble: {
            // A vector that may not be held across a patchpoint stays in the block that asks for it.
            if (m_value->opcode() == Const128 && m_proc.policy().air.registers.patchpointsKeepOnlyLowerHalvesOfVectors)
                break;
            ValueKey key = m_value->key();
            auto addResult = m_valueForConstant.add(key, m_value);
            if (!addResult.isNewEntry) {
                Value* constInRoot = addResult.iterator->value;
                if (constInRoot != m_value) {
                    m_value->replaceWithIdentity(constInRoot);
                    m_changed = true;
                }
            } else if (m_block != m_root) {
                Value* constInRoot = m_proc.clone(m_value);
                ASSERT(m_root && m_root->size() >= 1);
                m_root->appendNonTerminal(constInRoot);
                addResult.iterator->value = constInRoot;
                m_value->replaceWithIdentity(constInRoot);
                m_changed = true;
            }
            break;
        }

        case VectorOr: {
            handleCommutativity();

            // Turn this: VectorOr(constant1, constant2)
            // Into this: constant1 | constant2
            if (Value* constantVectorOr = m_value->child(0)->vectorOrConstant(m_proc, m_value->child(1))) {
                replaceWithNewValue(constantVectorOr);
                break;
            }

            // Turn this: VectorOr(VectorOr(value, constant1), constant2)
            // Into this: VectorOr(value, constant1 | constant2).
            if (m_value->child(0)->opcode() == VectorOr) {
                Value* newConstant = m_value->child(1)->vectorOrConstant(m_proc, m_value->child(0)->child(1));
                if (newConstant) {
                    m_insertionSet.insertValue(m_index, newConstant);
                    m_value->child(0) = m_value->child(0)->child(0);
                    m_value->child(1) = newConstant;
                    m_changed = true;
                }
            }

            // Turn this: VectorOr(valueX, valueX)
            // Into this: valueX.
            if (m_value->child(0) == m_value->child(1)) {
                replaceWithIdentity(m_value->child(0));
                break;
            }

            // Turn this: VectorOr(value, zero-constant)
            // Into this: value.
            if (m_value->child(1)->isV128(vectorAllZeros())) {
                replaceWithIdentity(m_value->child(0));
                break;
            }

            // Turn this: VectorOr(value, all-ones)
            // Into this: all-ones.
            if (m_value->child(1)->isV128(vectorAllOnes())) {
                replaceWithIdentity(m_value->child(1));
                break;
            }

            // Turn this: VectorOr(VectorXor(x1, allOnes), VectorXor(x2, allOnes)
            // Into this: VectorXor(VectorAnd(x1, x2), allOnes)
            // By applying De Morgan laws
            if (m_value->child(0)->opcode() == VectorXor
                && m_value->child(1)->opcode() == VectorXor
                && m_value->child(0)->child(1)->isV128(vectorAllOnes())
                && m_value->child(1)->child(1)->isV128(vectorAllOnes())) {
                Value* vectorAnd = m_insertionSet.insert<SIMDValue>(m_index, m_value->origin(), VectorAnd, B3::V128, SIMDLane::v128, SIMDSignMode::None, m_value->child(0)->child(0), m_value->child(1)->child(0));
                replaceWithNew<SIMDValue>(m_value->origin(), VectorXor, B3::V128, SIMDLane::v128, SIMDSignMode::None, vectorAnd, m_value->child(1)->child(1));
                break;
            }

            // Turn this: VectorOr(VectorXor(x, allOnes), c)
            // Into this: VectorXor(VectorAnd(x, ~c), allOnes)
            // This is a variation on the previous optimization, treating c as if it were VectorXor(~c, allOnes)
            // It does not reduce the number of operations, but provides some normalization (we try to get VectorXor by allOnes at the outermost point), and some chance to float Xors to a place where they might get eliminated.
            if (m_value->child(0)->opcode() == VectorXor
                && m_value->child(1)->hasV128()
                && m_value->child(0)->child(1)->isV128(vectorAllOnes())) {
                Value* newConstant = m_value->child(1)->vectorXorConstant(m_proc, m_value->child(0)->child(1));
                ASSERT(newConstant);
                m_insertionSet.insertValue(m_index, newConstant);
                Value* vectorAnd = m_insertionSet.insert<SIMDValue>(m_index, m_value->origin(), VectorAnd, B3::V128, SIMDLane::v128, SIMDSignMode::None, m_value->child(0)->child(0), newConstant);
                replaceWithNew<SIMDValue>(m_value->origin(), VectorXor, B3::V128, SIMDLane::v128, SIMDSignMode::None, vectorAnd, m_value->child(0)->child(1));
                break;
            }
            break;
        }

        case VectorAnd: {
            handleCommutativity();

            // Turn this: VectorAnd(constant1, constant2)
            // Into this: constant1 & constant2
            if (Value* constantVectorAnd = m_value->child(0)->vectorAndConstant(m_proc, m_value->child(1))) {
                replaceWithNewValue(constantVectorAnd);
                break;
            }

            // Turn this: VectorAnd(VectorAnd(value, constant1), constant2)
            // Into this: VectorAnd(value, constant1 & constant2).
            if (m_value->child(0)->opcode() == VectorAnd) {
                Value* newConstant = m_value->child(1)->vectorAndConstant(m_proc, m_value->child(0)->child(1));
                if (newConstant) {
                    m_insertionSet.insertValue(m_index, newConstant);
                    m_value->child(0) = m_value->child(0)->child(0);
                    m_value->child(1) = newConstant;
                    m_changed = true;
                }
            }

            // Turn this: VectorAnd(valueX, valueX)
            // Into this: valueX.
            if (m_value->child(0) == m_value->child(1)) {
                replaceWithIdentity(m_value->child(0));
                break;
            }

            // Turn this: VectorAnd(value, zero-constant)
            // Into this: zero-constant.
            if (m_value->child(1)->isV128(vectorAllZeros())) {
                replaceWithIdentity(m_value->child(1));
                break;
            }

            // Turn this: VectorAnd(value, all-ones)
            // Into this: value.
            if (m_value->child(1)->isV128(vectorAllOnes())) {
                replaceWithIdentity(m_value->child(0));
                break;
            }

            // Turn this: VectorAnd(Op(value, constant1), constant2)
            //     where !(constant1 & constant2)
            //       and Op is VectorOr or VectorXor
            // into this: VectorAnd(value, constant2)
            if (m_value->child(1)->hasV128()) {
                bool replaced = false;
                v128_t constant2 = m_value->child(1)->asV128();
                switch (m_value->child(0)->opcode()) {
                case VectorOr:
                case VectorXor:
                    if (m_value->child(0)->child(1)->hasV128()
                        && bitEquals(vectorAnd(m_value->child(0)->child(1)->asV128(), constant2), vectorAllZeros())) {
                        m_value->child(0) = m_value->child(0)->child(0);
                        m_changed = true;
                        replaced = true;
                        break;
                    }
                    break;
                default:
                    break;
                }
                if (replaced)
                    break;
            }

            // Turn this: VectorAnd(VectorXor(x1, allOnes), VectorXor(x2, allOnes))
            // Into this: VectorXor(VectorOr(x1, x2), allOnes)
            // By applying De Morgan laws
            if (m_value->child(0)->opcode() == VectorXor
                && m_value->child(1)->opcode() == VectorXor
                && (m_value->child(0)->child(1)->isV128(vectorAllOnes()) && m_value->child(1)->child(1)->isV128(vectorAllOnes()))) {
                Value* vectorOr = m_insertionSet.insert<SIMDValue>(m_index, m_value->origin(), VectorOr, B3::V128, SIMDLane::v128, SIMDSignMode::None, m_value->child(0)->child(0), m_value->child(1)->child(0));
                replaceWithNew<SIMDValue>(m_value->origin(), VectorXor, B3::V128, SIMDLane::v128, SIMDSignMode::None, vectorOr, m_value->child(1)->child(1));
                break;
            }

            // Turn this: VectorAnd(VectorXor(x, allOnes), c)
            // Into this: VectorXor(VectorOr(x, ~c), allOnes)
            // This is a variation on the previous optimization, treating c as if it were VectorXor(~c, allOnes)
            // It does not reduce the number of operations, but provides some normalization (we try to get VectorXor by allOnes at the outermost point), and some chance to float Xors to a place where they might get eliminated.
            if (m_value->child(0)->opcode() == VectorXor
                && m_value->child(1)->hasV128()
                && m_value->child(0)->child(1)->isV128(vectorAllOnes())) {
                Value* newConstant = m_value->child(1)->vectorXorConstant(m_proc, m_value->child(0)->child(1));
                ASSERT(newConstant);
                m_insertionSet.insertValue(m_index, newConstant);
                Value* vectorOr = m_insertionSet.insert<SIMDValue>(m_index, m_value->origin(), VectorOr, B3::V128, SIMDLane::v128, SIMDSignMode::None, m_value->child(0)->child(0), newConstant);
                replaceWithNew<SIMDValue>(m_value->origin(), VectorXor, B3::V128, SIMDLane::v128, SIMDSignMode::None, vectorOr, m_value->child(0)->child(1));
                break;
            }

            break;
        }

        case VectorXor: {
            handleCommutativity();

            // Turn this: VectorXor(constant1, constant2)
            // Into this: constant1 ^ constant2
            if (Value* constantVectorXor = m_value->child(0)->vectorXorConstant(m_proc, m_value->child(1))) {
                replaceWithNewValue(constantVectorXor);
                break;
            }

            // Turn this: VectorXor(VectorXor(value, constant1), constant2)
            // Into this: VectorXor(value, constant1 ^ constant2).
            if (m_value->child(0)->opcode() == VectorXor) {
                Value* newConstant = m_value->child(1)->vectorXorConstant(m_proc, m_value->child(0)->child(1));
                if (newConstant) {
                    m_insertionSet.insertValue(m_index, newConstant);
                    m_value->child(0) = m_value->child(0)->child(0);
                    m_value->child(1) = newConstant;
                    m_changed = true;
                }
            }

            // Turn this: VectorXor(valueX, valueX)
            // Into this: zero-constant.
            if (m_value->child(0) == m_value->child(1)) {
                replaceWithNewValue(m_proc.addConstant(m_value->origin(), B3::V128, vectorAllZeros()));
                break;
            }

            // Turn this: VectorXor(value, zero-constant)
            // Into this: value.
            if (m_value->child(1)->isV128(vectorAllZeros())) {
                replaceWithIdentity(m_value->child(0));
                break;
            }

            break;
        }

        case VectorShl: {
            SIMDValue* value = m_value->as<SIMDValue>();
            if (value->child(1)->hasInt32() && value->child(1)->asInt32() == 1) {
                replaceWithNew<SIMDValue>(m_value->origin(), VectorAdd, B3::V128, value->simdLane(), SIMDSignMode::None, m_value->child(0), m_value->child(0));
                break;
            }
            break;
        }

        case VectorShr: {
            // Turn this: VectorShr(VectorZipLower(x, x), shiftAmount) where shr is Signed
            // Into this: VectorExtendLow(x, lane, Signed)
            //
            // Turn this: VectorShr(VectorZipHigher(x, x), shiftAmount) where shr is Signed
            // Into this: VectorExtendHigh(x, lane, Signed)
            //
            // VectorZip{Lower,Higher}(x, x) interleaves elements: [x[i],x[i],...]
            // Interpreted as the wider lane and shifted right by the source element's bit width,
            // this sign-extends the narrower element to the wider one.
            //
            // Supported combinations:
            //   shr i16x8 by 8  + zip i8x16  -> i8->i16 sign extension
            //   shr i32x4 by 16 + zip i16x8  -> i16->i32 sign extension
            //   shr i64x2 by 32 + zip i32x4  -> i32->i64 sign extension
            SIMDValue* shr = m_value->as<SIMDValue>();
            Value* zip = m_value->child(0);
            if (shr->signMode() == SIMDSignMode::Signed
                && (zip->opcode() == VectorZipLower || zip->opcode() == VectorZipHigher)
                && zip->child(0) == zip->child(1)) {
                SIMDLane zipLane = zip->as<SIMDValue>()->simdLane();
                if (wideningLaneFor(zipLane) == shr->simdLane() && m_value->child(1)->isInt32(elementByteSize(zipLane) * 8)) {
                    Opcode extendOp = zip->opcode() == VectorZipLower ? VectorExtendLow : VectorExtendHigh;
                    replaceWithNew<SIMDValue>(m_value->origin(), extendOp, B3::V128, shr->simdLane(), SIMDSignMode::Signed, zip->child(0));
                    break;
                }
            }
            break;
        }

        case VectorDotProduct: {
            handleCommutativity();

            // Turn this: VectorDotProduct(v, splatOne16)
            // Into this: VectorExtaddPairwise(v)
            constexpr v128_t splatOne16 = v128_t::fromU16x8(1, 1, 1, 1, 1, 1, 1, 1);
#if CPU(X86_64)
            // There it is the same multiplication with the ones made on the spot, in a form that needs AVX.
            if (!m_proc.policy().targetFeatures.contains(CPUFeature::AVX))
                break;
#endif
            if (m_value->child(1)->hasV128() && bitEquals(m_value->child(1)->asV128(), splatOne16)) {
                // VectorExtaddPairwise uses the input lane type (i16x8), not the output (i32x4).
                replaceWithNew<SIMDValue>(m_value->origin(), VectorExtaddPairwise, B3::V128, SIMDLane::i16x8, SIMDSignMode::Signed, m_value->child(0));
                break;
            }
            break;
        }

        case VectorSwizzle: {
            if (m_value->numChildren() == 2 && m_value->child(1)->hasV128()) {
                Value* inner = m_value->child(0);
                v128_t pattern = m_value->child(1)->asV128();
                if (SIMDShuffle::isIdentity(pattern)) {
                    replaceWithIdentity(inner);
                    break;
                }

                if (SIMDShuffle::isAllOutOfBoundsForUnaryShuffle(pattern)) {
                    replaceWithNewValue(m_proc.addConstant(m_value->origin(), B3::V128, vectorAllZeros()));
                    break;
                }

                if (inner->opcode() == VectorSwizzle && inner->numChildren() == 2) {
                    if (inner->child(1)->hasV128()) {
                        v128_t outerPat = m_value->child(1)->asV128();
                        v128_t innerPat = inner->child(1)->asV128();
                        v128_t composed = SIMDShuffle::composeUnaryShuffle(outerPat, innerPat);
                        Value* newPattern = m_proc.addConstant(m_value->origin(), B3::V128, composed);
                        m_insertionSet.insertValue(m_index, newPattern);
                        replaceWithNew<SIMDValue>(m_value->origin(), VectorSwizzle, B3::V128, SIMDLane::i8x16, SIMDSignMode::None, inner->child(0), newPattern);
                        break;
                    }
                }

                if (auto dup = SIMDShuffle::isDupElement(pattern)) {
                    auto [lane, index] = *dup;
                    replaceWithNew<SIMDValue>(m_value->origin(), VectorDupElement, B3::V128, lane, SIMDSignMode::None, index, inner);
                    break;
                }

                if (m_pass == ReduceStrengthPass::Final) {
                    // Check if this unary pattern matches a canonical instruction
                    // (UZP, ZIP, TRN) when treated as both inputs being the same register.
                    // Reduce to the dedicated B3 opcode if supported on the current platform.
                    {
                        auto canonical = SIMDShuffle::tryMatchUnaryAsBinaryCanonical(pattern);
                        if (auto info = canonicalShuffleInfo(canonical)) {
                            auto newOp = info->opcode;
                            ASSERT(newOp != VectorReverse);
                            replaceWithNew<SIMDValue>(m_value->origin(), newOp, B3::V128, info->lane, SIMDSignMode::None, inner, inner);
                            break;
                        }
                    }

                    // General unary EXT (byte rotation): {k, k+1, ..., 15, 0, 1, ..., k-1}
                    // Subsumes S64x2Reverse (which is EXT #8).
                    if (auto offset = SIMDShuffle::isUnaryEXT(pattern)) {
                        replaceWithNew<SIMDValue>(m_value->origin(), VectorExtractPair, B3::V128, SIMDLane::i8x16, SIMDSignMode::None, static_cast<uint8_t>(*offset), inner, inner);
                        break;
                    }

                    // Also try unary-specific patterns (REV).
                    {
                        auto canonical = SIMDShuffle::tryMatchCanonicalUnary(pattern);
                        if (auto info = canonicalShuffleInfo(canonical)) {
                            if (info->opcode == VectorReverse) {
                                replaceWithNew<SIMDValue>(m_value->origin(), info->opcode, B3::V128, info->lane, SIMDSignMode::None, info->groupSize, inner);
                                break;
                            }
                        }
                    }
                }
                break;
            }

            // Compose shuffle-of-shuffle patterns into a single shuffle.
            //
            // We look for a 3-child (binary) VectorSwizzle whose child(0) or child(1) is a
            // 2-child (unary) VectorSwizzle with a single use. The outer and inner shuffle
            // patterns are composed into a single pattern, eliminating one shuffle operation.
            //
            // Before:
            //   inner = VectorSwizzle(innerSrc, innerPattern)          ; unary shuffle
            //   outer = VectorSwizzle(inner, other, outerPattern)      ; binary shuffle using inner's result
            //   -- or --
            //   outer = VectorSwizzle(other, inner, outerPattern)      ; binary shuffle with inner on other side
            //
            // After composition:
            //   composed = VectorSwizzle(innerSrc, other, composedPattern)   ; single binary shuffle
            //   -- or, if all composed indices come from one side --
            //   composed = VectorSwizzle(src, composedPattern)               ; single unary shuffle
            //
            // The composedPattern is computed by chasing each output byte through the outer pattern,
            // and if it references the inner's output, further chasing through the inner pattern to
            // find the original source byte.
            //
            // Example (from argon2/BLAKE2b):
            //   inner = VectorSwizzle(b, dupLowPattern)                ; dup low 64-bit element of b
            //   outer = VectorSwizzle(a, inner, {8..15, 24..31})       ; UZP2.2D: {a[hi64], inner[hi64]}
            //   Composed: {a[hi64], b[lo64]} — inner[hi64] = dupLow(b)[hi64] = b[lo64]
            //   Result: VectorSwizzle(a, b, {8..15, 16..23})           ; EXT #8
            if (m_value->numChildren() == 3 && m_value->child(2)->hasV128()) {
                v128_t pattern = m_value->child(2)->asV128();
                if (m_pass == ReduceStrengthPass::Final) {
                    // Try to match binary canonical patterns (UZP, ZIP, TRN).
                    {
                        auto canonical = SIMDShuffle::tryMatchCanonicalBinary(pattern);
                        if (auto info = canonicalShuffleInfo(canonical)) {
                            auto newOp = info->opcode;
                            ASSERT(newOp != VectorReverse);
                            replaceWithNew<SIMDValue>(m_value->origin(), newOp, B3::V128, info->lane, SIMDSignMode::None, m_value->child(0), m_value->child(1));
                            break;
                        }
                    }

                    // Try EXT pattern: contiguous byte extraction from concatenation.
                    if (auto extInfo = SIMDShuffle::isEXTWithSwap(pattern)) {
                        if (extInfo->needsSwap)
                            replaceWithNew<SIMDValue>(m_value->origin(), VectorExtractPair, B3::V128, SIMDLane::i8x16, SIMDSignMode::None, static_cast<uint8_t>(extInfo->offset), m_value->child(1), m_value->child(0));
                        else
                            replaceWithNew<SIMDValue>(m_value->origin(), VectorExtractPair, B3::V128, SIMDLane::i8x16, SIMDSignMode::None, static_cast<uint8_t>(extInfo->offset), m_value->child(0), m_value->child(1));
                        break;
                    }
                }

                // If both inputs are the same value, normalize all indices to 0-15 range
                // and convert to a 2-child (unary) VectorSwizzle.
                // e.g. {0,1,2,3,4,5,6,7, 16,17,18,19,20,21,22,23} with child(0)==child(1)
                // becomes {0,1,2,3,4,5,6,7, 0,1,2,3,4,5,6,7} which can then be detected as DUP.
                if (m_value->child(0) == m_value->child(1)) {
                    v128_t newPattern = pattern;
                    for (unsigned i = 0; i < 16; ++i) {
                        if (newPattern.u8x16[i] >= 16 && newPattern.u8x16[i] < 32)
                            newPattern.u8x16[i] -= 16;
                    }
                    Value* newPatternValue = m_proc.addConstant(m_value->origin(), B3::V128, newPattern);
                    m_insertionSet.insertValue(m_index, newPatternValue);
                    replaceWithNew<SIMDValue>(m_value->origin(), VectorSwizzle, B3::V128, SIMDLane::i8x16, SIMDSignMode::None, m_value->child(0), newPatternValue);
                    break;
                }

                if (auto result = SIMDShuffle::isOnlyOneSideMask(pattern)) {
                    auto [child, newPattern] = result.value();
                    switch (child) {
                    case SIMDShuffleSide::Left: {
                        Value* newPatternValue = m_proc.addConstant(m_value->origin(), B3::V128, newPattern);
                        m_insertionSet.insertValue(m_index, newPatternValue);
                        replaceWithNew<SIMDValue>(m_value->origin(), VectorSwizzle, B3::V128, SIMDLane::i8x16, SIMDSignMode::None, m_value->child(0), newPatternValue);
                        break;
                    }
                    case SIMDShuffleSide::Right: {
                        Value* newPatternValue = m_proc.addConstant(m_value->origin(), B3::V128, newPattern);
                        m_insertionSet.insertValue(m_index, newPatternValue);
                        replaceWithNew<SIMDValue>(m_value->origin(), VectorSwizzle, B3::V128, SIMDLane::i8x16, SIMDSignMode::None, m_value->child(1), newPatternValue);
                        break;
                    }
                    case SIMDShuffleSide::AllOutOfBounds: {
                        replaceWithNewValue(m_proc.addConstant(m_value->origin(), B3::V128, vectorAllZeros()));
                        break;
                    }
                    }
                    break;
                }

                auto tryFoldVectorSwizzle = [&](unsigned innerIndex, unsigned otherIndex) -> bool {
                    Value* inner = m_value->child(innerIndex);

                    // The inner must be a unary VectorSwizzle with a constant pattern.
                    if (inner->opcode() != VectorSwizzle)
                        return false;

                    if (inner->numChildren() != 2)
                        return false;

                    if (!inner->child(1)->hasV128())
                        return false;

                    v128_t innerPattern = inner->child(1)->asV128();
                    // Compose: for each output byte, chase through outer → inner patterns
                    // to find the original source byte index.
                    v128_t newPattern = SIMDShuffle::composeShuffle(pattern, innerPattern, innerIndex == 0);

                    // After composition, the new shuffle reads from innerSrc (the inner's
                    // original input) and other (the outer's other child).
                    Value* innerSrc = inner->child(0);
                    Value* other = m_value->child(otherIndex);

                    // Maintain the convention: child(0) = newChild0, child(1) = newChild1.
                    // If inner was child(0), innerSrc becomes newChild0 and other stays newChild1.
                    // If inner was child(1), other stays newChild0 and innerSrc becomes newChild1.
                    Value* newChild0;
                    Value* newChild1;
                    if (innerIndex == 0) {
                        newChild0 = innerSrc;
                        newChild1 = other;
                    } else {
                        newChild0 = other;
                        newChild1 = innerSrc;
                    }

                    // If all composed indices reference only one side (0..15 or 16..31),
                    // emit a 2-child unary shuffle instead of a 3-child binary shuffle.
                    // This enables further optimizations like DUP detection in ReduceStrength.
                    if (auto result = SIMDShuffle::isOnlyOneSideMask(newPattern)) {
                        auto [child, unaryPattern] = result.value();
                        switch (child) {
                        case SIMDShuffleSide::Left: {
                            Value* newPatternValue = m_proc.addConstant(m_value->origin(), B3::V128, unaryPattern);
                            m_insertionSet.insertValue(m_index, newPatternValue);
                            replaceWithNew<SIMDValue>(m_value->origin(), VectorSwizzle, B3::V128, SIMDLane::i8x16, SIMDSignMode::None, newChild0, newPatternValue);
                            break;
                        }
                        case SIMDShuffleSide::Right: {
                            Value* newPatternValue = m_proc.addConstant(m_value->origin(), B3::V128, unaryPattern);
                            m_insertionSet.insertValue(m_index, newPatternValue);
                            replaceWithNew<SIMDValue>(m_value->origin(), VectorSwizzle, B3::V128, SIMDLane::i8x16, SIMDSignMode::None, newChild1, newPatternValue);
                            break;
                        }
                        case SIMDShuffleSide::AllOutOfBounds: {
                            replaceWithNewValue(m_proc.addConstant(m_value->origin(), B3::V128, vectorAllZeros()));
                            break;
                        }
                        }
                        return true;
                    }

                    Value* newPat = m_proc.addConstant(m_value->origin(), B3::V128, newPattern);
                    m_insertionSet.insertValue(m_index, newPat);
                    replaceWithNew<SIMDValue>(m_value->origin(), VectorSwizzle, B3::V128, SIMDLane::i8x16, SIMDSignMode::None, newChild0, newChild1, newPat);
                    return true;
                };

                if (tryFoldVectorSwizzle(0, 1))
                    break;

                if (tryFoldVectorSwizzle(1, 0))
                    break;
            }
            break;
        }

        case VectorUnzipEven: {
            // Turn this: VectorUnzipEven(i64x2, i64x2)
            // Into this: VectorDupElement(i64x2, 0)
            if (tryReduceSameInputShuffleToDup(0))
                break;
            break;
        }

        case VectorUnzipOdd: {
            // Turn this: VectorUnzipOdd(i64x2, i64x2)
            // Into this: VectorDupElement(i64x2, 1)
            if (tryReduceSameInputShuffleToDup(1))
                break;
            break;
        }

        case VectorZipLower: {
            // Turn this: VectorZipLower(x, zeroConstant) with a widenable integer lane
            // Into this: VectorExtendLow(x, widerLane, Unsigned)
            //
            // zip1(x, 0) interleaves each narrow element of x's low half with a zero
            // element, which is exactly an unsigned widening of the low half (uxtl / pmovzx).
            //   zip i8x16  -> i8 ->i16 zero extension
            //   zip i16x8  -> i16->i32 zero extension
            //   zip i32x4  -> i32->i64 zero extension
            if (SIMDValue* zip = m_value->as<SIMDValue>(); zip->child(1)->isV128(vectorAllZeros())) {
                if (auto widerLane = wideningLaneFor(zip->simdLane())) {
                    replaceWithNew<SIMDValue>(m_value->origin(), VectorExtendLow, B3::V128, *widerLane, SIMDSignMode::Unsigned, zip->child(0));
                    break;
                }
            }
            // Turn this: VectorZipLower(i64x2, i64x2)
            // Into this: VectorDupElement(i64x2, 0)
            if (tryReduceSameInputShuffleToDup(0))
                break;
            break;
        }

        case VectorZipHigher: {
            // Turn this: VectorZipHigher(x, zeroConstant) with a widenable integer lane
            // Into this: VectorExtendHigh(x, widerLane, Unsigned)
            if (SIMDValue* zip = m_value->as<SIMDValue>(); zip->child(1)->isV128(vectorAllZeros())) {
                if (auto widerLane = wideningLaneFor(zip->simdLane())) {
                    replaceWithNew<SIMDValue>(m_value->origin(), VectorExtendHigh, B3::V128, *widerLane, SIMDSignMode::Unsigned, zip->child(0));
                    break;
                }
            }
            // Turn this: VectorZipHigher(i64x2, i64x2)
            // Into this: VectorDupElement(i64x2, 1)
            if (tryReduceSameInputShuffleToDup(1))
                break;
            break;
        }

        case VectorTransposeEven: {
            ASSERT(isARM64());
            // Turn this: VectorTransposeEven(i64x2, i64x2)
            // Into this: VectorDupElement(i64x2, 0)
            if (tryReduceSameInputShuffleToDup(0))
                break;
            break;
        }

        case VectorTransposeOdd: {
            ASSERT(isARM64());
            // Turn this: VectorTransposeOdd(i64x2, i64x2)
            // Into this: VectorDupElement(i64x2, 1)
            if (tryReduceSameInputShuffleToDup(1))
                break;
            break;
        }

        case VectorMul: {
            if constexpr (isARM64()) {
                SIMDValue* value = m_value->as<SIMDValue>();
                Value* left = m_value->child(0);
                Value* right = m_value->child(1);

                if (!scalarTypeIsFloatingPoint(value->simdInfo().lane))
                    break;

                auto tryReplaceWithVectorMulByElement = [&] (Value* left, Value* right) -> bool {
                    if (right->opcode() != VectorDupElement)
                        return false;
                    if (elementByteSize(right->as<SIMDValue>()->simdInfo().lane) != elementByteSize(value->simdInfo().lane))
                        return false;
                    replaceWithNew<SIMDValue>(value->origin(), VectorMulByElement, B3::V128, value->simdInfo(), right->as<SIMDValue>()->immediate(), left, right->child(0));
                    return true;
                };

                if (tryReplaceWithVectorMulByElement(left, right) || tryReplaceWithVectorMulByElement(right, left))
                    break;
            }
            break;
        }

        case VectorSplat: {
            SIMDValue* value = m_value->as<SIMDValue>();
            v128_t constant { };
            switch (value->simdLane()) {
            case SIMDLane::i8x16: {
                if (value->child(0)->hasInt32()) {
                    uint8_t value = static_cast<uint8_t>(std::bit_cast<uint32_t>(m_value->child(0)->asInt32()));
                    for (unsigned i = 0; i < 16; ++i)
                        constant.u8x16[i] = value;
                    replaceWithNewValue(m_proc.addConstant(m_value->origin(), B3::V128, constant));
                    break;
                }
                break;
            }
            case SIMDLane::i16x8: {
                if (value->child(0)->hasInt32()) {
                    uint16_t value = static_cast<uint16_t>(std::bit_cast<uint32_t>(m_value->child(0)->asInt32()));
                    for (unsigned i = 0; i < 8; ++i)
                        constant.u16x8[i] = value;
                    replaceWithNewValue(m_proc.addConstant(m_value->origin(), B3::V128, constant));
                    break;
                }
                break;
            }
            case SIMDLane::i32x4: {
                if (value->child(0)->hasInt32()) {
                    uint32_t value = std::bit_cast<uint32_t>(m_value->child(0)->asInt32());
                    for (unsigned i = 0; i < 4; ++i)
                        constant.u32x4[i] = value;
                    replaceWithNewValue(m_proc.addConstant(m_value->origin(), B3::V128, constant));
                    break;
                }
                break;
            }
            case SIMDLane::i64x2: {
                if (value->child(0)->hasInt64()) {
                    uint64_t value = std::bit_cast<uint64_t>(m_value->child(0)->asInt64());
                    for (unsigned i = 0; i < 2; ++i)
                        constant.u64x2[i] = value;
                    replaceWithNewValue(m_proc.addConstant(m_value->origin(), B3::V128, constant));
                    break;
                }
                break;
            }
            case SIMDLane::f32x4: {
                if (value->child(0)->hasFloat()) {
                    float value = m_value->child(0)->asFloat();
                    for (unsigned i = 0; i < 4; ++i)
                        constant.f32x4[i] = value;
                    replaceWithNewValue(m_proc.addConstant(m_value->origin(), B3::V128, constant));
                    break;
                }
                break;
            }
            case SIMDLane::f64x2: {
                if (value->child(0)->hasDouble()) {
                    double value = m_value->child(0)->asDouble();
                    for (unsigned i = 0; i < 2; ++i)
                        constant.f64x2[i] = value;
                    replaceWithNewValue(m_proc.addConstant(m_value->origin(), B3::V128, constant));
                    break;
                }
                break;
            }
            default:
                break;
            }
            break;
        }

#if ENABLE(WEBASSEMBLY)
        case WasmStructGet:
        case WasmStructSet: {
            // Clearing the trap bit in place rather than inserting a replacement keeps this the
            // same Value, which the wasm-GC redundancy tracking needs in order to see it at all:
            // an inserted replacement stays in m_insertionSet, outside the block, until the walk
            // has finished.
            if (m_value->traps()) {
                Value* base = m_value->child(0);
                bool baseIsNonNull = base->opcode() == WasmStructNew
                    || (base->opcode() == WasmRefCast && !base->as<WasmRefTypeCheckValue>()->allowNull());
                if (baseIsNonNull) {
                    Kind kind = m_value->kind();
                    kind.setTraps(false);
                    m_value->setKindUnsafely(kind);
                    m_changed = true;
                }
            }
            break;
        }

        case WasmArrayLength: {
            // WasmArrayNew always returns a non-null array of the requested size,
            // so array.len(array.new(instance, structureID, size)) == size.
            if (m_value->child(0)->opcode() == WasmArrayNew) {
                replaceWithIdentity(m_value->child(0)->as<WasmArrayNewValue>()->size());
                break;
            }

            if (m_value->traps()) {
                switch (m_value->child(0)->opcode()) {
                case WasmRefCast: {
                    if (!m_value->child(0)->as<WasmRefTypeCheckValue>()->allowNull()) {
                        Value* newValue = m_insertionSet.insert<WasmArrayLengthValue>(m_index, WasmArrayLength, Int32, m_value->origin(), m_value->child(0));
                        newValue->as<WasmArrayLengthValue>()->setRange(m_value->as<WasmArrayLengthValue>()->range());
                        replaceWithIdentity(newValue);
                    }
                    break;
                }
                default:
                    break;
                }
            }
            break;
        }

        case WasmRefCast: {
            auto* cast = m_value->as<WasmRefTypeCheckValue>();
            auto* child = cast->child(0);
            if (child->opcode() == WasmStructNew) {
                auto* structNew = child->as<WasmStructNewValue>();
                auto rtt = structNew->rtt();
                int32_t toHeapType = cast->targetHeapType();
                RefPtr targetRTT = cast->targetRTT();
                if (Wasm::isTypeIndexHeapType(toHeapType)) {
                    if (rtt->isSubRTT(*targetRTT)) {
                        // shouldNegate can only be set on WasmRefTest.
                        ASSERT(!cast->shouldNegate());
                        replaceWithIdentity(structNew);
                        break;
                    }
                }
            }

            auto replaceWithNullTrapping = [&] {
                auto flags = cast->flags();
                flags.remove(WasmRefTypeCheckFlag::AllowNull);
                SUPPRESS_UNCOUNTED_ARG Value* newValue;
                if (cast->hasTargetStructureID())
                    newValue = m_insertionSet.insert<WasmRefTypeCheckValue>(m_index, trapping(WasmRefCast), Int64, cast->origin(), cast->targetHeapType(), flags, cast->targetRTT(), cast->child(0), cast->child(1));
                else
                    newValue = m_insertionSet.insert<WasmRefTypeCheckValue>(m_index, trapping(WasmRefCast), Int64, cast->origin(), cast->targetHeapType(), flags, cast->targetRTT(), cast->child(0));
                replaceWithIdentity(newValue);
            };

            if (cast->allowNull()) {
                // This is really common in JetStream3/j2cl-box2d-wasm, which uses J2CL, Java to wasm compiler.
                // When you write a code in Java like,
                //
                //     ((Derived)instance).field
                //
                //  Cast itself does not trap even if instance is null. But field access will trap if it is null.
                //  This will be represented as a sequence of code like,
                //
                //      @a: WasmRefCast<Trap>(..., allowNull = true)
                //      @b: WasmStructGet<Trap>(@a, ...)
                //
                //  But if they are subsequent, we can convert them into
                //
                //      @a: WasmRefCast<Trap>(..., allowNull = false)
                //      @b: WasmStructGet(@a, ...)
                //
                // This is more efficient since WasmRefCast can leverage signal handler based null trap.
                constexpr unsigned maxSubsequentValues = 5;
                for (unsigned i = 1; i < maxSubsequentValues; ++i) {
                    if (m_index + i >= m_block->size())
                        break;
                    auto* value = m_block->at(m_index + i);
                    auto effects = value->effects();
                    if (value->opcode() == WasmStructGet) {
                        if (value->child(0) == cast) {
                            replaceWithNullTrapping();
                            break;
                        }
                    }
                    if (value->opcode() == WasmStructSet) {
                        if (value->child(0) == cast) {
                            replaceWithNullTrapping();
                            break;
                        }
                    }
                    if (effects.exitsSideways || effects.writes)
                        break;
                }
            }
            break;
        }

        case WasmRefTest: {
            auto* cast = m_value->as<WasmRefTypeCheckValue>();
            auto* child = cast->child(0);
            if (child->opcode() == WasmStructNew) {
                auto* structNew = child->as<WasmStructNewValue>();
                auto rtt = structNew->rtt();
                int32_t toHeapType = cast->targetHeapType();
                RefPtr targetRTT = cast->targetRTT();
                if (Wasm::isTypeIndexHeapType(toHeapType)) {
                    const bool isSubtype = rtt->isSubRTT(*targetRTT);
                    replaceWithNewValue(m_proc.addIntConstant(m_value, cast->shouldNegate() ? !isSubtype : isSubtype));
                    break;
                }
            }
            break;
        }

#endif // ENABLE(WEBASSEMBLY)

        default:
            break;
        }
    }

    static bool shouldSwapBinaryOperands(Value* value)
    {
        // Note that we have commutative operations that take more than two children. Those operations may
        // commute their first two children while leaving the rest unaffected.
        ASSERT(value->numChildren() >= 2);

        // Leave it alone if the right child is a constant.
        if (value->child(1)->isConstant()
            || value->child(0)->opcode() == AtomicStrongCAS)
            return false;

        if (value->child(0)->isConstant())
            return true;

        if (value->child(1)->opcode() == AtomicStrongCAS)
            return true;

        // Sort the operands. This is an important canonicalization. We use the index instead of
        // the address to make this at least slightly deterministic.
        if (value->child(0)->index() > value->child(1)->index())
            return true;

        return false;
    }

    // Turn this: Add(constant, value)
    // Into this: Add(value, constant)
    //
    // Also:
    // Turn this: Add(value1, value2)
    // Into this: Add(value2, value1)
    // If we decide that value2 coming first is the canonical ordering.
    void handleCommutativity()
    {
        if (shouldSwapBinaryOperands(m_value)) {
            std::swap(m_value->child(0), m_value->child(1));
            m_changed = true;
        }
    }

    // Turn this: BitOr(Shl(value, N), ZShr(value, M))
    //            BitXor(Shl(value, N), ZShr(value, M))
    // Into this: RotR(value, M)
    // where N, M are constants in (0, width) and N + M == width (32 or 64).
    // We emit RotR rather than RotL because ARM64 has no rotate-left directly.
    bool handleRotateFromShiftXorOr()
    {
        ASSERT(m_value->opcode() == BitOr || m_value->opcode() == BitXor);
        unsigned width = m_value->type() == Int32 ? 32 : m_value->type() == Int64 ? 64 : 0;
        if (!width)
            return false;

        auto tryMatch = [&](Value* shl, Value* shr) -> bool {
            if (shl->opcode() != Shl || shr->opcode() != ZShr)
                return false;
            if (shl->child(0) != shr->child(0))
                return false;
            if (!shl->child(1)->hasInt32() || !shr->child(1)->hasInt32())
                return false;
            unsigned n = static_cast<unsigned>(shl->child(1)->asInt32()) & (width - 1);
            unsigned m = static_cast<unsigned>(shr->child(1)->asInt32()) & (width - 1);
            if (!n || n + m != width)
                return false;

            Value* amount = m_insertionSet.insert<Const32Value>(m_index, m_value->origin(), static_cast<int32_t>(m));
            replaceWithNew<Value>(RotR, m_value->origin(), shl->child(0), amount);
            return true;
        };

        if (tryMatch(m_value->child(0), m_value->child(1)))
            return true;
        if (tryMatch(m_value->child(1), m_value->child(0)))
            return true;
        return false;
    }

    static constexpr unsigned maxShiftedInt52TreeDepth = 4;
    static constexpr unsigned maxShiftedInt52TreeNodes = 8;

    // When every leaf of an Add/Sub tree has its low int52ShiftAmount bits zero, so does every
    // intermediate sum, and bits [12, 44) of the sum are the 32-bit sum of the leaves' bits [12, 44).
    // That lets Trunc(SShr(tree, $12)) be computed entirely in 32 bits.
    static bool canTruncateShiftedInt52(Value* value, unsigned depth, Vector<Value*, maxShiftedInt52TreeNodes>& visited)
    {
        if (value->hasInt64())
            return !(value->asInt64() & ((1LL << JSValue::int52ShiftAmount) - 1));
        if (value->opcode() == Shl)
            return value->child(1)->isInt32(JSValue::int52ShiftAmount) && value->child(0)->opcode() == SExt32;
        if ((value->opcode() == Add || value->opcode() == Sub) && depth) {
            if (visited.contains(value))
                return true;
            if (visited.size() >= maxShiftedInt52TreeNodes)
                return false;
            if (!canTruncateShiftedInt52(value->child(0), depth - 1, visited)
                || !canTruncateShiftedInt52(value->child(1), depth - 1, visited))
                return false;
            if (visited.size() >= maxShiftedInt52TreeNodes)
                return false;
            visited.append(value);
            return true;
        }
        return false;
    }

    Value* truncateShiftedInt52(Value* value, Vector<std::pair<Value*, Value*>, 16>& memo)
    {
        if (value->opcode() == Shl)
            return value->child(0)->child(0);
        for (auto& [original, truncated] : memo) {
            if (original == value)
                return truncated;
        }
        Value* result;
        if (value->hasInt64())
            result = m_insertionSet.insert<Const32Value>(m_index, value->origin(), static_cast<int32_t>(value->asInt64() >> JSValue::int52ShiftAmount));
        else {
            Value* left = truncateShiftedInt52(value->child(0), memo);
            Value* right = truncateShiftedInt52(value->child(1), memo);
            result = m_insertionSet.insert<Value>(m_index, value->opcode(), value->origin(), left, right);
        }
        memo.append({ value, result });
        return result;
    }

    // For Op==Add or Sub, turn any of these:
    //      Op(Mul(x1, x2), Mul(x1, x3))
    //      Op(Mul(x2, x1), Mul(x1, x3))
    //      Op(Mul(x1, x2), Mul(x3, x1))
    //      Op(Mul(x2, x1), Mul(x3, x1))
    // Into this: Mul(x1, Op(x2, x3))
    bool handleMulDistributivity()
    {
        ASSERT(m_value->opcode() == Add || m_value->opcode() == Sub);
        Value* x1 = nullptr;
        Value* x2 = nullptr;
        Value* x3 = nullptr;
        if (m_value->child(0)->opcode() == Mul && m_value->child(1)->opcode() == Mul) {
            if (m_value->child(0)->child(0) == m_value->child(1)->child(0)) {
                // Op(Mul(x1, x2), Mul(x1, x3))
                x1 = m_value->child(0)->child(0);
                x2 = m_value->child(0)->child(1);
                x3 = m_value->child(1)->child(1);
            } else if (m_value->child(0)->child(1) == m_value->child(1)->child(0)) {
                // Op(Mul(x2, x1), Mul(x1, x3))
                x1 = m_value->child(0)->child(1);
                x2 = m_value->child(0)->child(0);
                x3 = m_value->child(1)->child(1);
            } else if (m_value->child(0)->child(0) == m_value->child(1)->child(1)) {
                // Op(Mul(x1, x2), Mul(x3, x1))
                x1 = m_value->child(0)->child(0);
                x2 = m_value->child(0)->child(1);
                x3 = m_value->child(1)->child(0);
            } else if (m_value->child(0)->child(1) == m_value->child(1)->child(1)) {
                // Op(Mul(x2, x1), Mul(x3, x1))
                x1 = m_value->child(0)->child(1);
                x2 = m_value->child(0)->child(0);
                x3 = m_value->child(1)->child(0);
            }
        }
        if (x1 != nullptr) {
            ASSERT(x2 != nullptr && x3 != nullptr);
            Value* newOp = m_insertionSet.insert<Value>(m_index, m_value->opcode(), m_value->origin(), x2, x3);
            replaceWithNew<Value>(Mul, m_value->origin(), x1, newOp);
            return true;
        }
        return false;
    }

    // For Op==BitOr or BitXor, turn any of these:
    //      Op(BitAnd(x1, x2), BitAnd(x1, x3))
    //      Op(BitAnd(x2, x1), BitAnd(x1, x3))
    //      Op(BitAnd(x1, x2), BitAnd(x3, x1))
    //      Op(BitAnd(x2, x1), BitAnd(x3, x1))
    // Into this: BitAnd(Op(x2, x3), x1)
    // And any of these:
    //      Op(BitAnd(x1, x2), x1)
    //      Op(BitAnd(x2, x1), x1)
    //      Op(x1, BitAnd(x1, x2))
    //      Op(x1, BitAnd(x2, x1))
    // Into this: BitAnd(Op(x2, x1), x1)
    // This second set is equivalent to doing x1 => BitAnd(x1, x1), and then applying the first set.
    // It does not reduce the number of operations executed, but provides some useful normalization: we prefer to have BitAnd at the outermost, then BitXor, and finally BitOr at the innermost
    bool handleBitAndDistributivity()
    {
        ASSERT(m_value->opcode() == BitOr || m_value->opcode() == BitXor);
        Value* x1 = nullptr;
        Value* x2 = nullptr;
        Value* x3 = nullptr;
        if (m_value->child(0)->opcode() == BitAnd && m_value->child(1)->opcode() == BitAnd) {
            if (m_value->child(0)->child(0) == m_value->child(1)->child(0)) {
                x1 = m_value->child(0)->child(0);
                x2 = m_value->child(0)->child(1);
                x3 = m_value->child(1)->child(1);
            } else if (m_value->child(0)->child(1) == m_value->child(1)->child(0)) {
                x1 = m_value->child(0)->child(1);
                x2 = m_value->child(0)->child(0);
                x3 = m_value->child(1)->child(1);
            } else if (m_value->child(0)->child(0) == m_value->child(1)->child(1)) {
                x1 = m_value->child(0)->child(0);
                x2 = m_value->child(0)->child(1);
                x3 = m_value->child(1)->child(0);
            } else if (m_value->child(0)->child(1) == m_value->child(1)->child(1)) {
                x1 = m_value->child(0)->child(1);
                x2 = m_value->child(0)->child(0);
                x3 = m_value->child(1)->child(0);
            }
        } else if (m_value->child(0)->opcode() == BitAnd) {
            if (m_value->child(0)->child(0) == m_value->child(1)) {
                x1 = x3 = m_value->child(1);
                x2 = m_value->child(0)->child(1);
            } else if (m_value->child(0)->child(1) == m_value->child(1)) {
                x1 = x3 = m_value->child(1);
                x2 = m_value->child(0)->child(0);
            }
        } else if (m_value->child(1)->opcode() == BitAnd) {
            if (m_value->child(1)->child(0) == m_value->child(0)) {
                x1 = x3 = m_value->child(0);
                x2 = m_value->child(1)->child(1);
            } else if (m_value->child(1)->child(1) == m_value->child(0)) {
                x1 = x3 = m_value->child(0);
                x2 = m_value->child(1)->child(0);
            }
        }
        if (x1 != nullptr) {
            ASSERT(x2 != nullptr && x3 != nullptr);
            Value* bitOp = m_insertionSet.insert<Value>(m_index, m_value->opcode(), m_value->origin(), x2, x3);
            replaceWithNew<Value>(BitAnd, m_value->origin(), x1, bitOp);
            return true;
        }
        return false;
    }

    struct CanonicalizedComparison {
        Opcode opcode;
        Value* operands[2];
    };
    static CanonicalizedComparison canonicalizeComparison(Value* value)
    {
        auto flip = [] (Opcode opcode) {
            switch (opcode) {
            case LessThan:
                return GreaterThan;
            case GreaterThan:
                return LessThan;
            case LessEqual:
                return GreaterEqual;
            case GreaterEqual:
                return LessEqual;
            case Above:
                return Below;
            case Below:
                return Above;
            case AboveEqual:
                return BelowEqual;
            case BelowEqual:
                return AboveEqual;
            default:
                return opcode;
            }
        };
        if (shouldSwapBinaryOperands(value))
            return { flip(value->opcode()), { value->child(1), value->child(0) } };
        return { value->opcode(), { value->child(0), value->child(1) } };
    }

    static bool computesLowWordFromLowWords(Value* value)
    {
        if (value->type() != Int64)
            return false;
        switch (value->opcode()) {
        case Add:
        case Sub:
        case Mul:
        case BitAnd:
        case BitOr:
        case BitXor:
            return true;
        default:
            return false;
        }
    }

    bool truncatesValueComputedFromLowWords()
    {
        if (!m_proc.hasEverAdded(Trunc))
            return false;
        for (Value* value : m_proc.values()) {
            if (value->opcode() == Trunc && computesLowWordFromLowWords(value->child(0)))
                return true;
        }
        return false;
    }

    // A walk may give one of these values a user that needs the high word, and then the operation is computed in both widths.
    void findValuesUsedForLowWord()
    {
        if (!m_narrowsIntegers)
            return;

        // Dead code is gone, so each of these operations is used, itself or through others of them, by a value that is none of them. If that is never a Trunc, it needs the high word.
        if (!truncatesValueComputedFromLowWords()) {
            m_lowWords.clear();
            m_isUsedForLowWord.clearAll();
            return;
        }

        BitVector needsHighWord(m_proc.values().size());
        Vector<Value*, 32> worklist;
        auto needChildren = [&](Value* value) {
            for (Value* child : value->children()) {
                if (computesLowWordFromLowWords(child) && needsHighWord.add(child->index()))
                    worklist.append(child);
            }
        };
        for (Value* value : m_proc.values()) {
            if (value->opcode() != Trunc && !computesLowWordFromLowWords(value))
                needChildren(value);
        }
        while (!worklist.isEmpty())
            needChildren(worklist.takeLast());

        m_lowWords.clear();
        m_isUsedForLowWord.clearAll();
        m_isUsedForLowWord.ensureSize(m_proc.values().size());
        for (Value* value : m_proc.values()) {
            if (computesLowWordFromLowWords(value) && !needsHighWord.quickGet(value->index()))
                m_isUsedForLowWord.quickSet(value->index());
        }
    }

    Value* lowWordOf(Value* wide)
    {
        if (wide->opcode() == SExt32 || wide->opcode() == ZExt32)
            return wide->child(0);
        if (Value* narrow = m_lowWords.get(wide))
            return narrow;
        if (wide->hasInt64())
            return m_insertionSet.insert<Const32Value>(m_index, m_value->origin(), static_cast<int32_t>(wide->asInt64()));
        return m_insertionSet.insert<Value>(m_index, Trunc, m_value->origin(), wide);
    }

    // Beside this: Op(a, b)
    //     where Op is Add, Sub, Mul, BitAnd, BitOr, or BitXor
    //       and nothing uses the high word of Op(a, b)
    // Put this: Op(Trunc(a), Trunc(b))
    // Each Trunc(Op(a, b)) becomes that value, and nothing is left that uses Op(a, b).
    void computeLowWordIfSufficient()
    {
        if (!m_narrowsIntegers || !m_isUsedForLowWord.get(m_value->index()) || !computesLowWordFromLowWords(m_value))
            return;
        Value* left = lowWordOf(m_value->child(0));
        Value* right = lowWordOf(m_value->child(1));
        m_lowWords.add(m_value, m_insertionSet.insert<Value>(m_index, m_value->opcode(), m_value->origin(), left, right));
    }

    // The Int64 that IToD made the double from, where its magnitude is at most 2^bits, so that no bit was rounded away.
    Value* exactIntegerBehind(Value* number, unsigned bits)
    {
        if (number->opcode() != IToD)
            return nullptr;
        Value* integer = number->child(0);
        if (integer->type() == Int32)
            return m_insertionSet.insert<Value>(m_index, SExt32, m_value->origin(), integer);
        IntRange range = rangeFor(integer);
        int64_t limit = 1ll << bits;
        return range.min() >= -limit && range.max() <= limit ? integer : nullptr;
    }

    // Turn this: Add(IToD(a), IToD(b))
    // Into this: IToD(Add(a, b))
    // A sum of two integers of at most 2^52 is at most 2^53, which a double holds exactly. Neither form gives -0.
    bool tryAddIntegersBehindDoubles()
    {
        if (!m_reducesWithRanges || m_value->type() != Double || m_value->child(0)->opcode() != IToD || m_value->child(1)->opcode() != IToD)
            return false;
        Value* left = exactIntegerBehind(m_value->child(0), 52);
        Value* right = left ? exactIntegerBehind(m_value->child(1), 52) : nullptr;
        if (!right)
            return false;
        Value* sum = m_insertionSet.insert<Value>(m_index, m_value->opcode(), m_value->origin(), left, right);
        m_integersConvertedFromDoubles.add(sum);
        replaceWithNew<Value>(IToD, m_value->origin(), sum);
        return true;
    }

    bool tryReduceWithRanges()
    {
        if (!m_reducesWithRanges)
            return false;
        RangeReduction reduction = findRangeReduction(m_proc, m_value);
        switch (reduction.kind) {
        case RangeReduction::Kind::None:
            return false;
        case RangeReduction::Kind::Constant:
            replaceWithNewValue(m_proc.addIntConstant(m_value, reduction.constant));
            return true;
        case RangeReduction::Kind::Value:
            replaceWithIdentity(reduction.value);
            return true;
        case RangeReduction::Kind::ZeroExtension:
            replaceWithNew<Value>(ZExt32, m_value->origin(), reduction.value);
            return true;
        case RangeReduction::Kind::Comparison:
            replaceWithNew<Value>(reduction.opcode, m_value->origin(), reduction.value, reduction.right);
            return true;
        case RangeReduction::Kind::ComparisonWithConstant:
            replaceWithNew<Value>(reduction.opcode, m_value->origin(), reduction.value, m_insertionSet.insertIntConstant(m_index, m_value->origin(), Int32, reduction.constant));
            return true;
        }
        RELEASE_ASSERT_NOT_REACHED();
    }

    // Turn this: Compare(Select(predicate, a, b), c)
    // Into this: NotEqual(predicate, 0)
    //     where Compare(a, c) holds and Compare(b, c) does not. Equal(predicate, 0) the other way round.
    bool tryCompareSelectOfConstants()
    {
        Opcode opcode = m_value->opcode();
        if (!m_foldsImpliedComparisons || !isIntegerComparison(opcode) || m_value->child(0)->opcode() != Select)
            return false;

        Value* select = m_value->child(0);
        Type type = select->type();
        std::optional<uint64_t> whenTrue = bitsOfConstant(select->child(1));
        std::optional<uint64_t> whenFalse = bitsOfConstant(select->child(2));
        std::optional<uint64_t> constant = bitsOfConstant(m_value->child(1));
        if (!type.isInt() || !whenTrue || !whenFalse || !constant)
            return false;

        std::optional<bool> holdsWhenTrue = evaluateComparisonOfBits(opcode, type, *whenTrue, *constant);
        std::optional<bool> holdsWhenFalse = evaluateComparisonOfBits(opcode, type, *whenFalse, *constant);
        if (!holdsWhenTrue || !holdsWhenFalse)
            return false;
        if (*holdsWhenTrue == *holdsWhenFalse) {
            replaceWithNewValue(m_proc.addBoolConstant(m_value->origin(), triState(*holdsWhenTrue)));
            return true;
        }
        Value* predicate = select->child(0);
        Value* zero = m_insertionSet.insertIntConstant(m_index, m_value->origin(), predicate->type(), 0);
        replaceWithNew<Value>(*holdsWhenTrue ? NotEqual : Equal, m_value->origin(), predicate, zero);
        return true;
    }

    // Turn this: Compare(Select(Equal(x, a), b, x), c)
    // Into this: Compare(x, c)
    //     where Compare(a, c) is Compare(b, c)
    //
    // Turn this: Equal(Select(Equal(x, a), b, x), a)
    // Into this: 0
    //
    // NotEqual has the opposite answer. A BitwiseCast between the Select and the comparison changes no bit.
    bool tryCompareBeforeConstantReplacement()
    {
        Opcode opcode = m_value->opcode();
        if (!m_foldsImpliedComparisons || (!isIntegerComparison(opcode) && opcode != EqualOrUnordered))
            return false;

        Value* compared = m_value->child(0);
        bool isCast = compared->opcode() == BitwiseCast;
        std::optional<uint64_t> constant = bitsOfConstant(m_value->child(1));
        std::optional<ConstantReplacement> select = findConstantReplacement(isCast ? compared->child(0) : compared);
        if (!constant || !select)
            return false;

        Type type = compared->type();
        std::optional<bool> holdsForReplaced = evaluateComparisonOfBits(opcode, type, select->replaced, *constant);
        std::optional<bool> holdsForReplacement = evaluateComparisonOfBits(opcode, type, select->replacement, *constant);
        if (!holdsForReplaced || !holdsForReplacement)
            return false;

        if (*holdsForReplaced == *holdsForReplacement) {
            if (select->original->type() == type)
                m_value->child(0) = select->original;
            else if (select->testedBits->type() == type)
                m_value->child(0) = select->testedBits;
            else
                m_value->child(0) = m_insertionSet.insert<Value>(m_index, BitwiseCast, m_value->origin(), select->original);
            m_changed = true;
            return true;
        }

        bool comparesBits = type.isInt() && (opcode == Equal || opcode == NotEqual);
        if (!comparesBits || *constant != select->replaced)
            return false;
        replaceWithNewValue(m_proc.addBoolConstant(m_value->origin(), triState(*holdsForReplacement)));
        return true;
    }

    // The passes that move a load above a branch all run before the final pass of this phase. A store keeps
    // its address too, so that it still names a location the way the loads from it do.
    bool isKnownDereferenceableOnlyThroughAddress(const MemoryValue* memory, const Value* foldedAddress, Value::OffsetType foldedOffset)
    {
        return m_pass == ReduceStrengthPass::Initial
            && m_proc.isKnownDereferenceable(memory)
            && !m_proc.isKnownDereferenceable(foldedAddress, foldedOffset, memory->accessByteSize());
    }

    // FIXME: This should really be a forward analysis. Instead, we uses a bounded-search backwards
    // analysis.
    IntRange rangeFor(Value* value, unsigned timeToLive = 5)
    {
        if (m_reducesWithRanges)
            return B3::rangeFor(m_proc, value);

        if (!timeToLive)
            DUMP_INT_RANGE_AND_RETURN(IntRange::top(value->type()));
        
        switch (value->opcode()) {
        case Const32:
        case Const64: {
            int64_t intValue = value->asInt();
            DUMP_INT_RANGE_AND_RETURN(IntRange(intValue, intValue));
        }

        case BitAnd:
            if (value->child(1)->hasInt())
                DUMP_INT_RANGE_AND_RETURN(IntRange::rangeForMask(value->child(1)->asInt(), value->type()));
            break;

        case SShr:
            if (value->child(1)->hasInt32()) {
                DUMP_INT_RANGE_AND_RETURN(rangeFor(value->child(0), timeToLive - 1).sShr(
                    value->child(1)->asInt32(), value->type()));
            }
            break;

        case ZShr:
            if (value->child(1)->hasInt32()) {
                DUMP_INT_RANGE_AND_RETURN(rangeFor(value->child(0), timeToLive - 1).zShr(
                    value->child(1)->asInt32(), value->type()));
            }
            break;

        case Shl:
            if (value->child(1)->hasInt32()) {
                DUMP_INT_RANGE_AND_RETURN(rangeFor(value->child(0), timeToLive - 1).shl(
                    value->child(1)->asInt32(), value->type()));
            }
            break;

        case Add:
            DUMP_INT_RANGE_AND_RETURN(rangeFor(value->child(0), timeToLive - 1).add(
                rangeFor(value->child(1), timeToLive - 1), value->type()));

        case Sub:
            DUMP_INT_RANGE_AND_RETURN(rangeFor(value->child(0), timeToLive - 1).sub(
                rangeFor(value->child(1), timeToLive - 1), value->type()));

        case Mul:
            DUMP_INT_RANGE_AND_RETURN(rangeFor(value->child(0), timeToLive - 1).mul(
                rangeFor(value->child(1), timeToLive - 1), value->type()));

        case SExt8:
        case SExt8To64:
            DUMP_INT_RANGE_AND_RETURN(rangeFor(value->child(0), timeToLive - 1).sExt<int8_t>());
        case SExt16:
        case SExt16To64:
            DUMP_INT_RANGE_AND_RETURN(rangeFor(value->child(0), timeToLive - 1).sExt<int16_t>());
        case SExt32:
            DUMP_INT_RANGE_AND_RETURN(rangeFor(value->child(0), timeToLive - 1).sExt<int32_t>());

        case ZExt32:
            DUMP_INT_RANGE_AND_RETURN(rangeFor(value->child(0), timeToLive - 1).zExt32());

        default:
            break;
        }

        DUMP_INT_RANGE_AND_RETURN(IntRange::top(value->type()));
    }

#undef DUMP_INT_RANGE_AND_RETURN

    bool tryReduceSameInputShuffleToDup(uint8_t dupLane)
    {
        SIMDValue* value = m_value->as<SIMDValue>();

        if (value->simdInfo().lane != SIMDLane::i64x2)
            return false;

        if (value->child(0) != value->child(1))
            return false;

        replaceWithNew<SIMDValue>(m_value->origin(), VectorDupElement, B3::V128, SIMDLane::i64x2, SIMDSignMode::None, dupLane, m_value->child(0));
        return true;
    }

    template<typename ValueType, typename... Arguments>
    void replaceWithNew(Arguments... arguments)
    {
        replaceWithNewValue(m_proc.add<ValueType>(arguments...));
    }

    // Returns an upper bound on |value| for a double computed from integers and finite constants with Add, Sub, Mul, Neg and Abs.
    // The bound stays far below the largest double, so no step overflows to infinity and the value cannot be NaN.
    std::optional<double> magnitudeBound(Value* value, unsigned depth = 0)
    {
        constexpr unsigned maxDepth = 6;
        constexpr double maxBound = 0x1p1000;
        if (value->type() != Double || depth > maxDepth)
            return std::nullopt;
        switch (value->opcode()) {
        case ConstDouble:
            return std::abs(value->asDouble()) <= maxBound ? std::optional(std::abs(value->asDouble())) : std::nullopt;
        case IToD:
            return value->child(0)->type() == Int32 ? 0x1p31 : 0x1p63;
        case Neg:
        case Abs:
            return magnitudeBound(value->child(0), depth + 1);
        case Add:
        case Sub:
        case Mul: {
            std::optional<double> left = magnitudeBound(value->child(0), depth + 1);
            std::optional<double> right = left ? magnitudeBound(value->child(1), depth + 1) : std::nullopt;
            if (!right)
                return std::nullopt;
            double bound = value->opcode() == Mul ? *left * *right : *left + *right;
            return bound <= maxBound ? std::optional(bound) : std::nullopt;
        }
        default:
            return std::nullopt;
        }
    }

    bool tryFoldSignComparison()
    {
        if (!m_foldsImpliedComparisons)
            return false;
        auto isSignTest = [](Value* value) {
            return (value->opcode() == LessThan || value->opcode() == GreaterEqual) && value->child(0)->isInteger() && value->child(1)->isInt(0);
        };
        Value* left = m_value->child(0);
        Value* right = m_value->child(1);
        if (!isSignTest(left) || !isSignTest(right) || left->child(0)->type() != right->child(0)->type())
            return false;
        bool isTrueForDifferentSigns = (m_value->opcode() == NotEqual) == (left->opcode() == right->opcode());
        Value* difference = m_insertionSet.insert<Value>(m_index, BitXor, m_value->origin(), left->child(0), right->child(0));
        Value* zero = m_insertionSet.insertIntConstant(m_index, m_value->origin(), difference->type(), 0);
        replaceWithNew<Value>(isTrueForDifferentSigns ? LessThan : GreaterEqual, m_value->origin(), difference, zero);
        return true;
    }

    // Fold an unsigned comparison against a small constant into an (in)equality against zero.
    // Returns true if it replaced m_value.
    bool tryFoldComparisonToEquality(Opcode opcode, Value* left, Value* right)
    {
        switch (opcode) {
        case BelowEqual:
            // Turn this: value <= 0
            // Into this: value == 0
            if (right->isInt(0)) {
                replaceWithNew<Value>(Equal, m_value->origin(), left, right);
                return true;
            }
            break;
        case Below:
            // Turn this: value < 1
            // Into this: value == 0
            if (right->isInt(1)) {
                auto* zero = m_insertionSet.insertValue(m_index, m_proc.addIntConstant(right, 0));
                replaceWithNew<Value>(Equal, m_value->origin(), left, zero);
                return true;
            }
            break;
        case AboveEqual:
            // Turn this: value >= 1
            // Into this: value != 0
            if (right->isInt(1)) {
                auto* zero = m_insertionSet.insertValue(m_index, m_proc.addIntConstant(right, 0));
                replaceWithNew<Value>(NotEqual, m_value->origin(), left, zero);
                return true;
            }
            break;
        case Above:
            // Turn this: value > 0
            // Into this: value != 0
            if (right->isInt(0)) {
                replaceWithNew<Value>(NotEqual, m_value->origin(), left, right);
                return true;
            }
            break;
        default:
            break;
        }
        return false;
    }

    bool replaceWithNewValue(Value* newValue)
    {
        if (!newValue)
            return false;
        m_insertionSet.insertValue(m_index, newValue);
        m_value->replaceWithIdentity(newValue);
        m_changed = true;
        return true;
    }

    void replaceWithIdentity(Value* newValue)
    {
        m_value->replaceWithIdentity(newValue);
        m_changed = true;
    }

    // Shifts and rotates use their amount modulo the operand width. Reducing a constant amount to
    // that range up front lets the shift patterns compare and compute with it directly.
    void maskConstantShiftAmount()
    {
        if (!m_value->child(1)->hasInt32())
            return;
        int32_t amount = m_value->child(1)->asInt32();
        int32_t maskedAmount = amount & static_cast<int32_t>(sizeofType(m_value->type()) * 8 - 1);
        if (amount == maskedAmount)
            return;
        m_value->child(1) = m_insertionSet.insert<Const32Value>(m_index, m_value->origin(), maskedAmount);
        m_changed = true;
    }

    void handleShiftAmount()
    {
        // Shift anything by zero is identity.
        if (m_value->child(1)->isInt32(0)) {
            replaceWithIdentity(m_value->child(0));
            return;
        }

        // The shift already masks its shift amount. If the shift amount is being masked by a
        // redundant amount, then remove the mask. For example,
        // Turn this: Shl(@x, BitAnd(@y, 63))
        // Into this: Shl(@x, @y)
        unsigned mask = sizeofType(m_value->type()) * 8 - 1;
        if (m_value->child(1)->opcode() == BitAnd
            && m_value->child(1)->child(1)->hasInt32()
            && (m_value->child(1)->child(1)->asInt32() & mask) == mask) {
            m_value->child(1) = m_value->child(1)->child(0);
            m_changed = true;
        }
    }

    enum class BlockState : uint8_t { Unvisited, Reachable, Unknown, Unreachable };

    // A block's successors are final once the walk finishes it, so only then are its state and edges
    // recorded. Until then the block is Unvisited, including to its own back edge.
    void finishBlock(BasicBlock* block)
    {
        m_blockStates[block] = m_blockState;
        if (m_blockState == BlockState::Reachable) {
            for (BasicBlock* successor : block->successorBlocks())
                m_enteredFromReachableBlock.quickSet(successor->index());
        }
    }

    bool isFinished(BasicBlock* block) { return m_blockStates[block] != BlockState::Unvisited; }

    bool hasUnfinishedPredecessor()
    {
        for (BasicBlock* predecessor : m_block->predecessors()) {
            if (!isFinished(predecessor))
                return true;
        }
        return false;
    }

    // A block is reachable once a finished reachable block jumps to it. It is unreachable once its
    // immediate dominator is, or once every predecessor is unreachable or dominated by the block,
    // since a path to the latter must pass through the block first. Otherwise its reachability is
    // unknown, as when it is entered over an edge the walk has not seen yet.
    BlockState computeBlockReachability()
    {
        if (m_block == m_root || m_enteredFromReachableBlock.quickGet(m_block->index()))
            return BlockState::Reachable;
        if (m_blockStates[m_dominators->idom(m_block)] == BlockState::Unreachable)
            return BlockState::Unreachable;
        for (BasicBlock* predecessor : m_block->predecessors()) {
            if (m_blockStates[predecessor] != BlockState::Unreachable && !m_dominators->dominates(m_block, predecessor))
                return BlockState::Unknown;
        }
        return BlockState::Unreachable;
    }

    // Predecessor lists may keep stale entries but must never miss a live edge. Dropping the folded
    // edges is what lets a block entered only through them become unreachable.
    void replaceTerminalWithJump(FrequentedBlock target)
    {
        for (BasicBlock* successor : m_block->successorBlocks()) {
            if (successor != target.block())
                successor->removePredecessor(m_block);
        }
        m_value->replaceWithJump(m_block, target);
        m_changedCFG = true;
    }

    // Once the walk has changed the CFG, every analysis of it is dropped behind the walk.
    void swapSuccessorsOfBranch()
    {
        if (!m_changedCFG)
            m_proc.willReorderSuccessors();
        std::swap(m_block->taken(), m_block->notTaken());
        m_proc.didReorderSuccessors();
    }

    void removeUpsilonsFromUnreachableBlock()
    {
        for (Value* value : *m_block) {
            if (value->opcode() == Upsilon) {
                value->replaceWithNop();
                m_changed = true;
                m_mayHaveUnfoldedPhis = true;
            }
        }
    }

    // The walk looks at a value once, so what a rule puts in front of a value is compared with nothing. The turns of a loop that are written out all get base + (index << shift) that way.
    // An x86 address holds all of base + (index << shift) + offset, and each access takes its own copy in. Elsewhere the sum is an instruction.
    Value* insertOrReusePartOfAddress(Opcode opcode, Value* left, Value* right)
    {
        Value* inserted = m_insertionSet.insert<Value>(m_index, opcode, m_value->origin(), left, right);
        if (!m_numbering)
            return inserted;
        if (isX86() && inserted->type() != Int32) {
            m_numbering->numberCopyOfPartOfAddress(inserted);
            return inserted;
        }
        // The walk orders the operands of each sum that it comes to. The same sum further down, as the program's code made it, is found to be this one if this one has that order.
        if (opcode == Add && shouldSwapBinaryOperands(inserted))
            std::swap(inserted->child(0), inserted->child(1));
        Value* representative = inserted;
        // The first turn has the sum as the program's code made it, which may be the other way round. With two sums the shift has two users and is an instruction of its own.
        if (opcode == Add) {
            std::swap(inserted->child(0), inserted->child(1));
            representative = m_numbering->representativeOf(inserted);
            std::swap(inserted->child(0), inserted->child(1));
        }
        if (representative == inserted)
            representative = m_numbering->ensureRepresentative(inserted);
        if (representative != inserted)
            inserted->replaceWithIdentity(representative);
        else
            m_newPartsOfAddresses.append(inserted);
        return representative;
    }

    // The turns of a loop that are written out share base + (index << shift) where one turn stands in front of the next. Where each access stands behind a test of its own, none does,
    // and every turn would make the sum again. It moves up to where all of them come from.
    void shareNewPartsOfAddresses()
    {
        Vector<Value*, 8> newParts = std::exchange(m_newPartsOfAddresses, { });
        if (newParts.size() < 2)
            return;
        m_proc.resetValueOwners();
        Dominators& dominators = m_proc.dominators();
        NaturalLoops& loops = m_proc.naturalLoops();
        // A shift comes before the sums that it is part of.
        for (Opcode opcode : { Shl, Add }) {
            HashMap<ValueKey, Vector<Value*, 8>> valuesByKey;
            for (Value* value : newParts) {
                if (value->opcode() != opcode || !value->owner)
                    continue;
                value->performSubstitution();
                if (opcode == Add && shouldSwapBinaryOperands(value))
                    std::swap(value->child(0), value->child(1));
                valuesByKey.add(value->key(), Vector<Value*, 8>()).iterator->value.append(value);
            }
            for (auto& values : valuesByKey.values()) {
                if (values.size() < 2)
                    continue;
                BasicBlock* common = values[0]->owner;
                double frequency = 0;
                for (Value* value : values) {
                    frequency += value->owner->frequency();
                    while (!dominators.dominates(common, value->owner))
                        common = dominators.idom(common);
                }
                bool canStandThere = frequency >= common->frequency() && loops.innerMostLoopOf(common) == loops.innerMostLoopOf(values[0]->owner);
                for (Value* child : values[0]->children())
                    canStandThere &= child->owner && dominators.dominates(child->owner, common);
                for (Value* value : values)
                    canStandThere &= value->owner != common;
                if (!canStandThere)
                    continue;
                Value* shared = m_proc.add<Value>(opcode, values[0]->origin(), values[0]->child(0), values[0]->child(1));
                common->appendNonTerminal(shared);
                shared->owner = common;
                for (Value* value : values)
                    value->replaceWithIdentity(shared);
                m_changed = true;
            }
        }
    }

    // The blocks that nothing leads to any more leave the procedure with all that stands in them. The walk reduces a block of a cycle with two entries before it has seen all that leads there.
    void forgetNewPartsOfAddressesInBlocksThatLeave()
    {
        if (m_newPartsOfAddresses.isEmpty())
            return;
        m_proc.resetValueOwners();
        BlockWorklist staying;
        staying.push(m_proc.at(0));
        while (BasicBlock* block = staying.pop()) {
            for (BasicBlock* successor : block->successorBlocks())
                staying.push(successor);
        }
        m_newPartsOfAddresses.removeAllMatching([&](Value* value) {
            return !staying.saw(value->owner);
        });
    }

    Value* insertOrReuse(Opcode opcode, Value* child)
    {
        Value* inserted = m_insertionSet.insert<Value>(m_index, opcode, m_value->origin(), child);
        if (!m_numbering)
            return inserted;
        Value* representative = m_numbering->ensureRepresentative(inserted);
        if (representative != inserted)
            inserted->replaceWithIdentity(representative);
        return representative;
    }

    struct ExtendedSum {
        Value* value;
        int64_t constant;
    };

    // Whether the sum goes from where it stands when its extensions do. A constant that is added to it is added to its first operand instead, once the walk gets there,
    // and a user in a block that only unlikely edges lead to takes the sum along when values are sunk.
    bool isOnlyExtendedOrAddedTo(Value* sum)
    {
        if (!m_hasUserThatKeepsSum) {
            m_hasUserThatKeepsSum.emplace();
            m_hasUserThatKeepsSum->ensureSize(m_proc.values().size());
            if (!std::exchange(m_valueOwnersAreCurrent, true))
                m_proc.resetValueOwners();
            BitVector isEnteredOnlyOverUnlikelyEdges(m_proc.size());
            for (BasicBlock* block : m_proc) {
                bool hasOnlyUnlikelyEdges = block->numPredecessors() && m_proc.policy().optimization.sinksValues;
                for (BasicBlock* predecessor : block->predecessors()) {
                    for (FrequentedBlock successor : predecessor->successors())
                        hasOnlyUnlikelyEdges &= successor.block() != block || successor.frequency() != FrequencyClass::Normal;
                }
                if (hasOnlyUnlikelyEdges)
                    isEnteredOnlyOverUnlikelyEdges.quickSet(block->index());
            }
            // A Phi that the walk has not reached yet and that gets one value is that value.
            auto onlyInputOf = [&](Value* phi) -> Value* {
                if (phi->opcode() != Phi || phi->index() >= m_phiChildrenValueCount)
                    return nullptr;
                return uniquePhiInput(phi, upsilonsInSnapshot(phi));
            };
            for (Value* user : m_proc.values()) {
                if (user->opcode() == Identity || user->opcode() == ZExt32 || (user->opcode() == Add && user->child(1)->hasInt()))
                    continue;
                if (user->owner && isEnteredOnlyOverUnlikelyEdges.quickGet(user->owner->index()))
                    continue;
                if (auto* upsilon = user->as<UpsilonValue>(); upsilon && onlyInputOf(upsilon->phi()))
                    continue;
                for (Value* child : user->children()) {
                    child = child->foldIdentity();
                    if (Value* input = onlyInputOf(child))
                        child = input;
                    m_hasUserThatKeepsSum->quickSet(child->index());
                    // An extension goes only into the sums that take its constant out. Whatever else uses it, a comparison with a length for one, keeps it and the sum behind it.
                    if (child->opcode() == ZExt32 && user->opcode() != Add)
                        m_hasUserThatKeepsSum->quickSet(child->child(0)->foldIdentity()->index());
                }
            }
        }
        return sum->index() < m_hasUserThatKeepsSum->size() && !m_hasUserThatKeepsSum->quickGet(sum->index());
    }

    // ZExt32(Add(value, constant)) is Add(ZExt32(value), constant) where the sum of 32 bits does not wrap around. The turns of a loop that are written out read at index + 1, index + 2 and so on:
    // with the constant outside, it becomes the offset of the access, and all turns share one index.
    // An x86 address holds base + (index << shift) + offset. Elsewhere base + index is an instruction, which pays where the sum is one less, and base + (index << shift) is two.
    std::optional<ExtendedSum> sumBehindZeroExtension(Value* extension, bool isShifted)
    {
        if (!m_reducesWithRanges || !m_proc.policy().loops.unrolls || extension->opcode() != ZExt32)
            return std::nullopt;
        Value* sum = extension->child(0);
        if (sum->opcode() != Add || !sum->child(1)->hasInt32())
            return std::nullopt;
        if (!isX86() && (isShifted || !isOnlyExtendedOrAddedTo(sum)))
            return std::nullopt;
        IntRange range = rangeFor(sum->child(0));
        int64_t constant = sum->child(1)->asInt32();
        if (range.min() < 0 || range.min() + constant < 0 || range.max() + constant > std::numeric_limits<uint32_t>::max())
            return std::nullopt;
        return ExtendedSum { sum->child(0), constant };
    }

    bool tryTakeConstantOutOfExtendedSummand()
    {
        if (m_value->type() != Int64)
            return false;
        for (unsigned index = 0; index < 2; ++index) {
            std::optional<ExtendedSum> sum = sumBehindZeroExtension(m_value->child(index), false);
            if (!sum)
                continue;
            Value* otherValue = m_value->child(1 - index);
            m_value->child(0) = insertOrReusePartOfAddress(Add, insertOrReuse(ZExt32, sum->value), otherValue);
            m_value->child(1) = m_insertionSet.insert<Const64Value>(m_index, m_value->origin(), sum->constant);
            m_changed = true;
            return true;
        }
        return false;
    }

    void replaceIfRedundant()
    {
        if (m_value->opcode() == Identity || m_value->isConstant())
            return;

        ValueKey key = m_value->key();
        if (!key)
            return;

        if (std::optional<Value*> match = m_layeredCSE.findOrAdd(key, m_value)) {
            m_value->replaceWithIdentity(*match);
            m_changed = true;
            return;
        }

        if (m_value->opcode() == WasmArrayLength) {
            if (Value* selected = selectAvailableWasmArrayLengths()) {
                m_layeredCSE.overlay(key, selected);
                replaceWithIdentity(selected);
            }
        }
    }

    // The length check of an array access through `(c ? a : b)`; see selectAvailableWasmGCValues.
    // A length that dominates here, trapping or not, means its array is not null, so when both arms
    // have one, this length cannot trap either.
    Value* selectAvailableWasmArrayLengths()
    {
        Value* select = m_value->child(0);
        if (select->opcode() != Select)
            return nullptr;
        auto availableLength = [&](Value* array) -> Value* {
            Kind kind = m_value->kind();
            if (std::optional<Value*> length = m_layeredCSE.find(ValueKey(kind, Int32, array)))
                return *length;
            kind.setTraps(!kind.traps());
            if (std::optional<Value*> length = m_layeredCSE.find(ValueKey(kind, Int32, array)))
                return *length;
            return nullptr;
        };
        Value* thenLength = availableLength(select->child(1));
        if (!thenLength)
            return nullptr;
        Value* elseLength = availableLength(select->child(2));
        if (!elseLength)
            return nullptr;
        return m_insertionSet.insert<Value>(m_index, Select, m_value->origin(), select->child(0), thenLength, elseLength);
    }

    void enterBlockForNumbering(BasicBlock* block)
    {
        m_numbering->enterBlock(block);
        m_conditions.pushLayer();
        if (std::optional<DominatingCondition> condition = conditionAtHead(block))
            m_conditions.add(m_numbering->ensureRepresentative(condition->value), condition->isNonZero);
    }

    void numberValue(Opcode opcodeBeforeReduction, const HeapSet& writesBeforeReduction)
    {
        if (m_value->kind() == Kind(Check)) {
            if (!m_conditions.add(m_numbering->ensureRepresentative(m_value->child(0)), false)) {
                m_value->replaceWithNop();
                m_changed = true;
            }
            return;
        }

        if (m_numbering->numberValue(m_value, opcodeBeforeReduction, writesBeforeReduction) == MemoryNumbering::Result::Replaced)
            m_changed = true;
    }

    // Each slot has an epoch in m_wasmGCEpochs, and a write bumps the epochs of the slots it may touch.
    // Slot 0 is the struct catch-all, 1..8 one per array element type, 9 the array catch-all, and
    // the rest one per mutable struct field some WasmStructSet writes. A key carries the epochs of
    // its own slot and its kind's catch-all, so bumping a catch-all retires everything of that kind.
    static constexpr unsigned numberOfWasmGCArrayElementTypes = 8;
    static constexpr unsigned numberOfWasmGCSharedSlots = numberOfWasmGCArrayElementTypes + /* WasmGCStructAll + WasmGCArrayAll */ 2;
    static constexpr unsigned wasmGCStructAllSlot() { return 0; }
    static constexpr unsigned wasmGCArraySlot(unsigned elementType) { return 1 + elementType; }
    static constexpr unsigned wasmGCArrayAllSlot() { return 1 + numberOfWasmGCArrayElementTypes; }
    unsigned wasmGCSlotCount() const { return numberOfWasmGCSharedSlots + m_wasmGCStructWidth; }

#if ENABLE(WEBASSEMBLY)
    unsigned wasmGCStructFieldIndex(HeapRange range) const
    {
        // An undecorated access carries HeapRange::top(), which would index anywhere at all.
        RELEASE_ASSERT(range.distance() == 1);
        RELEASE_ASSERT(m_wasmGCStructSpan.contains(range.begin()));
        return range.begin() - m_wasmGCStructSpan.begin();
    }

    unsigned wasmGCStructSlot(HeapRange range) const
    {
        return m_wasmGCStructFieldSlots[wasmGCStructFieldIndex(range)];
    }

    // Mirrors the heap that WasmOMGIRGenerator's arrayElementHeap() picks for this element type.
    static unsigned wasmGCArrayTypeIndex(Wasm::StorageType type)
    {
        if (type.is<Wasm::PackedType>()) {
            switch (type.as<Wasm::PackedType>()) {
            case Wasm::PackedType::I8:
                return 0;
            case Wasm::PackedType::I16:
                return 1;
            }
            RELEASE_ASSERT_NOT_REACHED();
        }
        switch (type.unpacked().kind()) {
        case Wasm::TypeKind::I32:
            return 2;
        case Wasm::TypeKind::I64:
            return 3;
        case Wasm::TypeKind::F32:
            return 4;
        case Wasm::TypeKind::F64:
            return 5;
        case Wasm::TypeKind::V128:
            return 6;
        default:
            return 7;
        }
    }

    // Where one access reads or writes. `heap` names the location exactly and is what the
    // availability key is built from. `slot` is the epoch that retires it, which distinct
    // locations share once the epochs are coarsened, and `allSlot` is the catch-all epoch for
    // its kind, bumped by writes this phase cannot attribute to a single slot.
    struct WasmGCLocation {
        Value* base { nullptr };
        Value* index { nullptr };
        uint64_t heap { 0 };
        unsigned slot { 0 };
        unsigned allSlot { 0 };
        Mutability mutability { Mutability::Mutable };
    };

    WasmGCLocation wasmGCStructLocation(WasmStructFieldValue* value) const
    {
        HeapRange range = value->range();
        return { value->child(0), nullptr, range.begin(), wasmGCStructSlot(range), wasmGCStructAllSlot(), value->mutability() };
    }

    WasmGCLocation wasmGCArrayLocation(WasmArrayElementValue* value) const
    {
        unsigned elementType = wasmGCArrayTypeIndex(value->rtt()->elementType().type);
        HeapRange elementHeap = m_wasmGCArrayHeaps[elementType];
        HeapRange range = value->range();
        RELEASE_ASSERT(range.begin() >= elementHeap.begin() && range.end() <= elementHeap.end());
        return { value->child(0), value->child(1), elementHeap.begin(), wasmGCArraySlot(elementType), wasmGCArrayAllSlot(), value->mutability() };
    }

    WasmGCAccessKey wasmGCKeyFor(const WasmGCLocation& location) const
    {
        // An immutable field is written only when its object is initialized, so its key carries no
        // epochs and stays available across anything.
        if (location.mutability == Mutability::Immutable)
            return { location.base, location.index, location.heap, 0, 0 };
        return { location.base, location.index, location.heap, m_wasmGCEpochs[location.slot], m_wasmGCEpochs[location.allSlot] };
    }

    void forwardWasmGCLoad(const WasmGCLocation& location)
    {
        WasmGCAccessKey key = wasmGCKeyFor(location);
        if (std::optional<WasmGCAvailableValue> available = m_wasmGCMap.findOrAdd(key, WasmGCAvailableValue { m_value, 0 })) {
            replaceWithIdentity(materializeWasmGCAvailableValue(*available));
            return;
        }
        if (Value* selected = selectAvailableWasmGCValues(location)) {
            m_wasmGCMap.overlay(key, WasmGCAvailableValue { selected, 0 });
            replaceWithIdentity(selected);
        }
    }

    Value* materializeWasmGCAvailableValue(const WasmGCAvailableValue& available)
    {
        if (!available.packedMask)
            return available.value;
        // A value forwarded out of a store into a packed (i8/i16) field still needs the narrowing the
        // load would have done; signed reads apply their own sign extension outside the load, so
        // masking is always the right fixup.
        Value* mask = m_insertionSet.insert<Const32Value>(m_index, m_value->origin(), available.packedMask);
        return m_insertionSet.insert<Value>(m_index, BitAnd, m_value->origin(), available.value, mask);
    }

    // Binaryen turns `c ? a.f : b.f` into `(c ? a : b).f`, and likewise for array elements. When
    // both arms' values are already available, selecting them avoids a load that depends on the
    // select. An available value means a dominating access already went through that arm at this
    // location, so neither arm can trap.
    Value* selectAvailableWasmGCValues(const WasmGCLocation& location)
    {
        Value* select = location.base;
        if (select->opcode() != Select)
            return nullptr;
        // A vector Select, and on x86_64 a floating-point one, lowers to a branch, which costs more
        // than the load it would replace.
        if (m_value->type().isVector() || (isX86() && m_value->type().isFloat()))
            return nullptr;
        auto availableFor = [&](Value* base) {
            WasmGCLocation armLocation = location;
            armLocation.base = base;
            return m_wasmGCMap.find(wasmGCKeyFor(armLocation));
        };
        std::optional<WasmGCAvailableValue> thenAvailable = availableFor(select->child(1));
        if (!thenAvailable)
            return nullptr;
        std::optional<WasmGCAvailableValue> elseAvailable = availableFor(select->child(2));
        if (!elseAvailable)
            return nullptr;
        Value* thenValue = materializeWasmGCAvailableValue(*thenAvailable);
        Value* elseValue = materializeWasmGCAvailableValue(*elseAvailable);
        return m_insertionSet.insert<Value>(m_index, Select, m_value->origin(), select->child(0), thenValue, elseValue);
    }

    void recordWasmGCStore(const WasmGCLocation& location, Value* stored, uint32_t packedMask)
    {
        WasmGCAccessKey key = wasmGCKeyFor(location);

        std::optional<WasmGCAvailableValue> available = m_wasmGCMap.find(key);

        if (location.mutability == Mutability::Immutable) {
            // Wasm validation only permits a store to an immutable field while a fresh object is being
            // initialized, so each location is written exactly once. Immutable keys carry no epochs, so
            // a second store would leave the old value findable.
            RELEASE_ASSERT(!available);
        } else {
            if (available && available->value == stored) {
                m_value->replaceWithNop();
                m_changed = true;
                return;
            }

            // The bumped epoch gives this store a key that's not present, so the add below inserts.
            ++m_wasmGCEpochs[location.slot];
            key = wasmGCKeyFor(location);
        }

        bool added = m_wasmGCMap.add(key, WasmGCAvailableValue { stored, packedMask });
        ASSERT_UNUSED(added, added);
    }

    void processWasmGCAccess(HeapRange writesBeforeReduction, bool reduced)
    {
        auto packedMaskFor = [](Wasm::StorageType type) -> uint32_t {
            if (!type.is<Wasm::PackedType>())
                return 0;
            switch (type.as<Wasm::PackedType>()) {
            case Wasm::PackedType::I8:
                return 0xff;
            case Wasm::PackedType::I16:
                return 0xffff;
            }
            return 0;
        };

        switch (m_value->opcode()) {
        case WasmStructGet: {
            forwardWasmGCLoad(wasmGCStructLocation(m_value->as<WasmStructFieldValue>()));
            return;
        }

        case WasmStructSet: {
            auto* set = m_value->as<WasmStructSetValue>();
            ASSERT(!m_wasmGCStructWidth || set->mutability() == Mutability::Immutable || wasmGCStructSlot(set->range()) != wasmGCStructAllSlot());
            auto field = set->rtt()->field(set->fieldIndex());
            recordWasmGCStore(wasmGCStructLocation(set), set->child(1), packedMaskFor(field.type));
            return;
        }

        case WasmArrayGet: {
            forwardWasmGCLoad(wasmGCArrayLocation(m_value->as<WasmArrayElementValue>()));
            return;
        }

        case WasmArraySet: {
            auto* set = m_value->as<WasmArraySetValue>();
            recordWasmGCStore(wasmGCArrayLocation(set), set->child(2), packedMaskFor(set->rtt()->elementType().type));
            return;
        }

        default: {
            // A write this phase cannot pin to one slot retires everything of that kind. Testing the two
            // spans is the whole cost, so a write that misses wasm-GC memory entirely, which is nearly all
            // of them, is rejected in two comparisons.
            auto bumpWasmGCEpochs = [&](HeapRange writes) {
                if (!writes)
                    return;
                if (writes.overlaps(m_wasmGCStructSpan))
                    ++m_wasmGCEpochs[wasmGCStructAllSlot()];
                if (writes.overlaps(m_wasmGCArraySpan))
                    ++m_wasmGCEpochs[wasmGCArrayAllSlot()];
            };

            // A rule that rewrites this value may insert values ahead of it that carry the original's
            // writes, and the walk never visits those, so charge both the original and the rewrite.
            bumpWasmGCEpochs(writesBeforeReduction);
            if (!reduced)
                return;
            HeapRange writesAfterReduction = m_value->effects().writes;
            if (writesBeforeReduction != writesAfterReduction)
                bumpWasmGCEpochs(writesAfterReduction);
            return;
        }
        }
    }

    void bumpAllWasmGCEpochs()
    {
        ++m_wasmGCEpochs[wasmGCStructAllSlot()];
        ++m_wasmGCEpochs[wasmGCArrayAllSlot()];
    }

    void beginWasmGCBlock(BasicBlock* block)
    {
        // An unreachable block is not reduced, and only the blocks it dominates, which are
        // unreachable too, seed from its tail.
        if (m_blockState == BlockState::Unreachable)
            return;

        unsigned slotCount = wasmGCSlotCount();

        // Seed from the immediate dominator, which the walk has already finished. Entries recorded
        // in a dominating block stay in the map for the whole of its subtree, so an epoch that
        // started below one of them would make a stale entry findable again; every path reaching
        // here runs the dominator first, so its tail is a floor on what has been written.
        BasicBlock* idom = m_dominators->idom(block);
        ASSERT(idom != block);
        if (idom) {
            ASSERT(isFinished(idom));
            auto tailSpan = m_wasmGCEpochsAtTail.span().subspan(idom->index() * slotCount, slotCount);
            memcpySpan(m_wasmGCEpochs.mutableSpan(), tailSpan);
        } else
            m_wasmGCEpochs.fill(0);

        // An unvisited predecessor that the block's own natural loop contains is an ordinary back
        // edge, whose body can be summarized. Anything else is an irreducible retreating edge,
        // reaching this block over a path the walk has not accounted for.
        const NaturalLoop* loop = m_naturalLoops->headerOf(block);
        bool hasBackEdgeIntoLoop = false;
        bool hasUnaccountedPredecessor = false;
        for (BasicBlock* predecessor : block->predecessors()) {
            // Nothing written in a block that never runs reaches this one.
            if (m_blockStates[predecessor] == BlockState::Unreachable)
                continue;
            if (!isFinished(predecessor)) {
                if (loop && m_naturalLoops->belongsTo(predecessor, *loop))
                    hasBackEdgeIntoLoop = true;
                else
                    hasUnaccountedPredecessor = true;
                continue;
            }
            auto tailSpan = m_wasmGCEpochsAtTail.span().subspan(predecessor->index() * slotCount, slotCount);
            RELEASE_ASSERT(tailSpan.size() == m_wasmGCEpochs.size());
            for (unsigned i = 0; i < tailSpan.size(); ++i)
                m_wasmGCEpochs[i] = std::max(m_wasmGCEpochs[i], tailSpan[i]);
        }

        if (hasUnaccountedPredecessor) {
            bumpAllWasmGCEpochs();
            return;
        }

        if (!hasBackEdgeIntoLoop)
            return;

        // The walk has not seen the loop body yet. A value computed before the loop cannot be
        // reused inside it once the body stores to the same slot, so invalidate exactly the slots
        // the body writes. Bumping everything instead is sound but throws away every
        // loop-invariant field read, which is most of them in code like this.
        for (unsigned slot : writesInLoop(*loop))
            ++m_wasmGCEpochs[slot];
    }

    // Give a slot to each mutable struct field the procedure stores to. And summarize what each block inside a loop writes, so
    // that Value::effects() runs over a block once rather than once per loop enclosing it. Stores that initialize an
    // immutable field or element are left out: immutable keys carry no epochs, so there is nothing for them to bump.
    void scanWasmGCAccesses()
    {
        constexpr uint32_t unwritten = UINT32_MAX;
        m_wasmGCStructFieldSlots.shrink(0);
        m_wasmGCStructFieldSlots.grow(m_wasmGCStructSpan.distance());
        m_wasmGCStructFieldSlots.fill(unwritten);

        m_wasmGCBlockWrites.shrink(0);
        if (m_naturalLoops->numLoops())
            m_wasmGCBlockWrites.grow(m_proc.size());

        unsigned width = 0;
        for (unsigned index = 0; index < m_proc.size(); ++index) {
            BasicBlock* block = m_proc.at(index);
            if (!block)
                continue;
            BitVector* writes = m_naturalLoops->innerMostLoopOf(block) ? &m_wasmGCBlockWrites[index] : nullptr;

            for (Value* value : *block) {
                switch (value->opcode()) {
                case WasmStructSet: {
                    auto* set = value->as<WasmStructFieldValue>();
                    if (set->mutability() == Mutability::Immutable)
                        break;
                    uint32_t& slot = m_wasmGCStructFieldSlots[wasmGCStructFieldIndex(set->range())];
                    if (slot == unwritten)
                        slot = numberOfWasmGCSharedSlots + width++;
                    if (writes)
                        writes->set(slot);
                    break;
                }

                case WasmArraySet: {
                    auto* set = value->as<WasmArrayElementValue>();
                    if (writes && set->mutability() == Mutability::Mutable)
                        writes->set(wasmGCArrayLocation(set).slot);
                    break;
                }

                default: {
                    if (!writes)
                        break;
                    HeapRange written = value->effects().writes;
                    if (!written)
                        break;
                    if (written.overlaps(m_wasmGCStructSpan))
                        writes->set(wasmGCStructAllSlot());
                    if (written.overlaps(m_wasmGCArraySpan))
                        writes->set(wasmGCArrayAllSlot());
                    break;
                }
                }
            }
        }

        // Thousands of written fields across thousands of blocks would make the per-block epoch
        // snapshots the largest thing in the compile. Past that every field uses the struct catch-all
        // slot, so a store to any field bumps the one epoch every struct key carries.
        if (static_cast<uint64_t>(m_proc.size()) * (numberOfWasmGCSharedSlots + width) > m_proc.policy().upstream.maxWasmGCEpochSnapshotEntries) {
            width = 0;

            auto collapseWasmGCFieldWrites = [](BitVector& writes) {
                BitVector shared;
                bool wroteField = false;
                for (unsigned slot : writes) {
                    if (slot < numberOfWasmGCSharedSlots)
                        shared.set(slot);
                    else
                        wroteField = true;
                }
                if (!wroteField)
                    return;
                shared.set(wasmGCStructAllSlot());
                writes = WTF::move(shared);
            };

            for (BitVector& writes : m_wasmGCBlockWrites)
                collapseWasmGCFieldWrites(writes);
        }

        m_wasmGCStructWidth = width;
        for (uint32_t& slot : m_wasmGCStructFieldSlots) {
            if (!width || slot == unwritten)
                slot = wasmGCStructAllSlot();
        }
    }

    BitVector writesInLoop(const NaturalLoop& loop)
    {
        BitVector writes;
        for (unsigned i = 0; i < loop.size(); ++i) {
            // scanWasmGCAccesses() summarizes exactly the blocks that report an innermost loop. A
            // body block that reported none would contribute nothing here, quietly understating
            // what the loop writes.
            ASSERT(m_naturalLoops->innerMostLoopOf(loop.at(i)));
            writes.merge(m_wasmGCBlockWrites[loop.at(i)->index()]);
        }
        return writes;
    }

    void endWasmGCBlock(BasicBlock* block)
    {
        unsigned slotCount = wasmGCSlotCount();
        auto tailSpan = m_wasmGCEpochsAtTail.mutableSpan().subspan(block->index() * slotCount, slotCount);
        memcpySpan(tailSpan, m_wasmGCEpochs.span());
    }

    void computeWasmGCSpans()
    {
        AbstractHeapRepository& heaps = m_proc.heaps();

        m_wasmGCStructSpan = heaps.JSWebAssemblyStruct_fields.atAnyNumber().range();

        std::array<NumberedAbstractHeap*, numberOfWasmGCArrayElementTypes> arrayHeaps { {
            &heaps.JSWebAssemblyArray_i8, &heaps.JSWebAssemblyArray_i16,
            &heaps.JSWebAssemblyArray_i32, &heaps.JSWebAssemblyArray_i64,
            &heaps.JSWebAssemblyArray_f32, &heaps.JSWebAssemblyArray_f64,
            &heaps.JSWebAssemblyArray_v128, &heaps.JSWebAssemblyArray_ref,
        } };
        uint64_t begin = UINT64_MAX;
        uint64_t end = 0;
        for (unsigned elementType = 0; elementType < arrayHeaps.size(); ++elementType) {
            HeapRange range = arrayHeaps[elementType]->atAnyNumber().range();
            m_wasmGCArrayHeaps[elementType] = range;
            begin = std::min(begin, range.begin());
            end = std::max(end, range.end());
        }
        m_wasmGCArraySpan = HeapRange(begin, end);
    }
#else
    void computeWasmGCSpans() { }
    void scanWasmGCAccesses() { }
    void beginWasmGCBlock(BasicBlock*) { }
    void endWasmGCBlock(BasicBlock*) { }
    void processWasmGCAccess(HeapRange, bool) { }
#endif // ENABLE(WEBASSEMBLY)

    bool canSimplifyCFG()
    {
        for (BasicBlock* block : m_proc) {
            unsigned numSuccessors = block->numSuccessors();
            if (!numSuccessors)
                continue;
            BasicBlock* firstSuccessor = block->successorBlock(0);
            bool allSame = true;
            for (BasicBlock* successor : block->successorBlocks()) {
                if (successor != block && successor->size() == 1 && successor->last()->opcode() == Jump && successor->successorBlock(0) != successor)
                    return true;
                allSame &= successor == firstSuccessor;
            }
            if (numSuccessors > 1) {
                if (allSame)
                    return true;
            } else if (block->last()->opcode() != Patchpoint && firstSuccessor != block && firstSuccessor->numPredecessors() == 1)
                return true;
        }
        return false;
    }

    void simplifyCFG()
    {
        if (B3ReduceStrengthInternal::verbose) {
            dataLog("Before simplifyCFG:\n");
            dataLog(m_proc);
        }

        // We have three easy simplification rules:
        //
        // 1) If a successor is a block that just jumps to another block, then jump directly to
        //    that block.
        //
        // 2) If all successors are the same and the operation has no effects, then use a jump
        //    instead.
        //
        // 3) If you jump to a block that is not you and has one predecessor, then merge.
        //
        // Note that because of the first rule, this phase may introduce critical edges. That's fine.
        // If you need broken critical edges, then you have to break them yourself.

        // Note that this relies on predecessors being at least conservatively correct. It's fine for
        // predecessors to mention a block that isn't actually a predecessor. It's *not* fine for a
        // predecessor to be omitted. We assert as much in the loop. In practice, we precisely preserve
        // predecessors during strength reduction since that minimizes the total number of fixpoint
        // iterations needed to kill a lot of code.

        if (!canSimplifyCFG())
            return;
        LargePredecessorLists<BasicBlock> lists;

        auto canMergeWithSuccessor = [&](BasicBlock* block) {
            if (block->numSuccessors() != 1 || block->last()->opcode() == Patchpoint)
                return false;
            BasicBlock* successor = block->successorBlock(0);
            return successor != block && successor->numPredecessors() == 1;
        };

        auto mergeWithSuccessor = [&](BasicBlock* block) {
            BasicBlock* successor = block->successorBlock(0);
            RELEASE_ASSERT(successor->predecessor(0) == block);

            // We can merge the two blocks, because the predecessor only jumps to the successor
            // and the successor is only reachable from the predecessor.

            // Remove the terminal.
            Value* value = block->values().takeLast();
            Origin jumpOrigin = value->origin();
            RELEASE_ASSERT(value->effects().terminal);
            m_proc.deleteValue(value);

            // Append the full contents of the successor to the predecessor.
            m_proc.movedLoadLog().willAppendValuesOf(successor, block);
            block->values().appendVector(successor->values());
            block->successors() = successor->successors();

            // Make sure that the successor has nothing left in it. Make sure that the block
            // has a terminal so that nobody chokes when they look at it.
            successor->values().clear();
            successor->appendNew<Value>(m_proc, Oops, jumpOrigin);
            successor->clearSuccessors();

            // Ensure that predecessors of block's new successors know what's up.
            for (BasicBlock* newSuccessor : block->successorBlocks())
                lists.replace(newSuccessor, successor, block);

            dataLogLnIf(B3ReduceStrengthInternal::verbose, "Merged ", pointerDump(block), "->", pointerDump(successor));
            m_changedCFG = true;
        };

        checkPredecessorValidity();
        for (BasicBlock* block : m_proc.cachedBlocksInPostOrder()) {
            if (B3ReduceStrengthInternal::verbose)
                dataLog("Considering block ", *block, ":\n");

            checkPredecessorValidity(block);

            // We don't care about blocks that don't have successors.
            if (!block->numSuccessors())
                continue;

            // First check if any of the successors of this block can be forwarded over.
            for (BasicBlock*& successor : block->successorBlocks()) {
                auto isForwardable = [&](BasicBlock* candidate) {
                    return candidate != block
                        && candidate->size() == 1
                        && candidate->last()->opcode() == Jump
                        && candidate->successorBlock(0) != candidate
                        && !m_proc.movedLoadLog().holdsDecidedComparisonAtHeadOf(candidate);
                };

                // Trace the chain of jump-only blocks with a Floyd tortoise/hare walk. The hare
                // (fast) moves two hops at a time, so it reaches the end of the chain first. When it
                // lands on a non-forwardable block, that block is the chain end and there is no cycle.
                // Orphan basic blocks can instead form a cycle with no end, in which case the hare
                // laps the tortoise (slow) and we bail. Cycles are extremely rare.
                bool sawCycle = false;
                BasicBlock* slow = successor;
                BasicBlock* fast = successor;
                while (true) {
                    if (!isForwardable(fast))
                        break;
                    fast = fast->successorBlock(0);
                    if (!isForwardable(fast))
                        break;
                    fast = fast->successorBlock(0);

                    slow = slow->successorBlock(0);
                    if (slow == fast) {
                        sawCycle = true;
                        break;
                    }
                }

                // When there is no cycle, fast is the end of the chain.
                if (!sawCycle && fast != successor) {
                    BasicBlock* newSuccessor = fast;
                    dataLogLnIf(B3ReduceStrengthInternal::verbose, "Replacing ", pointerDump(block), "->", pointerDump(successor), " with ", pointerDump(block), "->", pointerDump(newSuccessor));
                    for (BasicBlock* current = successor; current != newSuccessor;) {
                        BasicBlock* next = current->successorBlock(0);
                        current->successorBlock(0) = newSuccessor;
                        lists.add(newSuccessor, current);
                        current = next;
                    }
                    lists.add(newSuccessor, block);
                    successor = newSuccessor;
                    m_changedCFG = true;
                }
            }

            // Now check if the block's terminal can be replaced with a jump.
            if (block->numSuccessors() > 1) {
                // The terminal must not have weird effects.
                Effects effects = block->last()->effects();
                effects.terminal = false;
                if (!effects.mustExecute()) {
                    // All of the successors must be the same.
                    bool allSame = true;
                    BasicBlock* firstSuccessor = block->successorBlock(0);
                    for (unsigned i = 1; i < block->numSuccessors(); ++i) {
                        if (block->successorBlock(i) != firstSuccessor) {
                            allSame = false;
                            break;
                        }
                    }
                    if (allSame) {
                        dataLogLnIf(B3ReduceStrengthInternal::verbose, "Changing ", pointerDump(block), "'s terminal to a Jump.");
                        block->last()->replaceWithJump(block, FrequentedBlock(firstSuccessor));
                        m_changedCFG = true;
                    }
                }
            }

            // Finally handle jumps to a block with one predecessor.
            if (!m_mergesBlocksAfterForwardingJumps && canMergeWithSuccessor(block))
                mergeWithSuccessor(block);
        }

        if (m_mergesBlocksAfterForwardingJumps) {
            for (BasicBlock* block : m_proc.blocksInPreOrder()) {
                while (canMergeWithSuccessor(block))
                    mergeWithSuccessor(block);
            }
        }
        checkPredecessorValidity();

        if (m_changedCFG && B3ReduceStrengthInternal::verbose) {
            dataLog("B3 after simplifyCFG:\n");
            dataLog(m_proc);
        }
    }

    void handleChangedCFGIfNecessary()
    {
        if (m_changedCFG) {
            m_changedCFG = false;
            forgetNewPartsOfAddressesInBlocksThatLeave();
            m_proc.resetReachability();
            m_proc.invalidateCFG();
            // Dominators and natural loops are not valid anymore, and we don't need them yet.
            m_dominators = nullptr;
            m_naturalLoops = nullptr;
            m_changed = true;
        }
    }

    void checkPredecessorValidity()
    {
        if (!m_validatesIRAtEachPhase) [[likely]]
            return;

        for (BasicBlock* block : m_proc)
            checkPredecessorValidity(block);
    }

    void checkPredecessorValidity(BasicBlock* block)
    {
        if (!m_validatesIRAtEachPhase) [[likely]]
            return;

        for (BasicBlock* successor : block->successorBlocks())
            RELEASE_ASSERT(successor->containsPredecessor(block));
    }

    void simplifySSA()
    {
        // This runs Aycock and Horspool's algorithm on our Phi functions [1]. For most CFG patterns,
        // this can take a suboptimal arrangement of Phi functions and make it optimal, as if you had
        // run Cytron, Ferrante, Rosen, Wegman, and Zadeck. It's only suboptimal for irreducible
        // CFGs. In practice, that doesn't matter, since we expect clients of B3 to run their own SSA
        // conversion before lowering to B3, and in the case of the DFG, that conversion uses Cytron
        // et al. In that context, this algorithm is intended to simplify Phi functions that were
        // made redundant by prior CFG simplification. But according to Aycock and Horspool's paper,
        // this algorithm is good enough that a B3 client could just give us maximal Phi's (i.e. Phi
        // for each variable at each basic block) and we will make them optimal.
        // [1] http://pages.cpsc.ucalgary.ca/~aycock/papers/ssa.ps

        // Aycock and Horspool prescribe two rules that are to be run to fixpoint:
        //
        // 1) If all of the Phi's children are the same (i.e. it's one child referenced from one or
        //    more Upsilons), then replace all uses of the Phi with the one child.
        //
        // 2) If all of the Phi's children are either the Phi itself or exactly one other child, then
        //    replace all uses of the Phi with the one other child.
        //
        // Rule (2) subsumes rule (1), so we can just run (2). Most Phis already fold during the value
        // walk. One round here catches the rest: Phis the walk skipped, and those whose inputs only
        // became equal after the walk visited them.

        IndexMap<Value*, Value*> onlyChild(m_proc.values().size(), nullptr);
        Vector<Value*, 32> phis;
        for (Value* value : m_proc.values()) {
            UpsilonValue* upsilon = value->as<UpsilonValue>();
            if (!upsilon)
                continue;
            Value* phi = upsilon->phi();
            Value* child = upsilon->child(0)->foldIdentity();
            Value*& only = onlyChild[phi];
            if (child == phi || child == only || only == phi)
                continue;
            if (only) {
                only = phi;
                continue;
            }
            only = child;
            phis.append(phi);
        }
        bool found = false;
        for (Value* phi : phis)
            found |= onlyChild[phi] != phi;
        if (!found)
            return;

        PhiChildren phiChildren(m_proc);
        for (Value* phi : phiChildren.phis())
            simplifyPhi(phi, phiChildren[phi]);
    }

    void simplifyPhi(Value* phi, PhiChildren::UpsilonCollection upsilons)
    {
        if (Value* input = uniquePhiInput(phi, upsilons))
            replacePhi(phi, input, upsilons);
    }

    PhiChildren::UpsilonCollection upsilonsInSnapshot(Value* phi)
    {
        RELEASE_ASSERT(m_phiChildren && phi->index() < m_phiChildrenValueCount);
        return (*m_phiChildren)[phi];
    }

    // Aycock and Horspool's rule (2), see simplifySSA(): the one input other than the Phi itself, or
    // null if there is none or more than one. An Upsilon already turned into a Nop no longer feeds
    // the Phi.
    Value* uniquePhiInput(Value* phi, PhiChildren::UpsilonCollection upsilons)
    {
        Value* otherChild = nullptr;
        for (Value* upsilon : upsilons) {
            if (upsilon->opcode() != Upsilon) {
                ASSERT(upsilon->opcode() == Nop);
                continue;
            }
            ASSERT(upsilon->as<UpsilonValue>()->phi() == phi);
            Value* child = upsilon->child(0)->foldIdentity();
            // A constant the walk has not reached yet still has its own copy, distinct from the one
            // in root that it will become.
            if (child->isConstant()) {
                if (Value* constInRoot = m_valueForConstant.get(child->key()))
                    child = constInRoot;
            }
            if (child == phi || child == otherChild)
                continue;
            if (otherChild)
                return nullptr;
            otherChild = child;
        }
        return otherChild;
    }

    // Two Phis of one block that get the same value wherever either gets one are one value. Each may get at most one value a block, so that which Upsilon ran last is the same question for both.
    Value* earlierPhiWithSameInputs(Value* phi, PhiChildren::UpsilonCollection upsilons)
    {
        if (!m_numbering)
            return nullptr;
        if (m_blockOfPhisByInputs != m_block) {
            m_blockOfPhisByInputs = m_block;
            m_phisByInputs.clear();
        }
        if (!std::exchange(m_valueOwnersAreCurrent, true))
            m_proc.resetValueOwners();

        auto inputOf = [&](Value* upsilon) {
            Value* child = upsilon->child(0)->foldIdentity();
            if (child->isConstant()) {
                if (Value* constInRoot = m_valueForConstant.get(child->key()))
                    child = constInRoot;
            }
            return child;
        };
        // A sum, for the Upsilons of two Phis come in any order.
        unsigned hash = phi->type().hash();
        for (Value* upsilon : upsilons) {
            if (upsilon->opcode() == Upsilon)
                hash += pairIntHash(upsilon->owner->index(), inputOf(upsilon)->index());
        }
        auto result = m_phisByInputs.add(hash, phi);
        if (result.isNewEntry)
            return nullptr;
        Value* earlier = result.iterator->value;
        if (earlier->opcode() != Phi || earlier->type() != phi->type())
            return nullptr;

        if (m_inputInBlock.size() < m_proc.size())
            m_inputInBlock.fill(nullptr, m_proc.size());
        bool isSame = true;
        unsigned numberOfInputs = 0;
        auto earlierUpsilons = upsilonsInSnapshot(earlier);
        for (Value* upsilon : earlierUpsilons) {
            if (upsilon->opcode() != Upsilon)
                continue;
            isSame &= !std::exchange(m_inputInBlock[upsilon->owner->index()], inputOf(upsilon));
            ++numberOfInputs;
        }
        for (Value* upsilon : upsilons) {
            if (upsilon->opcode() != Upsilon)
                continue;
            isSame &= std::exchange(m_inputInBlock[upsilon->owner->index()], nullptr) == inputOf(upsilon);
            --numberOfInputs;
        }
        for (Value* upsilon : earlierUpsilons) {
            if (upsilon->opcode() == Upsilon)
                m_inputInBlock[upsilon->owner->index()] = nullptr;
        }
        return isSame && !numberOfInputs ? earlier : nullptr;
    }

    // The edge of a Branch that is taken where an integer lies under or over a constant.
    struct TestOfBound {
        Value* tested { nullptr };
        // The nearest value with which the edge is not taken.
        int64_t bound { 0 };
        bool isLowerBound { false };
        bool isUnsigned { false };
    };

    static std::optional<TestOfBound> testOfBoundOn(BasicBlock* block, unsigned successorIndex)
    {
        DominatingCondition condition = stripNegations(block->last()->child(0));
        Value* comparison = condition.value;
        std::optional<Opcode> inverted = invertedRelation(comparison->opcode());
        if (!inverted || !comparison->child(0)->type().isInt() || !comparison->child(1)->hasInt())
            return std::nullopt;
        Opcode relation = !successorIndex == condition.isNonZero ? comparison->opcode() : *inverted;
        TestOfBound test { comparison->child(0), comparison->child(1)->asInt(), isLessRelation(relation), isUnsignedRelation(relation) };
        if (relation != LessEqual && relation != BelowEqual && relation != GreaterEqual && relation != AboveEqual)
            return test;
        // With the last value of the type on that side the edge is always taken.
        IntegerInterval full = fullInterval(test.tested->type(), test.isUnsigned ? Signedness::Unsigned : Signedness::Signed);
        Int128 constant = test.isUnsigned ? Int128 { static_cast<uint64_t>(test.bound) & static_cast<uint64_t>(full.max) } : Int128 { test.bound };
        if (constant == (test.isLowerBound ? full.max : full.min))
            return std::nullopt;
        test.bound += test.isLowerBound ? 1 : -1;
        return test;
    }

    static bool doTheSame(BasicBlock* first, BasicBlock* second)
    {
        if (first == second)
            return true;
        if (first->size() != second->size() || first->numPredecessors() != 1 || second->numPredecessors() != 1)
            return false;
        if (first->last()->opcode() != Jump || second->last()->opcode() != Jump || first->successorBlock(0) != second->successorBlock(0))
            return false;
        for (unsigned index = 0; index + 1 < first->size(); ++index) {
            if (first->at(index)->opcode() == Nop && second->at(index)->opcode() == Nop)
                continue;
            auto* upsilon = first->at(index)->as<UpsilonValue>();
            auto* otherUpsilon = second->at(index)->as<UpsilonValue>();
            if (!upsilon || !otherUpsilon || upsilon->phi() != otherUpsilon->phi() || upsilon->child(0)->foldIdentity() != otherUpsilon->child(0)->foldIdentity())
                return false;
        }
        return true;
    }

    static bool canRunWhereverOperandsAreKnown(Value* value)
    {
        Effects effects = value->effects();
        return !effects.mustExecute() && !effects.reads && !effects.readsPinned && !effects.readsLocalState && !effects.controlDependent;
    }

    // Turn this: Branch(LessThan(value, constant1)) to A, else Branch(GreaterThan(value, constant2)) to A, else to B
    // Into this: Branch(Above(Add(value, -constant1), constant2 - constant1)) to A, else to B
    void mergeTestsOfOneInterval()
    {
        if (!m_foldsImpliedComparisons)
            return;
        for (BasicBlock* block : m_proc) {
            if (block->last()->opcode() != Branch)
                continue;
            for (unsigned leavingIndex = 0; leavingIndex < 2; ++leavingIndex) {
                BasicBlock* next = block->successorBlock(1 - leavingIndex);
                if (next == block || next->numPredecessors() != 1 || next->last()->opcode() != Branch || next->size() > Limits::maxValuesBesideSecondTestOfInterval + 1)
                    continue;
                unsigned nextLeavingIndex = doTheSame(block->successorBlock(leavingIndex), next->successorBlock(0)) ? 0 : 1;
                if (!doTheSame(block->successorBlock(leavingIndex), next->successorBlock(nextLeavingIndex)) || next->successorBlock(1 - nextLeavingIndex) == next)
                    continue;
                std::optional<TestOfBound> first = testOfBoundOn(block, leavingIndex);
                std::optional<TestOfBound> second = testOfBoundOn(next, nextLeavingIndex);
                if (!first || !second || first->tested != second->tested || first->isUnsigned != second->isUnsigned || first->isLowerBound == second->isLowerBound)
                    continue;
                int64_t least = first->isLowerBound ? first->bound : second->bound;
                int64_t greatest = first->isLowerBound ? second->bound : first->bound;
                Type type = first->tested->type();
                if (type == Int32 && first->isUnsigned) {
                    least = static_cast<uint32_t>(least);
                    greatest = static_cast<uint32_t>(greatest);
                }
                if (first->isUnsigned ? static_cast<uint64_t>(least) > static_cast<uint64_t>(greatest) : least > greatest)
                    continue;
                bool canMove = true;
                for (unsigned index = 0; index + 1 < next->size(); ++index)
                    canMove &= canRunWhereverOperandsAreKnown(next->at(index));
                if (!canMove)
                    continue;

                Value* branch = block->values().takeLast();
                Origin origin = branch->origin();
                FrequentedBlock leaving = block->successor(leavingIndex);
                FrequentedBlock staying = next->successor(1 - nextLeavingIndex);
                leaving.frequency() = maxFrequency(leaving.frequency(), rarerOf(block->successor(1 - leavingIndex).frequency(), next->successor(nextLeavingIndex).frequency()));
                staying.frequency() = rarerOf(block->successor(1 - leavingIndex).frequency(), staying.frequency());

                Value* nextBranch = next->values().takeLast();
                m_proc.movedLoadLog().willAppendValuesOf(next, block);
                block->values().appendVector(next->values());
                next->values().clear();
                next->values().append(nextBranch);
                next->successorBlock(nextLeavingIndex)->removePredecessor(next);
                staying.block()->replacePredecessor(next, block);
                nextBranch->replaceWithOops(next);

                Value* distance = block->appendNew<Value>(m_proc, Add, origin, first->tested, block->appendIntConstant(m_proc, origin, type, -static_cast<uint64_t>(least)));
                Value* width = block->appendIntConstant(m_proc, origin, type, static_cast<uint64_t>(greatest) - static_cast<uint64_t>(least));
                branch->child(0) = block->appendNew<Value>(m_proc, Above, origin, distance, width);
                block->values().append(branch);
                block->setSuccessors(leaving, staying);
                m_changedCFG = true;
                break;
            }
        }
        handleChangedCFGIfNecessary();
    }

    void replacePhi(Value* phi, Value* input, PhiChildren::UpsilonCollection upsilons)
    {
        m_changed = true;
        for (Value* upsilon : upsilons)
            upsilon->replaceWithNop();
        phi->replaceWithIdentity(input);
    }

    Procedure& m_proc;
    ReduceStrengthPass m_pass;
    InsertionSet m_insertionSet;
    HashMap<ValueKey, Value*> m_valueForConstant;
    BasicBlock* m_root { nullptr };
    BasicBlock* m_block { nullptr };
    unsigned m_index { 0 };
    Value* m_value { nullptr };
    Dominators* m_dominators { nullptr };
    bool m_valueOwnersAreCurrent { false };
    BasicBlock* m_blockOfPhisByInputs { nullptr };
    HashMap<unsigned, Value*, IntHash<unsigned>, WTF::UnsignedWithZeroKeyHashTraits<unsigned>> m_phisByInputs;
    Vector<Value*> m_inputInBlock;
    std::optional<BitVector> m_hasUserThatKeepsSum;
    Vector<Value*, 8> m_newPartsOfAddresses;
    PhiChildren* m_phiChildren { nullptr };
    unsigned m_phiChildrenValueCount { 0 };
    IndexMap<BasicBlock*, BlockState> m_blockStates;
    BlockState m_blockState { BlockState::Unvisited };
    BitVector m_enteredFromReachableBlock;
    bool m_mayHaveUnfoldedPhis { false };
    LayeredHashMap<ValueKey, Value*> m_layeredCSE;
    const bool m_reducesWithRanges { m_proc.policy().optimization.reducesWithRanges };
    const bool m_foldsImpliedComparisons { m_proc.policy().optimization.foldsImpliedComparisons };
    const bool m_narrowsIntegers { m_proc.policy().optimization.narrowsIntegers };
    const bool m_mergesBlocksAfterForwardingJumps { m_proc.policy().optimization.mergesBlocksAfterForwardingJumps };
    BitVector m_isUsedForLowWord;
    HashMap<Value*, Value*> m_lowWords;
    HashSet<Value*> m_integersConvertedFromDoubles;
    std::optional<MemoryNumbering> m_numbering;
    DominatingConditionStack m_conditions;
    const bool m_validatesIRAtEachPhase { shouldValidateIRAtEachPhase(m_proc) };

#if ENABLE(WEBASSEMBLY)
    bool m_trackWasmGCAccesses { false };
#else
    static constexpr bool m_trackWasmGCAccesses { false };
#endif
    LayeredHashMap<WasmGCAccessKey, WasmGCAvailableValue, DefaultHash<WasmGCAccessKey>, WasmGCAccessKeyTraits> m_wasmGCMap;
    HeapRange m_wasmGCStructSpan;
    HeapRange m_wasmGCArraySpan;
    std::array<HeapRange, numberOfWasmGCArrayElementTypes> m_wasmGCArrayHeaps;
    Vector<uint32_t> m_wasmGCStructFieldSlots;
    unsigned m_wasmGCStructWidth { 0 };
    Vector<uint32_t> m_wasmGCEpochs;
    Vector<uint32_t> m_wasmGCEpochsAtTail;
    NaturalLoops* m_naturalLoops { nullptr };
    Vector<BitVector> m_wasmGCBlockWrites; // Slots each block inside a loop writes.
    bool m_changed { false };
    bool m_changedCFG { false };
};

} // anonymous namespace

bool reduceStrength(Procedure& proc, ReduceStrengthPass pass)
{
    PhaseScope phaseScope(proc, "reduceStrength"_s);
    ReduceStrength reduceStrength(proc, pass);
    return reduceStrength.run();
}

} // namespace JSC::B3

WTF_ALLOW_UNSAFE_BUFFER_USAGE_END

#endif // ENABLE(B3_JIT)
