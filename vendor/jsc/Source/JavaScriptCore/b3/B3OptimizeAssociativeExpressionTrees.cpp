/*
 * Copyright (C) 2019 Apple Inc. All rights reserved.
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
#include "B3OptimizeAssociativeExpressionTrees.h"

#if ENABLE(B3_JIT)

#include "B3BasicBlock.h"
#include "B3Const32Value.h"
#include "B3Const64Value.h"
#include "B3InsertionSetInlines.h"
#include "B3Opcode.h"
#include "B3PhaseScope.h"
#include "B3Procedure.h"
#include "B3Value.h"
#include "B3ValueInlines.h"

namespace JSC::B3 {

class OptimizeAssociativeExpressionTrees {
public:
    OptimizeAssociativeExpressionTrees(Procedure& proc)
        : m_proc(proc)
    {
    }

    bool run();

private:
    int64_t neutralElement(Opcode);
    bool isAbsorbingElement(Opcode, int64_t);
    void combineConstants(Opcode, int64_t&, int64_t);
    void emitValue(Opcode, Value*, unsigned numSeen, InsertionSet&, size_t indexInBlock, Vector<Value*, 4>& results);
    bool optimizeRootedTree(Value* root, InsertionSet&, size_t indexInBlock, const Vector<unsigned>& useCounts);

    Procedure& m_proc;
    static constexpr bool verbose { false };
};

NODELETE int64_t OptimizeAssociativeExpressionTrees::neutralElement(Opcode op)
{
    switch (op) {
    case Add:
    case BitOr:
    case BitXor:
        return 0;
    case Mul:
        return 1;
    case BitAnd:
        return -1;
    default:
        RELEASE_ASSERT_NOT_REACHED();
    }
}

NODELETE bool OptimizeAssociativeExpressionTrees::isAbsorbingElement(Opcode op, int64_t constant)
{
    switch (op) {
    case Add:
    case BitXor:
        return false;
    case Mul:
    case BitAnd:
        return !constant;
    case BitOr:
        return constant == -1;
    default:
        RELEASE_ASSERT_NOT_REACHED();
    }
}

NODELETE void OptimizeAssociativeExpressionTrees::combineConstants(Opcode op, int64_t& const1, int64_t const2)
{
    switch (op) {
    case Add:
        const1 += const2;
        break;
    case Mul:
        const1 *= const2;
        break;
    case BitAnd:
        const1 &= const2;
        break;
    case BitOr:
        const1 |= const2;
        break;
    case BitXor:
        const1 ^= const2;
        break;
    default:
        RELEASE_ASSERT_NOT_REACHED();
    }
}

void OptimizeAssociativeExpressionTrees::emitValue(Opcode op, Value* value, unsigned numSeen, InsertionSet& insertionSet, size_t indexInBlock, Vector<Value*, 4>& results)
{
    switch (op) {
    case Add:
        if (numSeen > 1) {
            Value* constNumSeen;
            if (value->type() == Int32)
                constNumSeen = insertionSet.insert<Const32Value>(indexInBlock, value->origin(), numSeen);
            else
                constNumSeen = insertionSet.insert<Const64Value>(indexInBlock, value->origin(), static_cast<int64_t>(numSeen));
            results.append(insertionSet.insert<Value>(indexInBlock, Mul, value->origin(), value, constNumSeen));
        } else
            results.append(value);
        break;
    case Mul:
        for (unsigned i = 0; i < numSeen; ++i)
            results.append(value);
        break;
    case BitAnd:
    case BitOr:
        results.append(value);
        break;
    case BitXor:
        if (numSeen % 2)
            results.append(value);
        break;
    default:
        RELEASE_ASSERT_NOT_REACHED();
    }
}

bool OptimizeAssociativeExpressionTrees::optimizeRootedTree(Value* root, InsertionSet& insertionSet, size_t indexInBlock, const Vector<unsigned>& useCounts)
{
    Opcode op = root->opcode();
    if ((root->child(0)->opcode() != op || useCounts[root->child(0)->index()] > 1)
        && (root->child(1)->opcode() != op || useCounts[root->child(1)->index()] > 1)) {
        // This is a trivial expression tree of size two, we have nothing to do here that B3ReduceStrength cannot do better than us.
        return false;
    }

    // We proceed in three steps:
    // - gather all the leaves of the expression tree
    // - sort them, and combine as many as possible
    // - make a balanced binary tree of them

    Vector<Value*, 4> leaves;
    Vector<Value*, 3> worklist = { root->child(0), root->child(1) };
    int64_t constant = neutralElement(op);
    unsigned numVisited = 0;
    while (!worklist.isEmpty()) {
        Value* val = worklist.takeLast();
        if (val->opcode() == op && useCounts[val->index()] < 2) {
            worklist.append(val->child(0));
            worklist.append(val->child(1));
        } else if (val->hasInt()) {
            combineConstants(op, constant, val->asInt());
            numVisited++;
        } else {
            numVisited++;
            leaves.append(val);
        }
    }

    if (isAbsorbingElement(op, constant)) {
        Value* newRoot;
        if (root->type() == Int32)
            newRoot = insertionSet.insert<Const32Value>(indexInBlock, root->origin(), static_cast<int32_t>(constant));
        else
            newRoot = insertionSet.insert<Const64Value>(indexInBlock, root->origin(), constant);
        root->replaceWithIdentity(newRoot);
        return true;
    }

    const uint64_t maxLeavesToRebalance = m_proc.limit(Limit::MaxLeavesToRebalance);
    if (leaves.size() > maxLeavesToRebalance) {
        size_t remainingLeafCount = leaves.size();
        if (op != Mul) {
            Vector<Value*, 4> sortedLeaves = leaves;
            std::ranges::sort(sortedLeaves, { }, &Value::index);
            remainingLeafCount = 0;
            for (size_t begin = 0; begin < sortedLeaves.size();) {
                size_t end = begin + 1;
                while (end < sortedLeaves.size() && sortedLeaves[end] == sortedLeaves[begin])
                    ++end;
                remainingLeafCount += op != BitXor || (end - begin) % 2;
                begin = end;
            }
        }
        if (remainingLeafCount > maxLeavesToRebalance) {
            m_proc.didReachLimit(Limit::MaxLeavesToRebalance, root->origin());
            return false;
        }
    }

    // Pair up rotate halves inside XOR / OR trees so the `(x >>> N) ^ (x << (W-N))`
    // idiom (and its sigma/Sigma chained variants) lowers to a single RotR instead of a
    // pair of shifts + XOR.
    bool foldedRotate = false;
    if ((op == BitXor || op == BitOr) && (root->type() == Int32 || root->type() == Int64) && leaves.size() >= 2) {
        unsigned width = root->type() == Int32 ? 32 : 64;

        // In the leaf elements of BitOr / BitXor tree, we collect Shl and ZShr.
        HashMap<Value*, Vector<unsigned, 4>> shlIndicesByBase;
        HashMap<Value*, Vector<unsigned, 4>> zshrIndicesByBase;
        for (unsigned i = 0; i < leaves.size(); ++i) {
            Value* leaf = leaves[i];
            if (leaf->opcode() == Shl && leaf->child(1)->hasInt32())
                shlIndicesByBase.add(leaf->child(0), Vector<unsigned, 4>()).iterator->value.append(i);
            else if (leaf->opcode() == ZShr && leaf->child(1)->hasInt32())
                zshrIndicesByBase.add(leaf->child(0), Vector<unsigned, 4>()).iterator->value.append(i);
        }

        // Then for each Shl, searching for ZShr where,
        // 1. Both's left child is the same. Shl(value, N) and ZShr(value, M).
        // 2. N + M = width (32 or 64, depending on type).
        // Then,
        //
        //     Turn this: BitOr(Shl(value, N), ZShr(value, M))
        //                BitXor(Shl(value, N), ZShr(value, M))
        //     Into this: RotR(value, M)
        //
        // And replace leaf with RotR.
        Vector<Value*, 4> shlBases;
        for (Value* leaf : leaves) {
            if (leaf->opcode() == Shl && leaf->child(1)->hasInt32() && !shlBases.contains(leaf->child(0)))
                shlBases.append(leaf->child(0));
        }
        for (Value* shlBase : shlBases) {
            auto& shlEntry = *shlIndicesByBase.find(shlBase);
            auto zshrIter = zshrIndicesByBase.find(shlEntry.key);
            if (zshrIter == zshrIndicesByBase.end())
                continue;
            Vector<unsigned, 4>& zshrIndices = zshrIter->value;

            for (unsigned shlIdx : shlEntry.value) {
                Value* shl = leaves[shlIdx];
                // leaf becomes nullptr when it is already replaced.
                if (!shl)
                    continue;

                unsigned n = static_cast<unsigned>(shl->child(1)->asInt32()) & (width - 1);
                if (!n)
                    continue;

                for (unsigned k = 0; k < zshrIndices.size(); ++k) {
                    Value* zshr = leaves[zshrIndices[k]];
                    // leaf becomes nullptr when it is already replaced.
                    if (!zshr)
                        continue;

                    unsigned m = static_cast<unsigned>(zshr->child(1)->asInt32()) & (width - 1);
                    if (n + m != width)
                        continue;

                    Value* amount = insertionSet.insert<Const32Value>(indexInBlock, root->origin(), static_cast<int32_t>(m));
                    Value* rotate = insertionSet.insert<Value>(indexInBlock, RotR, root->origin(), shlEntry.key, amount);

                    leaves[shlIdx] = rotate;
                    leaves[zshrIndices[k]] = nullptr;
                    zshrIndices[k] = zshrIndices.last();
                    zshrIndices.removeLast();
                    foldedRotate = true;
                    break;
                }
            }
        }

        if (foldedRotate)
            leaves.removeAllMatching([](Value* v) { return !v; });
    }

    if (numVisited < 4 && !foldedRotate) {
        // This is a nearly-trivial expression of size 3. B3ReduceStrength is still able to deal with such expressions competently, and there is no possible win from balancing them.
        return false;
    }

    std::ranges::sort(leaves, { }, &Value::index);
    Vector<Value*, 4> optLeaves;
    Value* lastValue = nullptr;
    unsigned numSeen = 0;
    for (Value* value : leaves) {
        if (lastValue == value)
            numSeen++;
        else {
            if (lastValue)
                emitValue(op, lastValue, numSeen, insertionSet, indexInBlock, optLeaves);
            lastValue = value;
            numSeen = 1;
        }
    }
    if (lastValue)
        emitValue(op, lastValue, numSeen, insertionSet, indexInBlock, optLeaves);

    // optLeaves can be empty for trees of BitXor where all leaves happen an even number of times.
    // In that case, we make the whole tree equivalent to the neutral element (which is 0 for BitXor).
    bool needsConstant = constant != neutralElement(op) || optLeaves.isEmpty();

    // A chain takes each leaf where the client computed it: a load can be an operand in memory, and few leaves are alive at once.
    bool buildsChain = m_proc.policy().optimization.chainsAssociativeOperations;
    if (buildsChain && !foldedRotate && optLeaves.size() + needsConstant == numVisited)
        return false;

    if (needsConstant) {
        if (root->type() == Int32)
            optLeaves.append(insertionSet.insert<Const32Value>(indexInBlock, root->origin(), static_cast<int32_t>(constant)));
        else
            optLeaves.append(insertionSet.insert<Const64Value>(indexInBlock, root->origin(), constant));
    }

    if (verbose) {
        dataLog("      Expression tree rooted at ", *root, " (", root->opcode(), ") with leaves (numVisited = ", numVisited, ") ");
        for (Value* leaf : leaves)
            dataLog(" ", *leaf);
        dataLog(" =>");
        for (Value* leaf : optLeaves)
            dataLog(" ", *leaf);
        dataLog("\n");
    }

    if (buildsChain) {
        Value* chain = optLeaves[0];
        for (unsigned i = 1; i < optLeaves.size(); ++i)
            chain = insertionSet.insert<Value>(indexInBlock, op, root->origin(), chain, optLeaves[i]);
        root->replaceWithIdentity(chain);
        return true;
    }

    // Finally we can build the balanced binary tree
    unsigned leafIndex = 0;
    while (leafIndex + 1 < optLeaves.size()) {
        optLeaves.append(insertionSet.insert<Value>(indexInBlock, op, root->origin(), optLeaves[leafIndex], optLeaves[leafIndex + 1]));
        leafIndex += 2;
    }
    ASSERT(leafIndex == optLeaves.size() - 1);
    root->replaceWithIdentity(optLeaves[leafIndex]);
    return true;
}

bool OptimizeAssociativeExpressionTrees::run()
{
    bool changed = false;

    // We proceed in two phases.
    // In the first one we compute the use counts of each value (of an interesting opcode), and find potential roots of interesting expression trees.
    // In the second one we optimize each such expression tree in turn.
    // We need the use counts to avoid duplicating code.

    bool hasTreeOfThree = false;
    for (BasicBlock* block : m_proc) {
        for (Value* value : *block) {
            switch (value->opcode()) {
            case Mul:
            case Add:
            case BitAnd:
            case BitOr:
            case BitXor:
                hasTreeOfThree |= value->child(0)->opcode() == value->opcode() || value->child(1)->opcode() == value->opcode();
                break;
            default:
                break;
            }
        }
    }
    if (!hasTreeOfThree)
        return false;

    m_proc.resetValueOwners();

    Vector<unsigned> useCounts(FillWith { }, m_proc.values().size(), 0); // Mapping from Value::m_index to use counts.
    HashSet<Value*> expressionTreeRoots;
    HashSet<BasicBlock*> rootOwners;

    for (BasicBlock* block : m_proc) {
        for (Value* value : *block) {
            for (Value* child : value->children()) {
                if (!child->isInteger())
                    continue;
                switch (child->opcode()) {
                case Mul:
                case Add:
                case BitAnd:
                case BitOr:
                case BitXor:
                    useCounts[child->index()]++;
                    if (child->child(0)->opcode() != child->opcode() && child->child(1)->opcode() != child->opcode())
                        break;
                    if (child->opcode() != value->opcode() || useCounts[child->index()] > 1) {
                        expressionTreeRoots.add(child);
                        rootOwners.add(child->owner);
                    }
                    break;
                default:
                    break;
                }
            }
        }
    }

    InsertionSet insertionSet = InsertionSet(m_proc);
    for (BasicBlock* block : m_proc) {
        if (!rootOwners.contains(block))
            continue;
        for (unsigned index = 0; index < block->size(); ++index) {
            Value* value = block->at(index);
            if (expressionTreeRoots.contains(value))
                changed |= optimizeRootedTree(value, insertionSet, index, useCounts);
        }
        insertionSet.execute(block);
    }

    return changed;
}

bool optimizeAssociativeExpressionTrees(Procedure& proc)
{
    PhaseScope phaseScope(proc, "optimizeAssociativeExpressionTrees"_s);
    OptimizeAssociativeExpressionTrees optimizeAssociativeExpressionTrees(proc);
    return optimizeAssociativeExpressionTrees.run();
}

} // namespace JSC::B3

#endif // ENABLE(B3_JIT)
