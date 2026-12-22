/*
 * Copyright (C) 2026 Oven, Inc. All rights reserved.
 * SPDX-License-Identifier: BSD-2-Clause
 */

#include "config.h"
#include "AOTCodeGenerator.h"

#if ENABLE(AOT)

#include "AOTArrayStorageForms.h"
#include "AOTBarrierEmitter.h"
#include "AOTCellAllocationEmitter.h"
#include "AOTCompileUnit.h"
#include "AOTElementAccessEmitter.h"
#include "AOTElementEmitterAllocation.h"
#include "AOTOperationContext.h"
#include "AOTRepresentationRules.h"
#include "AOTStubsArrays.h"
#include "AOTThrowEmitter.h"
#include "AOTTypeTestEmitter.h"
#include "AOTVectorOutput.h"
#include "CompleteSubspace.h"
#include <algorithm>
#include <ranges>
#include <wtf/Scope.h>

namespace JSC { namespace AOT { namespace Typed {

struct RowLoop {
    enum class Form : uint8_t { Sum, ColumnSum, Map, Gather, Nest };
    struct Step {
        enum class Kind : uint8_t { Value, Name, OwnTest, Test, Row, Element, Check };
        Kind kind { Kind::Value };
        BlockID block;
        ValueID value;
        ValueID source;
        bool expected { true };
        unsigned guard { 0 };
    };
    struct ElementRead {
        ValueID access;
        BlockID block;
        ValueID list;
        bool isColumn { false };
    };
    struct ElementStore {
        ValueID access;
        BlockID block;
        ValueID list;
        ValueID number;
    };
    struct Body {
        Vector<BlockID, 16> blocks;
        Vector<Step, 16> decisions;
        Vector<Step, 16> operations;
        Vector<ElementRead, 6> reads;
        Vector<ElementStore, 2> stores;
        Vector<ValueID, 8> impliedTests;
        Vector<ValueID, 4> checkedReads;
        Vector<std::pair<ValueID, int32_t>, 2> checksOfCounter;
        bool isVector { true };

        ValueID numberOf(const Code& code, ValueID value) const
        {
            while (!code.isConstant(value) && blocks.contains(code.blockOf(value))) {
                const Operation& operation = code.at(value);
                if (operation.opcode == Opcode::Narrowed || (operation.opcode == Opcode::Unbox && code.at(operation.valueOperand()).representation == Representation::OptionalDouble))
                    value = operation.valueOperand();
                else if (operation.opcode == Opcode::Parameter) {
                    size_t step = operations.findIf([&](const Step& named) { return named.kind == Step::Kind::Name && named.value == value; });
                    if (step == notFound)
                        return value;
                    value = operations[step].source;
                } else
                    return value;
            }
            return value;
        }
    };
    Form form { Form::Sum };
    BlockID head;
    ValueID counter;
    ValueID bound;
    ValueID poll;
    BlockID innerHead;
    ValueID innerCounter;
    ValueID innerBound;
    ValueID firstSum;
    ValueID sum;
    ValueID nextSum;
    std::optional<unsigned> innerGuard;
    bool storesAtCounter { false };
    Vector<Body, 1> bodies;
    Vector<Step, 24> stepsInFront;
    Vector<Step, 24> stepsBefore;
    Vector<Step, 24> stepsWithSum;
    Vector<Step, 24> stepsAfter;
    ValueID store;
    std::unique_ptr<RowLoop> nested;
    Vector<Step, 8> stepsAtEnd;
    Vector<Step, 24> stepsOfNest;
    // Whether the gather and the sums are known to end at one bound. Otherwise that is asked in front.
    bool hasOneBound { false };
    bool isTiled { false };
    Vector<Step, 24> stepsOfStoredRow;
};

static constexpr int32_t longestInnerLoop = 1 << 20;
static constexpr int32_t mostNumbersKept = 64;

class RowLoopFinder {
public:
    using Body = RowLoop::Body;
    using Step = RowLoop::Step;
    using ElementRead = RowLoop::ElementRead;
    using ElementStore = RowLoop::ElementStore;
    using RowGuard = CodeGenerator::RowGuard;
    enum class UsesCounts : bool { No, Yes };

    RowLoopFinder(CodeGenerator& generator, BlockID head, UsesCounts usesCounts, std::span<const BlockID> innerHeadsTaken, const RowLoopFinder* outer = nullptr)
        : m_generator(generator)
        , m_code(generator.code())
        , m_usesCounts(usesCounts == UsesCounts::Yes)
        , m_innerHeadsTaken(innerHeadsTaken)
        , m_outer(outer)
    {
        m_found.head = head;
    }

    std::optional<RowLoop> find();
    std::optional<RowLoop> findGather();
    std::optional<RowLoop> findNest(std::span<const std::pair<BlockID, BlockID>> headsTaken);

private:
    const Operation& at(ValueID value) const { return m_code.at(value); }
    Opcode opcodeOf(ValueID value) const { return m_generator.opcodeOf(value); }
    bool isConstant(ValueID value) const { return m_code.isConstant(value); }
    ValueID passed(ValueID value) const
    {
        static constexpr OpcodeSet passingOn { Opcode::Narrowed, Opcode::WidenInteger, Opcode::NarrowInteger };
        while (!isConstant(value) && passingOn.contains(opcodeOf(value)))
            value = at(value).valueOperand();
        return value;
    }
    ValueID representative(ValueID value) const
    {
        static constexpr OpcodeSet names { Opcode::Narrowed, Opcode::Unbox, Opcode::Box, Opcode::WidenInteger, Opcode::NarrowInteger };
        for (bool isChanged = true; isChanged && value && !isConstant(value);) {
            isChanged = false;
            if (names.contains(opcodeOf(value))) {
                value = at(value).valueOperand();
                isChanged = true;
            }
            if (auto source = value ? m_sources.find(value) : m_sources.end(); source != m_sources.end()) {
                value = source->value;
                isChanged = true;
            }
        }
        return value;
    }
    bool isCongruent(ValueID first, ValueID second) const;
    uint32_t shapeOf(const Operation&) const;
    void addAlias(ValueID name, ValueID source);
    bool isInLoop(ValueID value) const
    {
        BlockID home = isConstant(value) ? BlockID() : m_code.blockOf(value);
        return home && (m_path.contains(home) || isInnerBlock(home) || m_nestedBlocks.contains(home));
    }
    bool isOfInnerLoop(ValueID value) const
    {
        BlockID home = isConstant(value) ? BlockID() : m_code.blockOf(value);
        return home && isInnerBlock(home);
    }
    bool isInnerBlock(BlockID block) const
    {
        return block == m_found.innerHead || std::ranges::any_of(m_found.bodies, [&](const Body& body) { return body.blocks.contains(block); });
    }
    bool isAvailableBefore(ValueID value) const { return isConstant(value) || (!isInLoop(value) && (m_generator.m_values[value.index()] || (m_outer && m_outer->isInLoop(value)))); }
    bool isPlainBlock(BlockID id) const
    {
        const Block& block = m_code.at(id);
        return m_code.isReached(id) && block.frequency == BlockFrequency::Normal && !m_code.handlerOf(id) && !block.subject && !block.isEntry && !block.isHandlerBlock();
    }
    bool stepsByOne(ValueID passedOn, ValueID counter) const;
    const RowGuard* findGuard(BlockID presenceBlock, unsigned& place) const;
    auto& steps() { return m_found.innerHead ? m_found.stepsAfter : m_found.stepsBefore; }
    bool isBehindNested() const { return !!m_found.nested; }
    bool hasStored() const { return m_found.store || m_hasMapped; }
    bool visit(BlockID);
    bool follow(const Edge&);
    bool followInnerLoop(const Edge& entry);
    bool followNested(const Edge&);
    bool findOrderOfNest();
    bool findTiledOrder();
    bool isColumnIndex(ValueID) const;
    bool isInvariant(ValueID, unsigned depth = 0) const;
    bool isImpliedInnerTest(const Body&, ValueID) const;
    bool hasImpliedTests(Body&) const;
    bool exploreBody(const Edge&, const Body& before);
    bool isPartOf(const Body&, ValueID access, ValueID term) const;
    bool addOperation(BlockID, ValueID);
    bool isBoxed(ValueID value) const { return at(value).representation == Representation::Cell || at(value).representation == Representation::JSValue; }
    bool isPointer(ValueID value) const { return at(value).representation == Representation::Cell || (at(value).representation == Representation::JSValue && m_generator.typeOf(value).isObject()); }
    bool isPosition(ValueID value) const { return at(value).representation == Representation::Int32 || (at(value).representation == Representation::Int64 && m_generator.typeOf(value).integers.minimum >= 0); }
    bool addInnerOperation(Body&, BlockID, ValueID);
    bool addTest(BlockID, ValueID test, bool isOwnTest, bool expected);
    bool isTerm(const Body&, ValueID, unsigned depth = 0) const;
    bool dependsOnCounter(ValueID, unsigned depth = 0) const;
    bool dependsOnSum(ValueID, unsigned depth = 0) const;
    bool findOrderOfSteps();
    bool isUntouchedByStores(const Step&) const;
    bool finish(const Edge& back);
    bool readsStoredColumn();
    void dropImpliedTests();
    void findBound();
    void dropUnusedSteps();

    struct Place {
        size_t path;
        size_t aliases;
        size_t stepsBefore;
        size_t stepsAfter;
        size_t names;
        size_t converted;
        size_t stepsAtEnd;
        ValueID store;
    };
    Place place() const { return { m_path.size(), m_aliases.size(), m_found.stepsBefore.size(), m_found.stepsAfter.size(), m_namesOfRows.size(), m_converted.size(), m_found.stepsAtEnd.size(), m_found.store }; }
    void restorePlace(const Place&, bool hadInnerLoop);

    static constexpr unsigned mostBlocks = 64;
    static constexpr unsigned mostVisits = 400;
    static constexpr size_t mostBodies = 16;
    static constexpr unsigned mostDepth = 12;
    static constexpr size_t mostReads = 6;
    CodeGenerator& m_generator;
    const Code& m_code;
    bool m_usesCounts { false };
    unsigned m_visits { 0 };
    bool m_hasMapped { false };
    bool m_isNest { false };
    std::span<const std::pair<BlockID, BlockID>> m_headsTaken;
    Vector<BlockID, 32> m_nestedBlocks;
    std::span<const BlockID> m_innerHeadsTaken;
    const RowLoopFinder* m_outer { nullptr };
    Vector<BlockID, 64> m_path;
    Vector<std::pair<ValueID, ValueID>, 16> m_aliases;
    HashMap<ValueID, ValueID> m_sources;
    struct PlacedValue {
        ValueID value;
        size_t place { 0 };
    };
    HashMap<uint32_t, Vector<PlacedValue, 1>, WTF::IntHash<uint32_t>, WTF::UnsignedWithZeroKeyHashTraits<uint32_t>> m_valuesBeforeByShape;
    Vector<ValueID, 16> m_namesOfRows;
    Vector<ValueID, 4> m_converted;
    RowLoop m_found;
};

bool RowLoopFinder::isCongruent(ValueID first, ValueID second) const
{
    if (first == second)
        return true;
    const Operation& a = at(first);
    const Operation& b = at(second);
    if (a.opcode != b.opcode || a.representation != b.representation || a.flags != b.flags || a.opcode == Opcode::Parameter || !std::ranges::equal(a.payload(), b.payload()) || a.operands().size() != b.operands().size())
        return false;
    for (size_t index = 0; index < a.operands().size(); ++index) {
        if (representative(a.operands()[index]) != representative(b.operands()[index]))
            return false;
    }
    return true;
}

uint32_t RowLoopFinder::shapeOf(const Operation& operation) const
{
    uint32_t shape = static_cast<uint32_t>(operation.opcode);
    for (ValueID operand : operation.operands())
        shape = WTF::pairIntHash(shape, representative(operand).bits());
    return shape & std::numeric_limits<int32_t>::max();
}

void RowLoopFinder::addAlias(ValueID name, ValueID source)
{
    if (m_sources.add(name, source).isNewEntry)
        m_aliases.append({ name, source });
}

bool RowLoopFinder::stepsByOne(ValueID passedOn, ValueID counter) const
{
    static constexpr OpcodeSet conversions { Opcode::Narrowed, Opcode::WidenInteger, Opcode::NarrowInteger, Opcode::NumberToInteger };
    ValueID stepped = passedOn;
    while (!isConstant(stepped) && conversions.contains(opcodeOf(stepped)))
        stepped = at(stepped).valueOperand();
    if (isConstant(stepped) || opcodeOf(stepped) != Opcode::Increment || at(passedOn).representation != at(counter).representation)
        return false;
    OperatorForm form = at(stepped).form();
    return (form == OperatorForm::Integers || form == OperatorForm::CheckedIntegers) && passed(at(stepped).valueOperand()) == counter;
}

const CodeGenerator::RowGuard* RowLoopFinder::findGuard(BlockID presenceBlock, unsigned& place) const
{
    if (!m_generator.m_rows)
        return nullptr;
    const auto& guards = m_generator.m_rows->guards;
    for (place = 0; place < guards.size(); ++place) {
        if (guards[place].presenceBlock == presenceBlock)
            return &guards[place];
    }
    return nullptr;
}

void RowLoopFinder::restorePlace(const Place& place, bool hadInnerLoop)
{
    m_path.shrink(place.path);
    while (m_aliases.size() > place.aliases)
        m_sources.remove(m_aliases.takeLast().first);
    m_found.stepsBefore.shrink(place.stepsBefore);
    m_found.stepsAfter.shrink(place.stepsAfter);
    m_namesOfRows.shrink(place.names);
    m_converted.shrink(place.converted);
    m_found.stepsAtEnd.shrink(place.stepsAtEnd);
    m_found.store = place.store;
    if (hadInnerLoop)
        return;
    m_found.innerHead = { };
    m_found.bodies.shrink(0);
    m_found.innerGuard = std::nullopt;
    m_hasMapped = false;
    m_found.sum = { };
    m_found.nextSum = { };
    m_found.firstSum = { };
    m_found.nested = nullptr;
    m_nestedBlocks.shrink(0);
}

static bool onlyReads(const Operation&);

bool RowLoopFinder::addTest(BlockID block, ValueID test, bool isOwnTest, bool expected)
{
    if (isOwnTest && !onlyReads(at(test)))
        return false;
    if (!isOwnTest && !isInLoop(test) && !isAvailableBefore(test))
        return false;
    const Operation& operation = at(test);
    static constexpr OpcodeSet testsOfClass { Opcode::HasStructureOfClass, Opcode::ShapeTest };
    Vector<Step, 48> earlierSteps;
    earlierSteps.appendRange(m_found.stepsBefore.begin(), m_found.stepsBefore.end());
    earlierSteps.appendRange(m_found.stepsAfter.begin(), m_found.stepsAfter.end());
    for (const Step& step : earlierSteps) {
        if (step.kind != Step::Kind::OwnTest && step.kind != Step::Kind::Test)
            continue;
        const Operation& earlier = at(step.value);
        if (isCongruent(test, step.value) && (test == step.value || operation.traits().isPure() || (isInLoop(test) && isInLoop(step.value))))
            return step.expected == expected;
        bool bothHold = expected && step.expected;
        if (bothHold && testsOfClass.contains(operation.opcode) && testsOfClass.contains(earlier.opcode) && representative(operation.operand(0)) == representative(earlier.operand(0)))
            return false;
        if (bothHold && operation.opcode == Opcode::HasArrayStorage && earlier.opcode == Opcode::HasArrayStorage && operation.arrayStorage() != earlier.arrayStorage() && representative(operation.arrayOperand()) == representative(earlier.arrayOperand()) && !operation.admitsInt32Storage() && !earlier.admitsInt32Storage())
            return false;
    }
    Step step { isOwnTest ? Step::Kind::OwnTest : Step::Kind::Test, block, test, { }, expected, 0 };
    if (isBehindNested())
        m_found.stepsAtEnd.append(step);
    else
        steps().append(step);
    return true;
}

void RowLoopFinder::dropImpliedTests()
{
    auto isImplied = [&](const Step& step) {
        if (step.kind != Step::Kind::OwnTest || step.expected || opcodeOf(step.value) != Opcode::HasArrayStorage)
            return false;
        return std::ranges::any_of(m_found.stepsBefore, [&](const Step& other) {
            return other.kind == Step::Kind::OwnTest && other.expected && opcodeOf(other.value) == Opcode::HasArrayStorage && at(other.value).arrayStorage() != at(step.value).arrayStorage() && !at(other.value).admitsInt32Storage() && representative(at(other.value).arrayOperand()) == representative(at(step.value).arrayOperand());
        });
    };
    Vector<Step, 24> kept;
    for (const Step& step : m_found.stepsBefore) {
        if (!isImplied(step))
            kept.append(step);
    }
    m_found.stepsBefore = WTF::move(kept);
}

void RowLoopFinder::findBound()
{
    for (size_t place = 0; place < m_found.stepsBefore.size(); ++place) {
        const Step& step = m_found.stepsBefore[place];
        if ((step.kind != Step::Kind::OwnTest && step.kind != Step::Kind::Test) || !step.expected)
            continue;
        ValueID test = representative(step.value);
        if (isConstant(test) || opcodeOf(test) != Opcode::Less || at(test).form() != OperatorForm::Integers || passed(at(test).leftOperand()) != m_found.counter)
            continue;
        ValueID bound = at(test).rightOperand();
        if (at(bound).representation != at(m_found.counter).representation || dependsOnCounter(bound))
            continue;
        m_found.bound = bound;
        m_found.stepsBefore.removeAt(place);
        return;
    }
}

void RowLoopFinder::dropUnusedSteps()
{
    Vector<ValueID, 64> used;
    auto use = [&](ValueID value) {
        if (value && !isConstant(value) && isInLoop(value) && !used.contains(value))
            used.append(value);
    };
    auto useOperands = [&](ValueID value) {
        for (ValueID operand : at(value).operands())
            use(operand);
    };
    use(m_found.bound);
    use(m_found.innerBound);
    use(m_found.firstSum);
    if (m_found.innerGuard)
        use(m_generator.m_rows->guards[*m_found.innerGuard].array);
    for (const Body& body : m_found.bodies) {
        for (BlockID block : body.blocks) {
            for (ValueID value : m_code.valuesOf(block))
                useOperands(value);
            for (ValueID operand : m_code.at(block).terminator.operands())
                use(operand);
            m_code.forEachEdgeOf(block, [&](EdgeID, const Edge& edge) {
                for (ValueID argument : edge.arguments())
                    use(argument);
            });
        }
    }
    auto drop = [&](Vector<Step, 24>& steps) {
        Vector<Step, 24> kept;
        for (size_t place = steps.size(); place--;) {
            const Step& step = steps[place];
            bool isNeeded = (step.kind != Step::Kind::Value && step.kind != Step::Kind::Name) || step.value == m_found.store || used.contains(step.value);
            if (!isNeeded)
                continue;
            if (step.kind == Step::Kind::Name)
                use(step.source);
            else if (step.kind == Step::Kind::Test)
                use(step.value);
            else if (step.kind != Step::Kind::Row)
                useOperands(step.value);
            kept.append(step);
        }
        kept.reverse();
        steps = WTF::move(kept);
    };
    drop(m_found.stepsAfter);
    drop(m_found.stepsBefore);
}

static bool onlyReads(const Operation& operation)
{
    static constexpr OpcodeSet reads {
        Opcode::HasStructureOfClass, Opcode::ShapeTest, Opcode::HasLayoutPrototype, Opcode::AreMembersUnchanged, Opcode::IsSlotFilled, Opcode::IsPristine, Opcode::IsElementPresent, Opcode::HasArrayStorage, Opcode::TypeTest,
        Opcode::GetSlot, Opcode::GetPropertyOfHeir, Opcode::GetCapture, Opcode::GetArrayStorage, Opcode::GetArrayLength, Opcode::GetArrayElement, Opcode::Narrowed, Opcode::Unbox, Opcode::Box,
    };
    return operation.traits().isPure() || (reads.contains(operation.opcode) && operation.traits().isUnobservable() && !operation.traits().mayCollect());
}

bool RowLoopFinder::addOperation(BlockID block, ValueID value)
{
    const Operation& operation = at(value);
    if (operation.opcode == Opcode::LoopHint) {
        if (block != m_found.head || operation.throwsOwedError() || (m_found.poll && m_found.poll != value))
            return false;
        m_found.poll = value;
        return true;
    }
    if (operation.opcode == Opcode::PutDoubleIndex) {
        if (!m_found.innerHead || hasStored() || !operation.isInBounds())
            return false;
        m_found.store = value;
        m_found.stepsAfter.append({ Step::Kind::Value, block, value, { }, true, 0 });
        return true;
    }
    if (operation.opcode == Opcode::PutArrayElement) {
        if (!m_found.innerHead || !m_found.sum || hasStored() || isBehindNested() || !operation.keyIsIntegral() || !isPointer(operation.arrayOperand()) || !isPosition(operation.positionOperand()) || at(operation.valueOperand()).representation != Representation::Double)
            return false;
        m_found.store = value;
        m_found.stepsAfter.append({ Step::Kind::Value, block, value, { }, true, 0 });
        return true;
    }
    if (operation.opcode == Opcode::CheckProof) {
        if (operation.isLeftToTestBehind())
            return true;
        if (m_found.store || isBehindNested() || !isBoxed(operation.valueOperand()))
            return false;
        steps().append({ Step::Kind::Check, block, value, { }, true, 0 });
        return true;
    }
    if (operation.opcode == Opcode::RequireObjectCoercible && !m_found.store) {
        if (isBehindNested() || m_isNest || at(operation.valueOperand()).representation != Representation::JSValue || operation.representation != Representation::JSValue || !m_generator.typeOf(value).isObject())
            return false;
        steps().append({ Step::Kind::Element, block, value, { }, true, 0 });
        return true;
    }
    if (operation.opcode == Opcode::GetArrayElement && !onlyReads(operation) && !m_found.store) {
        bool mayHoldRows = operation.arrayStorage() == ArrayStorage::Contiguous || operation.arrayStorage() == ArrayStorage::Other;
        if (isBehindNested() || m_isNest || !mayHoldRows || !operation.keyIsIntegral() || operation.representation != Representation::JSValue || !isPointer(operation.arrayOperand()) || !isPosition(operation.positionOperand()))
            return false;
        steps().append({ Step::Kind::Element, block, value, { }, true, 0 });
        return true;
    }
    if (operation.opcode == Opcode::ConvertToDoubleStorage && !m_found.innerHead) {
        m_converted.append(operation.arrayOperand());
        return true;
    }
    if (!onlyReads(operation) || isNeverType(operation.type))
        return false;
    if (m_found.store)
        return true;
    if (!m_found.innerHead && operation.opcode != Opcode::Parameter && !operation.operands().empty()) {
        auto& valuesOfShape = m_valuesBeforeByShape.add(shapeOf(operation), Vector<PlacedValue, 1>()).iterator->value;
        for (const PlacedValue& earlier : valuesOfShape) {
            bool stillStands = earlier.place < m_found.stepsBefore.size() && m_found.stepsBefore[earlier.place].value == earlier.value && m_found.stepsBefore[earlier.place].kind == Step::Kind::Value;
            if (stillStands && isCongruent(value, earlier.value)) {
                addAlias(value, earlier.value);
                m_found.stepsBefore.append({ Step::Kind::Name, block, value, earlier.value, true, 0 });
                return true;
            }
        }
        if (!isBehindNested())
            valuesOfShape.append({ value, m_found.stepsBefore.size() });
    }
    Step step { Step::Kind::Value, block, value, { }, true, 0 };
    if (isBehindNested())
        m_found.stepsAtEnd.append(step);
    else
        steps().append(step);
    return true;
}

bool RowLoopFinder::addInnerOperation(Body& body, BlockID block, ValueID value)
{
    static constexpr OpcodeSet looksAtRows { Opcode::GetArrayStorage, Opcode::GetArrayLength, Opcode::HasArrayStorage, Opcode::Narrowed, Opcode::Unbox, Opcode::WidenInteger, Opcode::NarrowInteger };
    const Operation& operation = at(value);
    if (operation.opcode == Opcode::CheckProof) {
        if (operation.isLeftToTestBehind())
            return true;
        ValueID checked = operation.valueOperand();
        Representation representation = at(checked).representation;
        if (m_found.form == RowLoop::Form::Gather && !m_isNest) {
            bool isStepped = stepsByOne(checked, m_found.innerCounter);
            if (representation == Representation::Int32 && (isStepped || passed(checked) == m_found.innerCounter)) {
                body.checksOfCounter.append({ value, isStepped ? 1 : 0 });
                return true;
            }
            ValueID number = body.numberOf(m_code, checked);
            if (std::ranges::contains(body.reads, number, &ElementRead::access) && m_generator.inputs().types.isSubset(TypeTable::number, operation.checkedType())) {
                body.checkedReads.append(number);
                return true;
            }
        }
        bool hasTest = isBoxed(checked) || numberRepresentations.contains(representation) || representation == Representation::Boolean;
        if (m_found.sum || !body.stores.isEmpty() || !isInvariant(value) || !hasTest)
            return false;
        body.decisions.append({ Step::Kind::Check, block, value, { }, true, 0 });
        return true;
    }
    if (operation.opcode == Opcode::PutDoubleIndex) {
        if (m_found.sum || !operation.isInBounds() || passed(operation.positionOperand()) != m_found.innerCounter || !isInvariant(operation.arrayOperand()) || at(operation.arrayOperand()).representation != Representation::Cell || body.stores.size() == 2)
            return false;
        body.stores.append({ value, block, operation.arrayOperand(), operation.valueOperand() });
        return true;
    }
    if (operation.opcode != Opcode::GetArrayElement || (!m_found.sum && isInvariant(value))) {
        if (m_found.sum)
            return looksAtRows.contains(operation.opcode) || operation.traits().isPure();
        if (!onlyReads(operation) || isNeverType(operation.type))
            return false;
        if (body.stores.isEmpty())
            (isInvariant(value) ? body.decisions : body.operations).append({ Step::Kind::Value, block, value, { }, true, 0 });
        return true;
    }
    bool isNumber = operation.representation == Representation::Double || operation.representation == Representation::OptionalDouble;
    if (operation.level() != KnowledgeLevel::Proven || operation.arrayStorage() != ArrayStorage::Double || !isNumber || body.reads.size() == mostReads || !body.stores.isEmpty())
        return false;
    ElementRead read { value, block, operation.arrayOperand(), false };
    ValueID position = passed(operation.positionOperand());
    bool isOfRow = m_found.innerGuard && std::ranges::contains(m_generator.m_rows->guards[*m_found.innerGuard].names, read.list);
    bool isAtColumn = m_found.form == RowLoop::Form::Gather ? isColumnIndex(operation.positionOperand()) : position == m_found.counter;
    if (isOfRow && isAtColumn)
        read.isColumn = true;
    else if (position != m_found.innerCounter || !isInvariant(read.list) || at(read.list).representation != Representation::Cell)
        return false;
    body.reads.append(read);
    return true;
}

bool RowLoopFinder::isColumnIndex(ValueID position) const
{
    Representation representation = at(position).representation;
    return (m_isNest ? passed(position) == m_found.counter : isAvailableBefore(position)) && (representation == Representation::Int32 || representation == Representation::Int64) && m_generator.typeOf(position).integers.minimum >= 0;
}

bool RowLoopFinder::isInvariant(ValueID value, unsigned depth) const
{
    if (!value || !isOfInnerLoop(value))
        return true;
    const Operation& operation = at(value);
    bool mayChange = (operation.opcode == Opcode::GetArrayElement || operation.opcode == Opcode::IsElementPresent) && operation.arrayStorage() != ArrayStorage::Contiguous;
    if (depth > mostDepth || operation.opcode == Opcode::Parameter || mayChange || !onlyReads(operation))
        return false;
    return std::ranges::all_of(operation.operands(), [&](ValueID operand) { return isInvariant(operand, depth + 1); });
}

bool RowLoopFinder::isImpliedInnerTest(const Body& body, ValueID test) const
{
    if (m_found.sum || isConstant(test))
        return false;
    const Operation& operation = at(test);
    switch (operation.opcode) {
    case Opcode::Less: {
        ValueID length = passed(operation.rightOperand());
        return operation.form() == OperatorForm::Integers && passed(operation.leftOperand()) == m_found.innerCounter && !isConstant(length) && opcodeOf(length) == Opcode::GetArrayLength;
    }
    case Opcode::StrictEq:
        return operation.form() == OperatorForm::Numbers && operation.leftOperand() == operation.rightOperand() && !isInvariant(operation.leftOperand());
    case Opcode::IsElementPresent:
        return (passed(operation.positionOperand()) == m_found.innerCounter || (m_found.form == RowLoop::Form::Gather && isColumnIndex(operation.positionOperand()))) && operation.arrayStorage() == ArrayStorage::Double;
    case Opcode::TypeTest:
        return std::ranges::contains(body.reads, operation.valueOperand(), &ElementRead::access) && (at(operation.valueOperand()).representation == Representation::OptionalDouble || at(operation.valueOperand()).representation == Representation::Double) && m_generator.inputs().types.isSubset(TypeTable::number, operation.testedType());
    default:
        return false;
    }
}

bool RowLoopFinder::hasImpliedTests(Body& body) const
{
    auto isOfLists = [&](ValueID list) {
        return std::ranges::any_of(body.reads, [&](const ElementRead& read) { return !read.isColumn && representative(read.list) == representative(list); })
            || std::ranges::any_of(body.stores, [&](const ElementStore& store) { return representative(store.list) == representative(list); });
    };
    return std::ranges::all_of(body.impliedTests, [&](ValueID condition) {
        const Operation& operation = at(condition);
        if (operation.opcode == Opcode::Less)
            return isOfLists(at(passed(operation.rightOperand())).arrayOperand());
        if (operation.opcode == Opcode::StrictEq)
            return std::ranges::any_of(body.stores, [&](const ElementStore& store) { return passed(store.number) == passed(operation.leftOperand()); });
        size_t read = operation.opcode == Opcode::TypeTest ? body.reads.findIf([&](const ElementRead& found) { return found.access == operation.valueOperand(); })
            : body.reads.findIf([&](const ElementRead& found) { return representative(found.list) == representative(operation.arrayOperand()) && passed(at(found.access).positionOperand()) == passed(operation.positionOperand()); });
        if (read != notFound)
            body.checkedReads.append(body.reads[read].access);
        return read != notFound;
    });
}

bool RowLoopFinder::exploreBody(const Edge& edge, const Body& before)
{
    BlockID head = m_found.innerHead;
    size_t placeOfBody = m_found.bodies.size() - 1;
    if (edge.to == head) {
        Body body = before;
        if (edge.arguments().size() != 1 || !stepsByOne(edge.arguments()[0], m_found.innerCounter) || body.stores.isEmpty() || !hasImpliedTests(body))
            return false;
        body.isVector = std::ranges::all_of(body.stores, [&](const ElementStore& store) { return isTerm(body, store.number); })
            && std::ranges::all_of(body.checkedReads, [&](ValueID read) { return std::ranges::any_of(body.stores, [&](const ElementStore& store) { return isPartOf(body, read, store.number); }); });
        if (!body.isVector && body.stores.size() > 1)
            return false;
        m_found.bodies.insert(placeOfBody, WTF::move(body));
        return true;
    }
    BlockID id = edge.to;
    const Block& block = m_code.at(id);
    if (m_found.bodies.size() > mostBodies || ++m_visits > mostVisits || !isPlainBlock(id) || block.isLoopHead || m_path.contains(id) || before.blocks.contains(id) || edge.arguments().size() != block.parameters().size())
        return false;
    Body body = before;
    body.blocks.append(id);
    m_found.bodies.last() = body;
    for (size_t index = 0; index < block.parameters().size(); ++index) {
        ValueID parameter = block.parameters()[index];
        ValueID argument = edge.arguments()[index];
        if (!m_code.isNeeded(parameter))
            continue;
        if (m_generator.isCarriedBoxed(parameter) || at(parameter).representation != at(argument).representation || isNeverType(at(argument).type))
            return false;
        body.operations.append({ Step::Kind::Name, id, parameter, argument, true, 0 });
    }
    ValueID test = block.terminator.kind == TerminatorKind::Branch ? block.terminator.conditionOperand() : ValueID();
    unsigned placeOfGuard = 0;
    const RowGuard* guard = m_found.form == RowLoop::Form::Gather ? findGuard(id, placeOfGuard) : nullptr;
    bool isOwnTest = test && (guard || m_generator.testReadByBranchAlone(id, block.terminator) == test);
    for (ValueID value : m_code.valuesOf(block)) {
        if (!(value == test && isOwnTest) && !addInnerOperation(body, id, value))
            return false;
    }
    if (block.terminator.kind == TerminatorKind::Jump)
        return exploreBody(m_code.at(block.terminator.next()), body);
    if (guard) {
        if ((m_found.innerGuard && *m_found.innerGuard != placeOfGuard) || passed(guard->position) != m_found.innerCounter || (!isAvailableBefore(guard->array) && !(m_isNest && isInLoop(guard->array))))
            return false;
        m_found.innerGuard = placeOfGuard;
        body.blocks.appendRange(guard->checkBlocks.begin(), guard->checkBlocks.end());
        m_found.bodies.last() = body;
        return exploreBody(m_code.at(m_code.at(guard->checkBlocks.last()).terminator.taken()), body);
    }
    if (!test || isConstant(test) || !body.stores.isEmpty())
        return false;
    if (isImpliedInnerTest(body, test)) {
        body.impliedTests.append(test);
        return exploreBody(m_code.at(block.terminator.taken()), body);
    }
    if (!isInvariant(test))
        return false;
    bool isFound = false;
    for (bool expected : { true, false }) {
        Body side = body;
        side.decisions.append({ isOwnTest ? Step::Kind::OwnTest : Step::Kind::Test, id, test, { }, expected, 0 });
        isFound |= exploreBody(m_code.at(expected ? block.terminator.taken() : block.terminator.notTaken()), side);
    }
    return isFound;
}

bool RowLoopFinder::followInnerLoop(const Edge& entry)
{
    BlockID head = entry.to;
    const Block& block = m_code.at(head);
    if (!isPlainBlock(head) || block.terminator.kind != TerminatorKind::Branch || entry.arguments().size() != block.parameters().size() || block.parameters().empty() || block.parameters().size() > 2)
        return false;
    ValueID test = block.terminator.conditionOperand();
    if (isConstant(test) || m_code.blockOf(test) != head)
        return false;
    for (ValueID value : m_code.valuesOf(block)) {
        if (value != test && (opcodeOf(value) != Opcode::LoopHint || at(value).throwsOwedError()))
            return false;
    }
    const Operation& comparison = at(test);
    if (comparison.opcode != Opcode::Less || comparison.form() != OperatorForm::Integers || !m_code.at(block.terminator.taken()).arguments().empty())
        return false;
    m_found.innerHead = head;
    m_found.bodies.append({ });
    m_found.bodies.last().blocks.append(head);
    m_found.innerCounter = comparison.leftOperand();
    m_found.innerBound = comparison.rightOperand();
    Representation counts = at(m_found.innerCounter).representation;
    bool isWide = counts == Representation::Int64 && !m_isNest && !m_outer && m_generator.typeOf(m_found.innerCounter).integers.minimum >= 0;
    if (!std::ranges::contains(block.parameters(), m_found.innerCounter) || (counts != Representation::Int32 && !isWide) || at(m_found.innerBound).representation != counts)
        return false;
    size_t placeOfCounter = block.parameters()[0] == m_found.innerCounter ? 0 : 1;
    ValueID first = entry.arguments()[placeOfCounter];
    if (!isConstant(first) || opcodeOf(first) != Opcode::Integer || at(first).integer() || m_generator.isCarriedBoxed(m_found.innerCounter))
        return false;
    if (block.parameters().size() == 1) {
        if (m_isNest)
            m_found.form = RowLoop::Form::Gather;
        Body body = m_found.bodies.last();
        bool isFound = exploreBody(m_code.at(block.terminator.taken()), body);
        m_found.bodies.removeLast();
        if (m_isNest) {
            m_found.form = RowLoop::Form::Nest;
            return isFound;
        }
        m_hasMapped = isFound;
        auto isDecidedByRows = [&](const Body& found) {
            return std::ranges::any_of(found.decisions, [&](const Step& step) { return dependsOnCounter(step.value); });
        };
        if (isFound && std::ranges::any_of(m_found.bodies, isDecidedByRows)) {
            m_found.bodies.shrink(1);
            m_found.stepsBefore.appendRange(m_found.bodies[0].decisions.begin(), m_found.bodies[0].decisions.end());
            m_found.bodies[0].decisions.shrink(0);
        }
        return isFound;
    }

    m_found.sum = block.parameters()[!placeOfCounter];
    m_found.firstSum = entry.arguments()[!placeOfCounter];
    if (at(m_found.sum).representation != Representation::Double || at(m_found.firstSum).representation != Representation::Double || m_generator.isCarriedBoxed(m_found.sum) || !m_generator.m_values[m_found.sum.index()] || !isAvailableBefore(m_found.firstSum))
        return false;
    Body& body = m_found.bodies.last();
    for (const Edge* edge = &m_code.at(block.terminator.taken()); edge->to != head;) {
        BlockID id = edge->to;
        const Block& next = m_code.at(id);
        if (body.blocks.size() >= mostBlocks || !isPlainBlock(id) || next.isLoopHead || edge->arguments().size() != next.parameters().size() || m_path.contains(id) || body.blocks.contains(id))
            return false;
        body.blocks.append(id);
        for (size_t index = 0; index < next.parameters().size(); ++index) {
            ValueID parameter = next.parameters()[index];
            if (!m_code.isNeeded(parameter))
                continue;
            if (m_generator.isCarriedBoxed(parameter) || at(parameter).representation != at(edge->arguments()[index]).representation)
                return false;
            body.operations.append({ Step::Kind::Name, id, parameter, edge->arguments()[index], true, 0 });
        }
        unsigned place = 0;
        const RowGuard* guard = findGuard(id, place);
        ValueID condition = next.terminator.kind == TerminatorKind::Branch ? next.terminator.conditionOperand() : ValueID();
        for (ValueID value : m_code.valuesOf(next)) {
            if (value != condition && !addInnerOperation(body, id, value))
                return false;
        }
        if (guard) {
            if (m_found.innerGuard || passed(guard->position) != m_found.innerCounter)
                return false;
            m_found.innerGuard = place;
            body.blocks.appendRange(guard->checkBlocks.begin(), guard->checkBlocks.end());
            edge = &m_code.at(m_code.at(guard->checkBlocks.last()).terminator.taken());
            continue;
        }
        if (next.terminator.kind != TerminatorKind::Jump)
            return false;
        edge = &m_code.at(next.terminator.next());
        if (edge->to != head)
            continue;
        if (edge->arguments().size() != block.parameters().size() || !stepsByOne(edge->arguments()[placeOfCounter], m_found.innerCounter))
            return false;
        m_found.nextSum = edge->arguments()[!placeOfCounter];
    }
    return m_found.nextSum && isOfInnerLoop(m_found.nextSum) && isTerm(body, m_found.nextSum);
}

bool RowLoopFinder::isPartOf(const Body& body, ValueID access, ValueID term) const
{
    term = body.numberOf(m_code, term);
    if (access == term)
        return true;
    if (!isOfInnerLoop(term) || opcodeOf(term) == Opcode::Parameter || opcodeOf(term) == Opcode::GetArrayElement)
        return false;
    return isPartOf(body, access, at(term).leftOperand()) || isPartOf(body, access, at(term).rightOperand());
}

bool RowLoopFinder::isTerm(const Body& body, ValueID value, unsigned depth) const
{
    static constexpr OpcodeSet arithmetic { Opcode::Add, Opcode::Sub, Opcode::Mul, Opcode::Div };
    value = body.numberOf(m_code, value);
    const Operation& operation = at(value);
    if (std::ranges::contains(body.reads, value, &ElementRead::access))
        return true;
    if (depth > mostDepth || operation.representation != Representation::Double)
        return false;
    if (value == m_found.sum)
        return true;
    if (!isOfInnerLoop(value))
        return isAvailableBefore(value) || (m_found.form == RowLoop::Form::Map && std::ranges::contains(m_found.stepsBefore, value, &Step::value));
    return arithmetic.contains(operation.opcode) && operation.form() == OperatorForm::Numbers && isTerm(body, operation.leftOperand(), depth + 1) && isTerm(body, operation.rightOperand(), depth + 1);
}

bool RowLoopFinder::follow(const Edge& edge)
{
    BlockID id = edge.to;
    if (id == m_found.head)
        return finish(edge);
    const Block& block = m_code.at(id);
    if (block.isLoopHead) {
        if (m_isNest && m_found.innerHead)
            return followNested(edge);
        if (m_found.innerHead || std::ranges::contains(m_innerHeadsTaken, id))
            return false;
        Place place = this->place();
        if (followInnerLoop(edge) && follow(m_code.at(block.terminator.notTaken())))
            return true;
        restorePlace(place, false);
        return false;
    }
    if (!isPlainBlock(id) || m_path.contains(id) || edge.arguments().size() != block.parameters().size())
        return false;
    Place place = this->place();
    bool hadInnerLoop = !!m_found.innerHead;
    for (size_t index = 0; index < block.parameters().size(); ++index) {
        ValueID parameter = block.parameters()[index];
        ValueID argument = edge.arguments()[index];
        if (m_found.store)
            break;
        if (!m_code.isNeeded(parameter))
            continue;
        if (isBehindNested() || m_generator.isCarriedBoxed(parameter) || at(parameter).representation != at(argument).representation || isNeverType(at(argument).type) || (!isConstant(argument) && !isInLoop(argument) && !m_generator.m_values[argument.index()])) {
            restorePlace(place, hadInnerLoop);
            return false;
        }
        addAlias(parameter, argument);
        steps().append({ Step::Kind::Name, id, parameter, argument, true, 0 });
    }
    if (visit(id))
        return true;
    restorePlace(place, hadInnerLoop);
    return false;
}

bool RowLoopFinder::followNested(const Edge& edge)
{
    BlockID head = edge.to;
    const Terminator& terminator = m_code.at(head).terminator;
    if (m_found.nested || edge.arguments().size() != 1 || !isConstant(edge.arguments()[0]) || opcodeOf(edge.arguments()[0]) != Opcode::Integer || at(edge.arguments()[0]).integer() || std::ranges::contains(m_headsTaken, std::pair { m_found.innerHead, head }))
        return false;
    RowLoopFinder finder(m_generator, head, UsesCounts::Yes, { }, this);
    std::optional<RowLoop> nested = finder.find();
    if (!nested || (nested->form != RowLoop::Form::Sum && nested->form != RowLoop::Form::ColumnSum) || nested->storesAtCounter || !nested->bound || at(nested->counter).representation != Representation::Int32 || terminator.kind != TerminatorKind::Branch || isConstant(terminator.conditionOperand()) || m_code.blockOf(terminator.conditionOperand()) != head || opcodeOf(terminator.conditionOperand()) != Opcode::Less || at(terminator.conditionOperand()).rightOperand() != nested->bound)
        return false;
    m_found.nested = std::make_unique<RowLoop>(WTF::move(*nested));
    m_nestedBlocks.shrink(0);
    m_nestedBlocks.appendRange(finder.m_path.begin(), finder.m_path.end());
    for (const Body& body : m_found.nested->bodies)
        m_nestedBlocks.appendRange(body.blocks.begin(), body.blocks.end());
    Place place = this->place();
    if (follow(m_code.at(terminator.notTaken())))
        return true;
    restorePlace(place, true);
    m_found.nested = nullptr;
    m_nestedBlocks.shrink(0);
    return false;
}

bool RowLoopFinder::visit(BlockID id)
{
    if (m_path.size() == mostBlocks || ++m_visits > mostVisits)
        return false;
    m_path.append(id);
    const Block& block = m_code.at(id);
    unsigned placeOfGuard = 0;
    const RowGuard* guard = m_usesCounts ? findGuard(id, placeOfGuard) : nullptr;
    if (guard && (passed(guard->position) != m_found.counter || !isAvailableBefore(guard->array)))
        guard = nullptr;
    ValueID test = block.terminator.kind == TerminatorKind::Branch ? block.terminator.conditionOperand() : ValueID();
    bool isOwnTest = test && m_generator.testReadByBranchAlone(id, block.terminator) == test;
    for (ValueID value : m_code.valuesOf(block)) {
        if (!(value == test && (guard || isOwnTest)) && !addOperation(id, value))
            return false;
    }
    if (block.terminator.kind == TerminatorKind::Jump)
        return follow(m_code.at(block.terminator.next()));
    if (!test || m_found.store || ((m_hasMapped || isBehindNested()) && (guard || isConstant(test))))
        return false;
    if (guard) {
        steps().append({ Step::Kind::Row, id, guard->row, { }, true, placeOfGuard });
        m_namesOfRows.appendRange(guard->names.begin(), guard->names.end());
        m_path.appendRange(guard->checkBlocks.begin(), guard->checkBlocks.end());
        return follow(m_code.at(m_code.at(guard->checkBlocks.last()).terminator.taken()));
    }
    if (isConstant(test))
        return false;
    bool hadInnerLoop = !!m_found.innerHead;
    bool prefersNotTaken = opcodeOf(test) == Opcode::HasArrayStorage && at(test).arrayStorage() == ArrayStorage::Int32;
    for (bool expected : { !prefersNotTaken, prefersNotTaken }) {
        Place place = this->place();
        if (addTest(id, test, isOwnTest, expected) && follow(m_code.at(expected ? block.terminator.taken() : block.terminator.notTaken())))
            return true;
        restorePlace(place, hadInnerLoop);
    }
    return false;
}

bool RowLoopFinder::dependsOnCounter(ValueID value, unsigned depth) const
{
    if (!value || isConstant(value))
        return false;
    if (value == m_found.counter || value == m_found.sum || m_namesOfRows.contains(value) || depth > mostBlocks)
        return true;
    if (!isInLoop(value) || value == m_found.innerCounter || (m_found.nested && (value == m_found.nested->counter || value == m_found.nested->innerCounter)))
        return false;
    for (std::span<const Step> steps : { m_found.stepsBefore.span(), m_found.stepsAfter.span(), m_found.stepsInFront.span(), m_found.stepsWithSum.span() }) {
        for (const Step& named : steps) {
            if (named.kind == Step::Kind::Name && named.value == value)
                return dependsOnCounter(named.source, depth + 1);
        }
    }
    if (opcodeOf(value) == Opcode::Parameter)
        return true;
    return std::ranges::any_of(at(value).operands(), [&](ValueID operand) { return dependsOnCounter(operand, depth + 1); });
}

bool RowLoopFinder::dependsOnSum(ValueID value, unsigned depth) const
{
    if (!value || isConstant(value) || !isInLoop(value))
        return false;
    if (value == m_found.sum || depth > mostBlocks)
        return true;
    if (opcodeOf(value) == Opcode::Parameter) {
        size_t step = m_found.stepsAfter.findIf([&](const Step& named) { return named.kind == Step::Kind::Name && named.value == value; });
        return step != notFound && dependsOnSum(m_found.stepsAfter[step].source, depth + 1);
    }
    return std::ranges::any_of(at(value).operands(), [&](ValueID operand) { return dependsOnSum(operand, depth + 1); });
}

bool RowLoopFinder::readsStoredColumn()
{
    const Operation& store = at(m_found.store);
    ValueID position = store.positionOperand();
    Representation representation = at(position).representation;
    if (passed(position) == m_found.counter) {
        m_found.storesAtCounter = !dependsOnCounter(store.arrayOperand()) && isPointer(store.arrayOperand());
        return !m_found.storesAtCounter;
    }
    if (!isAvailableBefore(position) || (representation != Representation::Int32 && representation != Representation::Int64))
        return true;
    ValueID stored = m_generator.withoutNames(store.arrayOperand());
    return std::ranges::any_of(m_found.bodies[0].reads, [&](const ElementRead& read) { return !read.isColumn && (!m_generator.isArrayWithoutRows(read.list) || m_generator.withoutNames(read.list) == stored); });
}

// The iterations store numbers into arrays of doubles, and nothing else. What reads no element of such an array is the same in front of all iterations, and where an iteration is run again.
bool RowLoopFinder::isUntouchedByStores(const Step& step) const
{
    static constexpr OpcodeSet readsNoElement {
        Opcode::HasStructureOfClass, Opcode::ShapeTest, Opcode::HasLayoutPrototype, Opcode::AreMembersUnchanged, Opcode::IsSlotFilled, Opcode::IsPristine, Opcode::HasArrayStorage, Opcode::TypeTest,
        Opcode::GetSlot, Opcode::GetPropertyOfHeir, Opcode::GetCapture, Opcode::GetArrayStorage, Opcode::GetArrayLength, Opcode::RequireObjectCoercible, Opcode::Narrowed, Opcode::Unbox, Opcode::Box,
    };
    if (step.kind == Step::Kind::Row || step.kind == Step::Kind::Name || isConstant(step.value) || !isInLoop(step.value))
        return true;
    const Operation& operation = at(step.value);
    if (operation.opcode == Opcode::GetArrayElement || operation.opcode == Opcode::IsElementPresent)
        return operation.arrayStorage() == ArrayStorage::Contiguous;
    return operation.traits().isPure() || readsNoElement.contains(operation.opcode);
}

bool RowLoopFinder::findOrderOfSteps()
{
    static constexpr OpcodeSet elementReads { Opcode::GetArrayElement, Opcode::IsElementPresent };
    static constexpr OpcodeSet names { Opcode::Narrowed, Opcode::WidenInteger, Opcode::NarrowInteger };
    for (ValueID array : m_converted) {
        bool isChecked = std::ranges::any_of(m_found.stepsBefore, [&](const Step& step) {
            return step.kind == Step::Kind::OwnTest && step.expected && opcodeOf(step.value) == Opcode::HasArrayStorage && at(step.value).arrayStorage() == ArrayStorage::Double && !at(step.value).admitsInt32Storage() && representative(at(step.value).arrayOperand()) == representative(array);
        });
        if (!isChecked)
            return false;
    }
    dropImpliedTests();
    findBound();
    dropUnusedSteps();
    Vector<Step, 24> independent;
    Vector<Step, 24> dependent;
    bool hasRow = false;
    for (const Step& step : m_found.stepsBefore) {
        bool isDependent = step.kind == Step::Kind::Row || dependsOnCounter(step.kind == Step::Kind::Name ? step.source : step.value);
        bool readsElement = step.kind != Step::Kind::Row && step.kind != Step::Kind::Name && !isConstant(step.value) && isInLoop(step.value) && elementReads.contains(opcodeOf(step.value));
        hasRow |= step.kind == Step::Kind::Row || (readsElement && opcodeOf(step.value) == Opcode::IsElementPresent && step.expected && passed(at(step.value).positionOperand()) == m_found.counter);
        bool mayChange = readsElement && !(at(step.value).arrayStorage() == ArrayStorage::Contiguous);
        if (mayChange || (!isDependent && !isUntouchedByStores(step)))
            return false;
        (isDependent ? dependent : independent).append(step);
    }
    hasRow |= std::ranges::any_of(m_found.stepsAfter, [&](const Step& step) {
        return step.kind == Step::Kind::Row || (step.kind == Step::Kind::OwnTest && step.expected && opcodeOf(step.value) == Opcode::IsElementPresent && passed(at(step.value).positionOperand()) == m_found.counter);
    });
    bool hasGuards = std::ranges::contains(m_found.stepsBefore, Step::Kind::Row, &Step::kind) || std::ranges::contains(m_found.stepsAfter, Step::Kind::Row, &Step::kind);
    if (hasGuards && !m_found.bound)
        return false;
    if (m_found.bound && !isAvailableBefore(m_found.bound) && !std::ranges::contains(independent, m_found.bound, &Step::value))
        return false;
    if ((!hasRow && !m_found.bound) || dependsOnCounter(m_found.innerBound) || (!isAvailableBefore(m_found.innerBound) && !std::ranges::contains(independent, m_found.innerBound, &Step::value)))
        return false;
    bool readsColumns = m_found.sum && std::ranges::contains(m_found.bodies[0].reads, true, &ElementRead::isColumn);
    if (readsColumns != !!m_found.innerGuard)
        return false;
    if (readsColumns) {
        const RowGuard& guard = m_generator.m_rows->guards[*m_found.innerGuard];
        bool onlyNames = std::ranges::all_of(dependent, [&](const Step& step) { return step.kind == Step::Kind::Value && names.contains(opcodeOf(step.value)); });
        bool readsRows = std::ranges::any_of(m_found.bodies[0].reads, [&](const ElementRead& read) { return !read.isColumn && dependsOnCounter(read.list); });
        bool isLimited = m_found.bound || std::ranges::contains(m_found.stepsAfter, Step::Kind::Row, &Step::kind);
        if (!onlyNames || readsRows || !isLimited || readsStoredColumn() || dependsOnCounter(guard.array) || (!isAvailableBefore(guard.array) && !std::ranges::contains(independent, guard.array, &Step::value)))
            return false;
        m_found.form = RowLoop::Form::ColumnSum;
    } else
        m_found.form = m_found.sum ? RowLoop::Form::Sum : RowLoop::Form::Map;
    auto isNamed = [&](ValueID list) {
        return isAvailableBefore(list) || m_namesOfRows.contains(list) || std::ranges::contains(m_found.stepsBefore, list, &Step::value);
    };
    for (const Body& body : m_found.bodies) {
        auto isDecided = [&](ValueID list) { return isNamed(list) || std::ranges::contains(body.decisions, list, &Step::value); };
        if (!std::ranges::all_of(body.reads, [&](const ElementRead& read) { return read.isColumn || isDecided(read.list); }) || !std::ranges::all_of(body.stores, [&](const ElementStore& store) { return isDecided(store.list); }))
            return false;
    }
    if (m_found.sum) {
        Vector<Step, 24> afterSum;
        for (const Step& step : m_found.stepsAfter) {
            bool readsSum = step.value == m_found.store || (step.kind != Step::Kind::Row && dependsOnSum(step.kind == Step::Kind::Name ? step.source : step.value));
            (readsSum ? afterSum : m_found.stepsWithSum).append(step);
        }
        m_found.stepsAfter = WTF::move(afterSum);
    }
    if (m_found.form == RowLoop::Form::Map) {
        for (const Step& step : m_found.stepsAfter) {
            if (!isUntouchedByStores(step) || dependsOnCounter(step.kind == Step::Kind::Name ? step.source : step.value))
                return false;
        }
    }
    m_found.stepsInFront.appendRange(independent.begin(), independent.end());
    m_found.stepsBefore.shrink(0);
    m_found.stepsBefore.appendRange(dependent.begin(), dependent.end());
    return true;
}

bool RowLoopFinder::finish(const Edge& back)
{
    return m_found.innerHead && (m_isNest ? !!m_found.nested : hasStored()) && back.arguments().size() == 1 && stepsByOne(back.arguments()[0], m_found.counter);
}

bool RowLoopFinder::findOrderOfNest()
{
    RowLoop& nested = *m_found.nested;
    findBound();
    auto isKnown = [&](ValueID value) { return !dependsOnCounter(value); };
    m_found.bodies.shrink(1);
    Body& gather = m_found.bodies[0];
    if (!m_found.bound || !isKnown(m_found.bound) || !isKnown(m_found.innerBound) || !gather.isVector || gather.stores.size() != 1 || !m_generator.isArrayWithoutRows(gather.stores[0].list) || !isKnown(gather.stores[0].list))
        return false;
    m_found.stepsBefore.appendRange(gather.decisions.begin(), gather.decisions.end());
    gather.decisions.shrink(0);
    for (const ElementRead& read : gather.reads) {
        bool isStored = m_generator.withoutNames(read.list) == m_generator.withoutNames(gather.stores[0].list);
        if (!read.isColumn && isKnown(read.list) && (isStored || !m_generator.isArrayWithoutRows(read.list)))
            return false;
    }
    if (m_found.innerGuard && !isKnown(m_generator.m_rows->guards[*m_found.innerGuard].array))
        return false;
    for (const ElementRead& read : nested.bodies[0].reads) {
        bool isOfRow = read.isColumn || std::ranges::any_of(nested.stepsBefore, [&](const Step& step) { return step.kind == Step::Kind::Row && m_generator.m_rows->guards[step.guard].names.contains(read.list); });
        if (!isOfRow && (!isKnown(read.list) || !m_generator.isArrayWithoutRows(read.list)))
            return false;
    }
    size_t storedRows = nested.stepsWithSum.findIf([&](const Step& step) { return step.kind == Step::Kind::Row && m_generator.m_rows->guards[step.guard].names.contains(at(nested.store).arrayOperand()); });
    if (storedRows == notFound || !isKnown(nested.bound) || !isKnown(nested.innerBound) || !isKnown(nested.firstSum))
        return false;
    for (std::span<const Step> steps : { nested.stepsBefore.span(), nested.stepsWithSum.span(), nested.stepsAfter.span() }) {
        for (const Step& step : steps) {
            if (step.kind == Step::Kind::Row && !isKnown(m_generator.m_rows->guards[step.guard].array))
                return false;
        }
    }
    if (nested.innerGuard && !isKnown(m_generator.m_rows->guards[*nested.innerGuard].array))
        return false;
    for (const Step& step : m_found.stepsAtEnd) {
        if (step.kind != Step::Kind::Value && !isKnown(step.value))
            return false;
    }
    m_found.stepsAtEnd.removeAllMatching([&](const Step& step) { return !isKnown(step.value); });

    auto isUntouched = [&](const Step& step) { return step.value == nested.store || isUntouchedByStores(step); };
    for (std::span<const Step> steps : { m_found.stepsBefore.span(), m_found.stepsAfter.span(), m_found.stepsAtEnd.span(), nested.stepsBefore.span(), nested.stepsWithSum.span(), nested.stepsAfter.span() }) {
        if (!std::ranges::all_of(steps, isUntouched))
            return false;
    }

    auto split = [&](Vector<Step, 24>& steps, Vector<Step, 24>& known) {
        Vector<Step, 24> dependent;
        for (const Step& step : steps)
            (isKnown(step.kind == Step::Kind::Name ? step.source : step.value) ? known : dependent).append(step);
        steps = WTF::move(dependent);
    };
    split(m_found.stepsBefore, m_found.stepsInFront);
    split(m_found.stepsAfter, m_found.stepsWithSum);
    split(nested.stepsInFront, m_found.stepsOfNest);
    m_found.isTiled = findTiledOrder();
    return true;
}

bool RowLoopFinder::findTiledOrder()
{
    const RowLoop& nested = *m_found.nested;
    const Body& gather = m_found.bodies[0];
    const Body& sums = nested.bodies[0];
    const Operation& store = at(nested.store);
    auto isValue = [](const Step& step) { return step.kind == Step::Kind::Value || step.kind == Step::Kind::Name; };
    auto isKnown = [&](const Step& step) { return step.kind == Step::Kind::Row || !dependsOnCounter(step.kind == Step::Kind::Name ? step.source : step.value); };
    auto isKindOfRow = [&](const Step& step) {
        bool asksKind = step.kind == Step::Kind::OwnTest && step.expected && opcodeOf(step.value) == Opcode::HasArrayStorage;
        return isKnown(step) && (isValue(step) || step.kind == Step::Kind::Row || asksKind);
    };
    if (gather.reads.size() != 1 || passed(gather.stores[0].number) != gather.reads[0].access || sums.reads.size() != 2 || passed(store.valueOperand()) != nested.sum || passed(store.positionOperand()) != m_found.counter)
        return false;
    ValueID gathered = m_generator.withoutNames(gather.stores[0].list);
    auto isGathered = [&](const ElementRead& read) { return !read.isColumn && m_generator.withoutNames(read.list) == gathered; };
    if (isGathered(sums.reads[0]) == isGathered(sums.reads[1]))
        return false;
    auto includes = [&](auto& self, ValueID term, ValueID part) -> bool {
        if (term == part)
            return true;
        if (isConstant(term) || !sums.blocks.contains(m_code.blockOf(term)) || opcodeOf(term) == Opcode::Parameter || opcodeOf(term) == Opcode::GetArrayElement)
            return false;
        if (opcodeOf(term) == Opcode::Narrowed)
            return self(self, at(term).valueOperand(), part);
        return self(self, at(term).leftOperand(), part) || self(self, at(term).rightOperand(), part);
    };
    auto isOfAllColumns = [&](auto& self, ValueID term) -> bool {
        term = sums.numberOf(m_code, term);
        if (isConstant(term) || term == nested.sum || term == sums.reads[0].access || term == sums.reads[1].access)
            return true;
        if (!sums.blocks.contains(m_code.blockOf(term)))
            return !dependsOnCounter(term);
        if (opcodeOf(term) == Opcode::Parameter || opcodeOf(term) == Opcode::GetArrayElement)
            return false;
        return self(self, at(term).leftOperand()) && self(self, at(term).rightOperand());
    };
    ValueID boundOfGather = passed(m_found.innerBound);
    ValueID boundOfSums = passed(nested.innerBound);
    auto isOfNest = [&](ValueID bound) { return isConstant(bound) || isInLoop(bound) || at(bound).traits().isPure(); };
    bool isOneBound = representative(boundOfGather) == representative(boundOfSums) || (isOfNest(boundOfGather) && isOfNest(boundOfSums) && isCongruent(boundOfGather, boundOfSums));
    m_found.hasOneBound = isOneBound;
    if (!isOfAllColumns(isOfAllColumns, nested.nextSum))
        return false;
    for (ValueID part : { nested.sum, sums.reads[0].access, sums.reads[1].access }) {
        if (!includes(includes, nested.nextSum, part))
            return false;
    }
    if (!std::ranges::all_of(nested.stepsInFront, isValue) || !std::ranges::all_of(m_found.stepsAfter, isValue) || (gather.reads[0].isColumn && !std::ranges::all_of(m_found.stepsBefore, isValue)) || !std::ranges::all_of(nested.stepsBefore, isKindOfRow))
        return false;

    auto isOfStoredRow = [&](ValueID array) { return m_generator.withoutNames(array) == m_generator.withoutNames(store.arrayOperand()); };
    auto isImplied = [&](const Step& step) {
        if (isConstant(step.value) || !step.expected)
            return false;
        const Operation& test = at(step.value);
        switch (test.opcode) {
        case Opcode::Less: {
            ValueID length = passed(test.rightOperand());
            return test.form() == OperatorForm::Integers && passed(test.leftOperand()) == m_found.counter && !isConstant(length) && opcodeOf(length) == Opcode::GetArrayLength && isOfStoredRow(at(length).arrayOperand());
        }
        case Opcode::StrictEq:
            return test.form() == OperatorForm::Numbers && passed(test.leftOperand()) == nested.sum && passed(test.rightOperand()) == nested.sum;
        case Opcode::TypeTest:
            return passed(test.valueOperand()) == nested.sum && m_generator.inputs().types.isSubset(TypeTable::number, test.testedType());
        default:
            return false;
        }
    };
    bool holdsDoubles = false;
    for (std::span<const Step> steps : { nested.stepsWithSum.span(), nested.stepsAfter.span() }) {
        for (const Step& step : steps) {
            if (step.value == nested.store)
                continue;
            bool dependsOnSum = step.kind != Step::Kind::Row && std::ranges::any_of(nested.stepsAfter, [&](const Step& after) { return after.value == step.value; });
            if (isKindOfRow(step) && !dependsOnSum) {
                m_found.stepsOfStoredRow.append(step);
                holdsDoubles |= step.kind == Step::Kind::OwnTest && step.expected && opcodeOf(step.value) == Opcode::HasArrayStorage && at(step.value).arrayStorage() == ArrayStorage::Double && !at(step.value).admitsInt32Storage() && isOfStoredRow(at(step.value).arrayOperand());
            } else if (!isValue(step) && !isImplied(step))
                return false;
        }
    }
    return holdsDoubles;
}

std::optional<RowLoop> RowLoopFinder::findNest(std::span<const std::pair<BlockID, BlockID>> headsTaken)
{
    const Block& block = m_code.at(m_found.head);
    if (!isPlainBlock(m_found.head) || block.parameters().size() != 1)
        return std::nullopt;
    m_isNest = true;
    m_headsTaken = headsTaken;
    m_found.form = RowLoop::Form::Nest;
    m_found.counter = block.parameters()[0];
    if (at(m_found.counter).representation != Representation::Int32 || m_generator.isCarriedBoxed(m_found.counter) || !m_generator.m_values[m_found.counter.index()] || m_generator.typeOf(m_found.counter).integers.minimum < 0)
        return std::nullopt;
    if (!visit(m_found.head) || !m_found.nested || !findOrderOfNest())
        return std::nullopt;
    return WTF::move(m_found);
}

std::optional<RowLoop> RowLoopFinder::findGather()
{
    BlockID head = m_found.head;
    const Block& block = m_code.at(head);
    if (!isPlainBlock(head) || block.parameters().size() != 1 || block.terminator.kind != TerminatorKind::Branch || !m_code.at(block.terminator.taken()).arguments().empty())
        return std::nullopt;
    ValueID test = block.terminator.conditionOperand();
    if (isConstant(test) || m_code.blockOf(test) != head)
        return std::nullopt;
    for (ValueID value : m_code.valuesOf(block)) {
        if (value == test)
            continue;
        if (opcodeOf(value) != Opcode::LoopHint || at(value).throwsOwedError() || m_found.poll)
            return std::nullopt;
        m_found.poll = value;
    }
    const Operation& comparison = at(test);
    m_found.form = RowLoop::Form::Gather;
    m_found.innerHead = head;
    m_found.counter = block.parameters()[0];
    m_found.innerCounter = m_found.counter;
    if (comparison.opcode != Opcode::Less || comparison.form() != OperatorForm::Integers || comparison.leftOperand() != m_found.counter || at(m_found.counter).representation != Representation::Int32 || m_generator.isCarriedBoxed(m_found.counter) || !m_generator.m_values[m_found.counter.index()] || m_generator.typeOf(m_found.counter).integers.minimum < 0)
        return std::nullopt;
    m_found.innerBound = comparison.rightOperand();
    if (at(m_found.innerBound).representation != Representation::Int32 || !isAvailableBefore(m_found.innerBound))
        return std::nullopt;
    Body body;
    body.blocks.append(head);
    m_found.bodies.append(body);
    if (!exploreBody(m_code.at(block.terminator.taken()), body) || !m_found.innerGuard)
        return std::nullopt;
    m_found.bodies.removeLast();
    for (const Body& found : m_found.bodies) {
        bool readsColumn = std::ranges::contains(found.reads, true, &ElementRead::isColumn);
        bool areListsKnown = std::ranges::all_of(found.reads, [&](const ElementRead& read) { return read.isColumn || isAvailableBefore(read.list); }) && std::ranges::all_of(found.stores, [&](const ElementStore& store) { return isAvailableBefore(store.list); });
        if (!found.isVector || !readsColumn || !areListsKnown || found.stores.size() != 1)
            return std::nullopt;
    }
    return WTF::move(m_found);
}

std::optional<RowLoop> RowLoopFinder::find()
{
    const Block& block = m_code.at(m_found.head);
    if (!isPlainBlock(m_found.head) || block.parameters().size() != 1)
        return std::nullopt;
    m_found.counter = block.parameters()[0];
    m_found.form = RowLoop::Form::Map;
    Representation representation = at(m_found.counter).representation;
    if ((representation != Representation::Int32 && representation != Representation::Int64) || m_generator.isCarriedBoxed(m_found.counter) || !m_generator.m_values[m_found.counter.index()] || m_generator.typeOf(m_found.counter).integers.minimum < 0)
        return std::nullopt;
    if (!visit(m_found.head) || !findOrderOfSteps())
        return std::nullopt;
    return WTF::move(m_found);
}

class RowLoopEmitter {
public:
    using Body = RowLoop::Body;
    using Step = RowLoop::Step;
    using ElementRead = RowLoop::ElementRead;
    using ElementStore = RowLoop::ElementStore;
    using RowGuard = CodeGenerator::RowGuard;
    using ContextOfEnd = TerminatorContext (*)(const CodeGenerator&, BlockID);

    RowLoopEmitter(CodeGenerator& generator, const RowLoop& loop, ContextOfEnd contextOfEnd)
        : m_generator(generator)
        , m_code(generator.code())
        , m_out(generator.m_out)
        , m_elements(generator.emitter<ElementAccessEmitter>())
        , m_loop(loop)
        , m_contextOfEnd(contextOfEnd)
    {
    }

    struct Exit {
        LBasicBlock target { nullptr };
        LValue phi { nullptr };
        LValue counter { nullptr };
    };
    void emit(LValue first, const Exit& front, const Exit& written);

private:
    struct Base {
        LValue storage { nullptr };
        LValue cell { nullptr };
    };
    bool isNamedInRows(ValueID list) const;
    void emitHoistedBases();
    void emitHolders(std::span<const Step>);
    void emitColumnHolder();
    void emitSums();
    void emitBodies();
    void emitBody();
    void emitNest();
    void emitFrontOfNested(const RowLoop& nest, const Exit& front);
    std::pair<LValue, LValue> emitRange(LValue holder, LValue count);
    void leaveUnlessDisjoint(std::pair<LValue, LValue>, std::pair<LValue, LValue>);
    void emitGatherOfNest(std::span<const Base> stores, std::pair<LValue, LValue> storedRows, const Exit&);
    void emitTiles(RowLoopEmitter& sums, std::pair<LValue, LValue> storedRows);
    LValue emitTermsOfRow(LValue place, LValue firstTerm, LValue numberOfTerms, const Exit&);
    template<typename Functor> void emitLoop(LValue count, const Functor&);
    template<typename Functor> void emitByWidth(LValue remaining, LBasicBlock done, const Functor&);
    TypedPointer frameNumber(LValue base, LValue place) { return m_out.baseIndex(m_generator.heaps().frameSlots, base, place, ScaleEight); }
    void emitGather();
    void emitRowsByLength(ArrayStorage kind, LValue counter, const Exit& otherKind);
    void emitInnerMapKept(std::span<const Base> reads, std::span<const Base> stores, const Exit&);
    LValue valueOf(ValueID, BlockID user);
    LValue counterIn64Bits(LValue counter) { return counter->type() == Machine::Int32 ? m_out.zeroExt(counter, Machine::Int64) : counter; }
    void name(ValueID, LValue);
    void continueIn(LBasicBlock holds, LBasicBlock fails, const Exit&);
    void leaveUnless(LValue condition, const Exit&);
    void leave(const Exit&);
    void emitExits();
    void emitSteps(std::span<const Step>, const Exit&);
    void emitCheck(BlockID, ValueID check, LBasicBlock fails, LValue given = nullptr);
    void emitRowElement(const Step&, const Exit&);
    void emitElementStore(const Step&, const Exit&);
    void emitPoll();
    LValue emitRowCell(const RowGuard&, LValue storage, LValue position);
    LValue emitCountedRows(const RowGuard&, LValue needed, LValue array);
    void emitCountedArray(const RowGuard&, LValue array);
    Base requireKindAndLength(const ElementRead&, LValue cell, ArrayStorage kind, LValue length, const Exit& otherKind, const Exit& tooShort);
    void checkAccess(BlockID, ValueID access, LValue cell, ArrayStorage kind, LValue index, unsigned lanes);
    LValue emitElement(const ElementRead&, ArrayStorage kind, const Base&, LValue index, ptrdiff_t offset, const Exit&, bool isVector = false);
    LValue emitTerm(ValueID, LValue sum, std::span<const LValue> elements, bool isVector);
    Vector<LValue, 6> emitScalarElements(ArrayStorage kind, std::span<const Base>, LValue index, unsigned term, LValue column, ptrdiff_t offsetOfColumn, const Exit&);
    LValue emitInnerSum(ArrayStorage kind, std::span<const Base>, bool isPair, const Exit&);
    Vector<LValue, 2> emitNumbers(std::span<const Base>, LValue index, unsigned offset, bool isVector, const Exit&);
    void emitStores(std::span<const LValue> numbers, std::span<const Base>, LValue index, unsigned offset, bool isVector);
    void emitInnerMap(std::span<const Base> reads, std::span<const Base> stores, bool isPair, const Exit&);
    void addSplats(ValueID);
    void emitRows(ArrayStorage kind, LBasicBlock entry, LValue counter, bool isPair, const Exit& otherKind);
    void emitColumns(ArrayStorage kind, LBasicBlock entry, LValue counter, const Exit& otherKind);
    void emitNextIteration(LBasicBlock entry, LValue counter, LValue next);
    Exit exitTo(const Exit& exit, LValue counter) const { return m_columnEnd && exit.target == m_written.target ? m_written : Exit { exit.target, exit.phi, counter }; }
    bool admitsInt32s() const;
    bool countsWide() const { return m_code.at(m_loop.innerCounter).representation == Representation::Int64; }
    bool isHoistedBase(size_t place) const { return !!m_bases[place].cell; }
    bool isInnerBlock(BlockID block) const
    {
        return block == m_loop.innerHead || std::ranges::any_of(m_loop.bodies, [&](const Body& body) { return body.blocks.contains(block); });
    }

    static constexpr int32_t termsOfIteration = 4;
    static constexpr int32_t lanes = 2;
    static constexpr int32_t widestBlock = 8;
    static constexpr int32_t mostTerms = 32;
    static constexpr int32_t numbersOfTile = 128;
    CodeGenerator& m_generator;
    const Code& m_code;
    Output& m_out;
    ElementAccessEmitter& m_elements;
    const RowLoop& m_loop;
    const Body* m_body { nullptr };
    ContextOfEnd m_contextOfEnd;
    Vector<std::pair<ValueID, LValue>, 64> m_saved;
    Vector<std::pair<LBasicBlock, Exit>, 32> m_exits;
    Exit m_written { };
    Exit m_front { };
    LValue m_first { nullptr };
    LValue m_limit { nullptr };
    LValue m_length { nullptr };
    LValue m_lengthAsWord { nullptr };
    LValue m_firstSum { nullptr };
    Vector<Base, 6> m_bases;
    Vector<Base, 2> m_basesOfStores;
    Vector<std::pair<unsigned, LValue>, 4> m_storagesOfHolders;
    Vector<std::pair<ValueID, LValue>, 4> m_splats;
    LValue m_column { nullptr };
    Machine::StackSlot* m_sums { nullptr };
    Machine::StackSlot* m_keptNumbers { nullptr };
    bool m_isNested { false };
    LBasicBlock m_columnEnd { nullptr };
};

LValue RowLoopEmitter::valueOf(ValueID value, BlockID user)
{
    if (std::ranges::contains(m_saved, value, &std::pair<ValueID, LValue>::first))
        return m_generator.m_values[value.index()];
    TerminatorContext context = m_contextOfEnd(m_generator, user);
    SetForScope<const OperationContext*> whileReading(m_generator.m_operation, &context);
    LValue lowered = m_generator.get(value).value;
    m_out.clearDeclaredAccesses();
    return lowered;
}

void RowLoopEmitter::name(ValueID value, LValue lowered)
{
    LValue& place = m_generator.m_values[value.index()];
    if (!std::ranges::contains(m_saved, value, &std::pair<ValueID, LValue>::first))
        m_saved.append({ value, place });
    place = lowered;
}

void RowLoopEmitter::leave(const Exit& exit)
{
    if (exit.phi)
        m_out.upsilon(exit.counter, exit.phi);
    m_out.jump(normalEdge(exit.target));
}

void RowLoopEmitter::continueIn(LBasicBlock holds, LBasicBlock fails, const Exit& exit)
{
    m_exits.append({ fails, exit });
    ScopeFork fork = m_out.forkScope();
    m_out.appendToSuccessor(holds, fork);
}

void RowLoopEmitter::leaveUnless(LValue condition, const Exit& exit)
{
    LBasicBlock holds = m_out.newBlock();
    LBasicBlock fails = m_out.newBlock();
    m_out.branch(condition, normalEdge(holds), unlikelyEdge(fails));
    continueIn(holds, fails, exit);
}

void RowLoopEmitter::emitExits()
{
    for (const auto& [block, exit] : std::exchange(m_exits, { })) {
        m_out.appendTo(block);
        leave(exit);
    }
}

LValue RowLoopEmitter::emitRowCell(const RowGuard& guard, LValue storage, LValue position)
{
    ValueContext context = m_generator.contextOf(m_code.blockOf(guard.row), guard.row);
    SetForScope<const OperationContext*> whileReading(m_generator.m_operation, &context);
    m_generator.declareAccessesOf(context);
    LValue row = m_out.load64(m_elements.elementOfStorage(ArrayStorage::Contiguous, storage, position));
    if (m_elements.checksBounds()) [[unlikely]]
        m_elements.stopUnlessInside(context, m_elements.isPristineArray(CellPointer(row), { PristineAspects::Storage, PristineAspects::Names }));
    m_out.clearDeclaredAccesses();
    return row;
}

void RowLoopEmitter::emitCheck(BlockID block, ValueID check, LBasicBlock fails, LValue given)
{
    const Operation& operation = m_code.at(check);
    Representation representation = m_code.at(operation.valueOperand()).representation;
    Operand checked { representation == Representation::Cell ? Representation::JSValue : representation, given ? given : valueOf(operation.valueOperand(), block) };
    ValueContext context = m_generator.contextOf(block, check);
    SetForScope<const OperationContext*> whileChecking(m_generator.m_operation, &context);
    TypeTestEmitter& tests = m_generator.emitter<TypeTestEmitter>();
    LBasicBlock passes = m_out.newBlock();
    ScopeFork fork = m_out.forkScope();
    if (representation == Representation::Boolean)
        m_out.branch(checked.value, normalEdge(passes), unlikelyEdge(fails));
    else
        tests.emitPerFunctionBranch(checked, tests.planFor(operation.typeWithoutProof(), checked.representation, operation.checkedType()), { normalEdge(passes), unlikelyEdge(fails) });
    m_out.appendToJoin(passes, fork);
}

void RowLoopEmitter::emitRowElement(const Step& step, const Exit& exit)
{
    const Operation& operation = m_code.at(step.value);
    if (operation.opcode == Opcode::RequireObjectCoercible) {
        LValue object = valueOf(operation.valueOperand(), step.block);
        leaveUnless(m_out.testIsZero64(object, m_generator.pinned().notCellMask), exit);
        name(step.value, object);
        return;
    }
    LValue cell = valueOf(operation.arrayOperand(), step.block);
    LValue position = counterIn64Bits(valueOf(operation.positionOperand(), step.block));
    leaveUnless(m_elements.hasArrayStorage(CellPointer(cell), ArrayStorage::Contiguous).value(), exit);
    ArrayElements elements = m_elements.elementsOf(CellPointer(cell));
    leaveUnless(m_out.below(position, m_elements.publicLength(elements).value()), exit);
    LValue element = m_out.load64(m_elements.elementOfStorage(ArrayStorage::Contiguous, elements.butterfly.value(), position));
    leaveUnless(m_out.notZero64(element), exit);
    name(step.value, element);
}

void RowLoopEmitter::emitElementStore(const Step& step, const Exit& exit)
{
    const Operation& operation = m_code.at(step.value);
    LValue cell = valueOf(operation.arrayOperand(), step.block);
    LValue position = counterIn64Bits(valueOf(operation.positionOperand(), step.block));
    LValue number = valueOf(operation.valueOperand(), step.block);
    leaveUnless(m_elements.hasArrayStorage(CellPointer(cell), ArrayStorage::Double, true).value(), exit);
    ArrayElements elements = m_elements.elementsOf(CellPointer(cell));
    leaveUnless(m_out.below(position, m_elements.publicLength(elements).value()), exit);
    leaveUnless(m_out.doubleEqual(number, number), exit);
    m_out.storeDouble(number, m_elements.elementOfStorage(ArrayStorage::Double, elements.butterfly.value(), position));
}

void RowLoopEmitter::emitSteps(std::span<const Step> steps, const Exit& exit)
{
    for (const Step& step : steps) {
        switch (step.kind) {
        case Step::Kind::Check: {
            LBasicBlock fails = m_out.newBlock();
            m_exits.append({ fails, exit });
            emitCheck(step.block, step.value, fails);
            break;
        }
        case Step::Kind::Element:
            emitRowElement(step, exit);
            break;
        case Step::Kind::Value:
            if (step.value == m_loop.store && m_generator.opcodeOf(step.value) == Opcode::PutArrayElement) {
                emitElementStore(step, exit);
                break;
            }
            name(step.value, nullptr);
            m_generator.generateValue(step.block, step.value, m_code.at(step.value), false, { });
            break;
        case Step::Kind::Name:
            name(step.value, valueOf(step.source, step.block));
            break;
        case Step::Kind::OwnTest:
        case Step::Kind::Test: {
            LBasicBlock holds = m_out.newBlock();
            LBasicBlock fails = m_out.newBlock();
            BranchTargets targets { normalEdge(holds), unlikelyEdge(fails) };
            if (!step.expected)
                targets = { unlikelyEdge(fails), normalEdge(holds) };
            if (step.kind == Step::Kind::OwnTest) {
                name(step.value, nullptr);
                m_generator.generateBranchCondition(m_contextOfEnd(m_generator, step.block), step.value, targets);
            } else
                m_out.branch(valueOf(step.value, step.block), targets.taken, targets.notTaken);
            continueIn(holds, fails, exit);
            break;
        }
        case Step::Kind::Row: {
            const RowGuard& guard = m_generator.m_rows->guards[step.guard];
            auto holder = std::ranges::find(m_storagesOfHolders, step.guard, &std::pair<unsigned, LValue>::first);
            LValue row = emitRowCell(guard, holder->second, counterIn64Bits(valueOf(m_loop.counter, m_loop.head)));
            for (ValueID rowName : guard.names)
                name(rowName, row);
            break;
        }
        }
        m_out.clearDeclaredAccesses();
        if (m_generator.m_hasFailed)
            return;
    }
}

void RowLoopEmitter::emitPoll()
{
    if (!m_loop.poll)
        return;
    name(m_loop.poll, nullptr);
    m_generator.generateValue(m_loop.head, m_loop.poll, m_code.at(m_loop.poll), false, { });
    m_out.clearDeclaredAccesses();
}

bool RowLoopEmitter::admitsInt32s() const
{
    if (m_loop.form == RowLoop::Form::Map)
        return false;
    bool someIsRow = false;
    for (size_t place = 0; place < m_body->reads.size(); ++place) {
        if (isHoistedBase(place))
            continue;
        someIsRow = true;
        if (!m_code.at(m_body->reads[place].access).admitsInt32Storage())
            return false;
    }
    return someIsRow;
}

RowLoopEmitter::Base RowLoopEmitter::requireKindAndLength(const ElementRead& read, LValue cell, ArrayStorage kind, LValue length, const Exit& otherKind, const Exit& tooShort)
{
    ValueContext context = m_generator.contextOf(read.block, read.access);
    SetForScope<const OperationContext*> whileAsking(m_generator.m_operation, &context);
    CellPointer list(cell);
    if (m_code.at(read.access).admitsInt32Storage())
        leaveUnless((kind == ArrayStorage::Double ? m_elements.numericListHoldsDoubles(list) : m_elements.numericListHoldsInt32s(list)).value(), otherKind);
    ArrayElements elements = m_elements.elementsOf(list);
    LValue publicLength = length->type() == Machine::Int64 ? m_elements.publicLength(elements).value() : m_elements.publicLengthAsWord(elements).value();
    leaveUnless(m_out.aboveOrEqual(publicLength, length), tooShort);
    return { elements.butterfly.value(), cell };
}

void RowLoopEmitter::checkAccess(BlockID block, ValueID access, LValue cell, ArrayStorage kind, LValue index, unsigned numberOfElements)
{
    if (!m_elements.checksBounds()) [[likely]]
        return;
    ValueContext context = m_generator.contextOf(block, access);
    SetForScope<const OperationContext*> whileChecking(m_generator.m_operation, &context);
    ArrayElements elements = m_elements.elementsOf(m_elements.askedAnew(CellPointer(cell)));
    m_elements.stopUnlessInside(context, m_elements.hasArrayStorage(elements.array, kind));
    m_elements.stopUnlessInside(context, Condition(m_out.below(m_out.add(index, m_out.constInt64(numberOfElements - 1)), m_elements.publicLength(elements).value())));
}

LValue RowLoopEmitter::emitElement(const ElementRead& read, ArrayStorage kind, const Base& base, LValue index, ptrdiff_t offset, const Exit& exit, bool isVector)
{
    ValueContext context = m_generator.contextOf(read.block, read.access);
    SetForScope<const OperationContext*> whileReading(m_generator.m_operation, &context);
    m_out.setOrigin(machineOriginOf(read.access));
    checkAccess(read.block, read.access, base.cell, kind, offset ? m_out.add(index, m_out.constInt64(offset)) : index, isVector ? lanes : 1);
    m_generator.declareAccessesOf(context);
    TypedPointer first = m_elements.elementOfStorage(kind, base.storage, index);
    TypedPointer element(*first.heap(), first.base(), first.offset() + offset * static_cast<ptrdiff_t>(sizeof(double)));
    LValue result = nullptr;
    if (isVector)
        result = m_out.load(element, Machine::Vector128);
    else if (kind == ArrayStorage::Double)
        result = m_out.loadDouble(element);
    else {
        LValue boxed = m_out.load64(element);
        leaveUnless(m_elements.areInt32Elements(boxed).value(), exit);
        result = m_out.intToDouble(m_out.castToInt32(boxed));
    }
    m_out.clearDeclaredAccesses();
    return result;
}

LValue RowLoopEmitter::emitTerm(ValueID value, LValue sum, std::span<const LValue> elements, bool isVector)
{
    value = m_body->numberOf(m_code, value);
    if (value == m_loop.sum)
        return sum;
    VectorOutput vectors(m_out);
    for (size_t place = 0; place < m_body->reads.size(); ++place) {
        if (m_body->reads[place].access == value)
            return elements[place];
    }
    const Operation& operation = m_code.at(value);
    BlockID home = m_code.isConstant(value) ? BlockID() : m_code.blockOf(value);
    if (!home || !isInnerBlock(home)) {
        if (isVector) {
            auto known = std::ranges::find(m_splats, value, &std::pair<ValueID, LValue>::first);
            if (known != m_splats.end())
                return known->second;
        }
        LValue number = valueOf(value, m_loop.innerHead);
        return isVector ? vectors.splat(number) : number;
    }
    LValue left = emitTerm(operation.leftOperand(), sum, elements, isVector);
    LValue right = emitTerm(operation.rightOperand(), sum, elements, isVector);
    m_out.setOrigin(machineOriginOf(value));
    switch (operation.opcode) {
    case Opcode::Add:
        return isVector ? vectors.compute(VectorOutput::Arithmetic::Add, left, right) : m_out.doubleAdd(left, right);
    case Opcode::Sub:
        return isVector ? vectors.compute(VectorOutput::Arithmetic::Sub, left, right) : m_out.doubleSub(left, right);
    case Opcode::Mul:
        return isVector ? vectors.compute(VectorOutput::Arithmetic::Mul, left, right) : m_out.doubleMul(left, right);
    case Opcode::Div:
        return isVector ? vectors.compute(VectorOutput::Arithmetic::Div, left, right) : m_out.doubleDiv(left, right);
    default:
        RELEASE_ASSERT_NOT_REACHED();
    }
}

Vector<LValue, 6> RowLoopEmitter::emitScalarElements(ArrayStorage kind, std::span<const Base> bases, LValue index, unsigned term, LValue column, ptrdiff_t offsetOfColumn, const Exit& exit)
{
    Vector<LValue, 6> elements;
    for (size_t place = 0; place < m_body->reads.size(); ++place) {
        const ElementRead& read = m_body->reads[place];
        ArrayStorage kindOfRead = isHoistedBase(place) ? ArrayStorage::Double : kind;
        elements.append(emitElement(read, kindOfRead, bases[place], read.isColumn ? column : index, read.isColumn ? offsetOfColumn : term, exit));
    }
    return elements;
}

LValue RowLoopEmitter::emitCountedRows(const RowGuard& guard, LValue needed, LValue array)
{
    LBasicBlock check = m_out.newBlock();
    LBasicBlock begins = m_out.newBlock();
    LBasicBlock fails = m_out.newBlock();
    LBasicBlock ends = m_out.newBlock();
    LBasicBlock done = m_out.newBlock();
    LValue position = m_out.phiIn(check, Machine::Int32);
    LValue counted = m_out.phiIn(ends, Machine::Int32);
    LValue result = m_out.phiIn(done, Machine::Int32);
    LValue known = m_out.load32(m_generator.rowCountAddress(guard.count));
    if (needed->type() == Machine::Int64)
        needed = m_out.castToInt32(needed);
    LBasicBlock isKnown = m_out.newBlock();
    m_out.branch(m_out.lessThan(known, needed), normalEdge(begins), normalEdge(isKnown));
    m_out.appendTo(isKnown);
    m_out.upsilon(known, result);
    m_out.jump(normalEdge(done));
    m_out.appendTo(begins);
    leaveUnless(m_elements.hasShape(m_elements.indexingMode(CellPointer(array), arrayStorageTestMask), arrayStorageFormOf(ArrayStorage::Contiguous)).value(), m_front);
    ArrayElements holder = m_elements.elementsOf(CellPointer(array));
    LValue length = m_elements.publicLengthAsWord(holder).value();
    LValue end = m_out.select(m_out.below(length, needed), length, needed);
    LBasicBlock hasSome = m_out.newBlock();
    LBasicBlock hasNone = m_out.newBlock();
    m_out.branch(m_out.lessThan(known, end), normalEdge(hasSome), normalEdge(hasNone));
    m_out.appendTo(hasNone);
    m_out.upsilon(known, counted);
    m_out.jump(normalEdge(ends));
    m_out.appendTo(hasSome);
    m_out.upsilon(known, position);
    m_out.jump(normalEdge(check));

    m_out.appendTo(check);
    LValue row = m_out.load64(m_elements.elementOfStorage(ArrayStorage::Contiguous, holder.butterfly.value(), m_out.zeroExt(position, Machine::Int64)));
    for (ValueID rowName : guard.names)
        name(rowName, row);
    LBasicBlock isPresent = m_out.newBlock();
    m_out.branch(m_out.notZero64(row), normalEdge(isPresent), unlikelyEdge(fails));
    m_out.appendTo(isPresent);
    for (BlockID block : guard.checkBlocks) {
        for (ValueID value : m_code.valuesOf(block)) {
            if (m_generator.opcodeOf(value) == Opcode::CheckProof && !m_code.at(value).isLeftToTestBehind())
                emitCheck(block, value, fails);
        }
        ValueID test = m_generator.testReadByBranchAlone(block, m_code.at(block).terminator);
        LBasicBlock passes = m_out.newBlock();
        name(test, nullptr);
        m_generator.generateBranchCondition(m_contextOfEnd(m_generator, block), test, { normalEdge(passes), unlikelyEdge(fails) });
        m_out.clearDeclaredAccesses();
        if (m_generator.m_hasFailed)
            return known;
        m_out.appendToSuccessor(passes, m_out.forkScope());
    }
    LValue next = m_out.add(position, m_out.int32One);
    LBasicBlock again = m_out.newBlock();
    LBasicBlock all = m_out.newBlock();
    m_out.branch(m_out.lessThan(next, end), normalEdge(again), normalEdge(all));
    m_out.appendTo(again);
    m_out.upsilon(next, position);
    m_out.jump(normalEdge(check));
    m_out.appendTo(all);
    m_out.upsilon(next, counted);
    m_out.jump(normalEdge(ends));
    m_out.appendTo(fails);
    m_out.upsilon(position, counted);
    m_out.jump(normalEdge(ends));
    m_out.appendTo(ends);
    m_out.store32(counted, m_generator.rowCountAddress(guard.count));
    m_out.upsilon(counted, result);
    m_out.jump(normalEdge(done));
    m_out.appendTo(done);
    return result;
}

LValue RowLoopEmitter::emitInnerSum(ArrayStorage kind, std::span<const Base> bases, bool isPair, const Exit& exit)
{
    if (isPair) {
        LValue added = m_firstSum;
        for (unsigned term = 0; term < lanes; ++term)
            added = emitTerm(m_loop.nextSum, added, emitScalarElements(kind, bases, m_out.constInt64(0), term, nullptr, 0, exit).span(), false);
        return added;
    }
    LBasicBlock several = m_out.newBlock();
    LBasicBlock rest = m_out.newBlock();
    LBasicBlock done = m_out.newBlock();
    LValue index = m_out.phiIn(several, Machine::Int64);
    LValue sum = m_out.phiIn(several, Machine::Double);
    LValue indexOfRest = m_out.phiIn(rest, Machine::Int64);
    LValue sumOfRest = m_out.phiIn(rest, Machine::Double);
    LValue result = m_out.phiIn(done, Machine::Double);
    LBasicBlock begins = m_out.newBlock();
    LBasicBlock isShort = m_out.newBlock();
    m_out.branch(m_out.lessThan(m_length, m_out.constInt64(termsOfIteration)), normalEdge(isShort), normalEdge(begins));
    m_out.appendTo(isShort);
    m_out.upsilon(m_out.constInt64(0), indexOfRest);
    m_out.upsilon(m_firstSum, sumOfRest);
    m_out.jump(normalEdge(rest));
    m_out.appendTo(begins);
    m_out.upsilon(m_out.constInt64(0), index);
    m_out.upsilon(m_firstSum, sum);
    m_out.jump(normalEdge(several));

    auto emitTerms = [&](LValue first, unsigned begin, unsigned end, LValue added) {
        for (unsigned term = begin; term < end; ++term)
            added = emitTerm(m_loop.nextSum, added, emitScalarElements(kind, bases, first, term, nullptr, 0, exit).span(), false);
        return added;
    };
    m_out.appendTo(several);
    LValue sumBehind = emitTerms(index, 0, termsOfIteration, sum);
    LValue indexBehind = m_out.add(index, m_out.constInt64(termsOfIteration));
    LBasicBlock again = m_out.newBlock();
    LBasicBlock ended = m_out.newBlock();
    m_out.branch(m_out.lessThanOrEqual(indexBehind, m_out.sub(m_length, m_out.constInt64(termsOfIteration))), normalEdge(again), normalEdge(ended));
    m_out.appendTo(again);
    m_out.upsilon(indexBehind, index);
    m_out.upsilon(sumBehind, sum);
    m_out.jump(normalEdge(several));
    m_out.appendTo(ended);
    m_out.upsilon(indexBehind, indexOfRest);
    m_out.upsilon(sumBehind, sumOfRest);
    m_out.jump(normalEdge(rest));

    m_out.appendTo(rest);
    LValue remaining = m_out.bitAnd(m_lengthAsWord, m_out.constInt32(termsOfIteration - 1));
    LBasicBlock two = m_out.newBlock();
    LBasicBlock notTwo = m_out.newBlock();
    LBasicBlock some = m_out.newBlock();
    LBasicBlock none = m_out.newBlock();
    LBasicBlock three = m_out.newBlock();
    LBasicBlock one = m_out.newBlock();
    auto end = [&](LValue value) {
        m_out.upsilon(value, result);
        m_out.jump(normalEdge(done));
    };
    m_out.branch(m_out.equal(remaining, m_out.constInt32(2)), normalEdge(two), normalEdge(notTwo));
    m_out.appendTo(two);
    end(emitTerms(indexOfRest, 0, 2, sumOfRest));
    m_out.appendTo(notTwo);
    m_out.branch(m_out.equal(remaining, m_out.int32Zero), normalEdge(none), normalEdge(some));
    m_out.appendTo(none);
    end(sumOfRest);
    m_out.appendTo(some);
    LValue sumOfOne = emitTerms(indexOfRest, 0, 1, sumOfRest);
    m_out.branch(m_out.equal(remaining, m_out.int32One), normalEdge(one), normalEdge(three));
    m_out.appendTo(one);
    end(sumOfOne);
    m_out.appendTo(three);
    end(emitTerms(indexOfRest, 1, 3, sumOfOne));
    m_out.appendTo(done);
    return result;
}

Vector<LValue, 2> RowLoopEmitter::emitNumbers(std::span<const Base> bases, LValue index, unsigned offset, bool isVector, const Exit& exit)
{
    Vector<LValue, 6> elements;
    for (size_t place = 0; place < m_body->reads.size(); ++place)
        elements.append(emitElement(m_body->reads[place], ArrayStorage::Double, bases[place], index, offset, exit, isVector));
    Vector<LValue, 2> numbers;
    for (const ElementStore& store : m_body->stores)
        numbers.append(emitTerm(store.number, nullptr, elements.span(), isVector));
    return numbers;
}

void RowLoopEmitter::emitStores(std::span<const LValue> numbers, std::span<const Base> bases, LValue index, unsigned offset, bool isVector)
{
    for (size_t place = 0; place < m_body->stores.size(); ++place) {
        const ElementStore& store = m_body->stores[place];
        ValueContext context = m_generator.contextOf(store.block, store.access);
        SetForScope<const OperationContext*> whileStoring(m_generator.m_operation, &context);
        m_out.setOrigin(machineOriginOf(store.access));
        checkAccess(store.block, store.access, bases[place].cell, ArrayStorage::Double, offset ? m_out.add(index, m_out.constInt64(offset)) : index, isVector ? lanes : 1);
        m_generator.declareAccessesOf(context);
        TypedPointer first = m_elements.elementOfStorage(ArrayStorage::Double, bases[place].storage, index);
        TypedPointer element(*first.heap(), first.base(), first.offset() + offset * static_cast<ptrdiff_t>(sizeof(double)));
        if (isVector)
            m_out.store(numbers[place], element);
        else
            m_out.storeDouble(numbers[place], element);
        m_out.clearDeclaredAccesses();
    }
}

void RowLoopEmitter::addSplats(ValueID value)
{
    value = m_body->numberOf(m_code, value);
    if (value == m_loop.sum)
        return;
    BlockID home = m_code.isConstant(value) ? BlockID() : m_code.blockOf(value);
    if (home && isInnerBlock(home)) {
        if (std::ranges::contains(m_body->reads, value, &ElementRead::access))
            return;
        addSplats(m_code.at(value).leftOperand());
        addSplats(m_code.at(value).rightOperand());
        return;
    }
    if (!std::ranges::contains(m_splats, value, &std::pair<ValueID, LValue>::first))
        m_splats.append({ value, VectorOutput(m_out).splat(valueOf(value, m_loop.innerHead)) });
}

void RowLoopEmitter::emitInnerMap(std::span<const Base> reads, std::span<const Base> stores, bool isPair, const Exit& exit)
{
    VectorOutput vectors(m_out);
    LValue zero = m_out.constInt64(0);
    auto sumOfLanes = [&](LValue sum) { return m_out.doubleAdd(vectors.lane(sum, 0), vectors.lane(sum, 1)); };
    auto sumOf = [&](std::span<const LValue> numbers) {
        LValue sum = numbers[0];
        for (size_t place = 1; place < numbers.size(); ++place)
            sum = vectors.compute(VectorOutput::Arithmetic::Add, sum, numbers[place]);
        return sum;
    };
    if (isPair) {
        Vector<LValue, 2> numbers = emitNumbers(reads, zero, 0, true, exit);
        m_out.setOrigin(Machine::Origin());
        LValue sum = sumOfLanes(sumOf(numbers.span()));
        leaveUnless(m_out.doubleEqual(sum, sum), exit);
        emitStores(numbers.span(), stores, zero, 0, true);
        m_out.setOrigin(Machine::Origin());
        return;
    }

    static constexpr unsigned pairsOfIteration = 2;
    static constexpr int64_t numbersOfIteration = pairsOfIteration * lanes;
    LBasicBlock isFour = m_out.newBlock();
    LBasicBlock isOther = m_out.newBlock();
    LBasicBlock done = m_out.newBlock();
    m_out.branch(m_out.equal(m_lengthAsWord, m_out.constInt32(numbersOfIteration)), normalEdge(isFour), normalEdge(isOther));
    m_out.appendTo(isFour);
    {
        Vector<LValue, 2> first = emitNumbers(reads, zero, 0, true, exit);
        Vector<LValue, 2> second = emitNumbers(reads, zero, lanes, true, exit);
        m_out.setOrigin(Machine::Origin());
        LValue sum = sumOfLanes(vectors.compute(VectorOutput::Arithmetic::Add, sumOf(first.span()), sumOf(second.span())));
        leaveUnless(m_out.doubleEqual(sum, sum), exit);
        emitStores(first.span(), stores, zero, 0, true);
        emitStores(second.span(), stores, zero, lanes, true);
        m_out.setOrigin(Machine::Origin());
        m_out.jump(normalEdge(done));
    }

    m_out.appendTo(isOther);
    LValue zeros = vectors.splat(m_out.constDouble(0));
    LValue lastOfSeveral = m_out.sub(m_length, m_out.constInt64(numbersOfIteration));
    auto emitLoop = [&](bool isStoring) {
        LBasicBlock several = m_out.newBlock();
        LBasicBlock rest = m_out.newBlock();
        LBasicBlock single = m_out.newBlock();
        LBasicBlock ended = m_out.newBlock();
        LBasicBlock begins = m_out.newBlock();
        LBasicBlock isShort = m_out.newBlock();
        LValue index = m_out.phiIn(several, Machine::Int64);
        LValue sum = isStoring ? nullptr : m_out.phiIn(several, Machine::Vector128);
        LValue indexOfRest = m_out.phiIn(rest, Machine::Int64);
        LValue sumOfRest = isStoring ? nullptr : m_out.phiIn(rest, Machine::Vector128);
        LValue indexOfSingle = m_out.phiIn(single, Machine::Int64);
        LValue sumOfSingles = isStoring ? nullptr : m_out.phiIn(single, Machine::Double);
        LValue result = isStoring ? nullptr : m_out.phiIn(ended, Machine::Double);
        auto pass = [&](LValue passedIndex, LValue passedSum, LValue toIndex, LValue toSum, LBasicBlock to) {
            m_out.upsilon(passedIndex, toIndex);
            if (!isStoring)
                m_out.upsilon(passedSum, toSum);
            m_out.jump(normalEdge(to));
        };
        m_out.branch(m_out.lessThan(lastOfSeveral, zero), normalEdge(isShort), normalEdge(begins));
        m_out.appendTo(isShort);
        pass(zero, zeros, indexOfRest, sumOfRest, rest);
        m_out.appendTo(begins);
        pass(zero, zeros, index, sum, several);
        m_out.appendTo(several);
        LValue added = sum;
        for (unsigned pair = 0; pair < pairsOfIteration; ++pair) {
            Vector<LValue, 2> numbers = emitNumbers(reads, index, pair * lanes, true, exit);
            if (isStoring)
                emitStores(numbers.span(), stores, index, pair * lanes, true);
            else
                added = vectors.compute(VectorOutput::Arithmetic::Add, added, sumOf(numbers.span()));
        }
        m_out.setOrigin(Machine::Origin());
        LValue next = m_out.add(index, m_out.constInt64(numbersOfIteration));
        LBasicBlock again = m_out.newBlock();
        LBasicBlock continues = m_out.newBlock();
        m_out.branch(m_out.lessThanOrEqual(next, lastOfSeveral), normalEdge(again), normalEdge(continues));
        m_out.appendTo(again);
        pass(next, added, index, sum, several);
        m_out.appendTo(continues);
        pass(next, added, indexOfRest, sumOfRest, rest);

        m_out.appendTo(rest);
        LValue sumOfSeveral = isStoring ? nullptr : sumOfLanes(sumOfRest);
        LBasicBlock hasSingle = m_out.newBlock();
        LBasicBlock hasNone = m_out.newBlock();
        m_out.branch(m_out.lessThan(indexOfRest, m_length), normalEdge(hasSingle), normalEdge(hasNone));
        m_out.appendTo(hasNone);
        if (!isStoring)
            m_out.upsilon(sumOfSeveral, result);
        m_out.jump(normalEdge(ended));
        m_out.appendTo(hasSingle);
        pass(indexOfRest, sumOfSeveral, indexOfSingle, sumOfSingles, single);
        m_out.appendTo(single);
        Vector<LValue, 2> last = emitNumbers(reads, indexOfSingle, 0, false, exit);
        LValue addedSingle = sumOfSingles;
        if (isStoring)
            emitStores(last.span(), stores, indexOfSingle, 0, false);
        else {
            for (LValue number : last)
                addedSingle = m_out.doubleAdd(addedSingle, number);
        }
        m_out.setOrigin(Machine::Origin());
        LValue nextSingle = m_out.add(indexOfSingle, m_out.constInt64(1));
        LBasicBlock anotherSingle = m_out.newBlock();
        LBasicBlock noSingle = m_out.newBlock();
        m_out.branch(m_out.lessThan(nextSingle, m_length), normalEdge(anotherSingle), normalEdge(noSingle));
        m_out.appendTo(anotherSingle);
        pass(nextSingle, addedSingle, indexOfSingle, sumOfSingles, single);
        m_out.appendTo(noSingle);
        if (!isStoring)
            m_out.upsilon(addedSingle, result);
        m_out.jump(normalEdge(ended));
        m_out.appendTo(ended);
        return result;
    };
    LValue sum = emitLoop(false);
    leaveUnless(m_out.doubleEqual(sum, sum), exit);
    emitLoop(true);
    m_out.jump(normalEdge(done));
    m_out.appendTo(done);
}

void RowLoopEmitter::emitInnerMapKept(std::span<const Base> reads, std::span<const Base> stores, const Exit& exit)
{
    const ElementStore& store = m_body->stores[0];
    LBasicBlock numbers = m_out.newBlock();
    LValue index = m_out.phiIn(numbers, Machine::Int64);
    LValue sum = m_out.phiIn(numbers, Machine::Double);
    auto keptNumber = [&](LValue place) { return m_out.baseIndex(m_generator.heaps().frameSlots, m_out.slotBase(m_keptNumbers), place, ScaleEight); };
    m_out.upsilon(m_out.constInt64(0), index);
    m_out.upsilon(m_out.constDouble(0), sum);
    m_out.jump(normalEdge(numbers));

    m_out.appendTo(numbers);
    name(m_loop.innerCounter, countsWide() ? index : m_out.castToInt32(index));
    LValue added = sum;
    for (size_t place = 0; place < m_body->reads.size(); ++place) {
        const ElementRead& read = m_body->reads[place];
        LValue element = emitElement(read, ArrayStorage::Double, reads[place], index, 0, exit);
        name(read.access, element);
        if (m_body->checkedReads.contains(read.access))
            added = m_out.doubleAdd(added, element);
    }
    emitSteps(m_body->operations.span(), exit);
    if (m_generator.m_hasFailed)
        return;
    m_out.setOrigin(Machine::Origin());
    LValue number = valueOf(store.number, store.block);
    m_out.storeDouble(number, keptNumber(index));
    added = m_out.doubleAdd(added, number);
    LValue next = m_out.add(index, m_out.constInt64(1));
    LBasicBlock again = m_out.newBlock();
    LBasicBlock ended = m_out.newBlock();
    m_out.branch(m_out.lessThan(next, m_length), normalEdge(again), normalEdge(ended));
    m_out.appendTo(again);
    m_out.upsilon(next, index);
    m_out.upsilon(added, sum);
    m_out.jump(normalEdge(numbers));
    m_out.appendTo(ended);
    leaveUnless(m_out.doubleEqual(added, added), exit);

    LBasicBlock copies = m_out.newBlock();
    LValue copied = m_out.phiIn(copies, Machine::Int64);
    m_out.upsilon(m_out.constInt64(0), copied);
    m_out.jump(normalEdge(copies));
    m_out.appendTo(copies);
    LValue kept = m_out.loadDouble(keptNumber(copied));
    emitStores(std::span(&kept, 1), stores, copied, 0, false);
    m_out.setOrigin(Machine::Origin());
    LValue behind = m_out.add(copied, m_out.constInt64(1));
    LBasicBlock another = m_out.newBlock();
    LBasicBlock done = m_out.newBlock();
    m_out.branch(m_out.lessThan(behind, m_length), normalEdge(another), normalEdge(done));
    m_out.appendTo(another);
    m_out.upsilon(behind, copied);
    m_out.jump(normalEdge(copies));
    m_out.appendTo(done);
}

void RowLoopEmitter::emitNextIteration(LBasicBlock entry, LValue counter, LValue next)
{
    m_out.setOrigin(Machine::Origin());
    if (!m_limit) {
        m_out.upsilon(next, counter);
        m_out.jump(normalEdge(entry));
        return;
    }
    LBasicBlock again = m_out.newBlock();
    LBasicBlock ended = m_out.newBlock();
    m_out.branch(m_out.lessThan(next, m_limit), normalEdge(again), normalEdge(ended));
    m_out.appendTo(again);
    m_out.upsilon(next, counter);
    m_out.jump(normalEdge(entry));
    m_out.appendTo(ended);
    if (m_columnEnd)
        m_out.jump(normalEdge(m_columnEnd));
    else
        leave(exitTo(m_written, next));
}

void RowLoopEmitter::emitRows(ArrayStorage kind, LBasicBlock entry, LValue counter, bool isPair, const Exit& otherKind)
{
    Exit written = exitTo(m_written, counter);
    m_out.appendTo(entry);
    m_out.setOrigin(Machine::Origin());
    emitPoll();
    name(m_loop.counter, counter);
    emitSteps(m_loop.stepsBefore.span(), written);
    if (m_generator.m_hasFailed)
        return;
    m_out.setOrigin(Machine::Origin());
    Vector<Base, 6> bases = m_bases;
    Vector<std::pair<LValue, Base>, 6> known;
    for (size_t place = 0; place < m_body->reads.size(); ++place) {
        if (isHoistedBase(place))
            continue;
        const ElementRead& read = m_body->reads[place];
        LValue cell = valueOf(read.list, m_loop.innerHead);
        size_t earlier = known.findIf([&](const auto& other) { return other.first == cell; });
        bases[place] = earlier != notFound ? known[earlier].second : requireKindAndLength(read, cell, kind, m_lengthAsWord, exitTo(otherKind, counter), written);
        known.append({ cell, bases[place] });
    }
    if (m_loop.form == RowLoop::Form::Map) {
        m_splats.shrink(0);
        for (size_t place = 0; place < m_body->stores.size() && m_body->isVector; ++place)
            addSplats(m_body->stores[place].number);
        Vector<Base, 2> stores = m_basesOfStores;
        for (size_t place = 0; place < m_body->stores.size(); ++place) {
            if (stores[place].cell)
                continue;
            LValue cell = valueOf(m_body->stores[place].list, m_loop.innerHead);
            size_t earlier = known.findIf([&](const auto& other) { return other.first == cell; });
            if (earlier != notFound) {
                stores[place] = known[earlier].second;
                continue;
            }
            ArrayElements elements = m_elements.elementsOf(CellPointer(cell));
            leaveUnless(m_out.aboveOrEqual(m_elements.publicLengthAsWord(elements).value(), m_lengthAsWord), written);
            stores[place] = { elements.butterfly.value(), cell };
        }
        if (m_body->isVector)
            emitInnerMap(bases.span(), stores.span(), isPair, written);
        else {
            emitInnerMapKept(bases.span(), stores.span(), written);
            if (m_generator.m_hasFailed)
                return;
        }
    } else {
        emitSteps(m_loop.stepsWithSum.span(), written);
        if (m_generator.m_hasFailed)
            return;
        name(m_loop.sum, emitInnerSum(kind, bases.span(), isPair, written));
        emitSteps(m_loop.stepsAfter.span(), written);
        if (m_generator.m_hasFailed)
            return;
    }
    emitNextIteration(entry, counter, m_out.add(counter, m_out.constantOfType(counter->type(), 1)));
}

void RowLoopEmitter::emitColumns(ArrayStorage kind, LBasicBlock entry, LValue counter, const Exit& otherKind)
{
    const RowGuard& guard = m_generator.m_rows->guards[*m_loop.innerGuard];
    auto holder = std::ranges::find(m_storagesOfHolders, *m_loop.innerGuard, &std::pair<unsigned, LValue>::first);
    VectorOutput vectors(m_out);
    bool isVector = kind == ArrayStorage::Double;
    static constexpr std::array<int32_t, 3> widthsOfDoubles { 8, 2, 1 };
    static constexpr std::array<int32_t, 2> widthsOfInt32s { 2, 1 };
    std::span<const int32_t> widths = isVector ? std::span<const int32_t>(widthsOfDoubles) : std::span<const int32_t>(widthsOfInt32s);
    Exit written = exitTo(m_written, counter);
    LType type = counter->type();
    m_out.appendTo(entry);
    m_out.setOrigin(Machine::Origin());
    emitPoll();
    LBasicBlock stores = m_out.newBlock();
    LValue stored = m_out.phiIn(stores, type);
    LValue place = m_out.phiIn(stores, Machine::Int64);
    LValue end = m_out.phiIn(stores, type);
    LValue remaining = m_out.sub(m_limit, counter);
    LValue distance = m_column ? m_out.sub(m_out.sub(m_column, counter), m_out.constantOfType(type, 1)) : nullptr;
    LValue first = counterIn64Bits(counter);
    for (int32_t width : widths) {
        LBasicBlock isWide = m_out.newBlock();
        LBasicBlock isNarrow = width > 1 ? m_out.newBlock() : nullptr;
        if (width > 1) {
            LBasicBlock fits = m_out.newBlock();
            m_out.branch(m_out.lessThan(remaining, m_out.constantOfType(type, width)), normalEdge(isNarrow), normalEdge(fits));
            m_out.appendTo(fits);
            if (distance)
                m_out.branch(m_out.below(distance, m_out.constantOfType(type, width - 1)), normalEdge(isNarrow), normalEdge(isWide));
            else
                m_out.jump(normalEdge(isWide));
        } else
            m_out.jump(normalEdge(isWide));
        m_out.appendTo(isWide);
        bool inVectors = isVector && width > 1;
        unsigned numberOfSums = inVectors ? width / lanes : width;
        LType typeOfSums = inVectors ? Machine::Vector128 : Machine::Double;
        LBasicBlock terms = m_out.newBlock();
        LValue index = m_out.phiIn(terms, Machine::Int64);
        Vector<LValue, 4> sums;
        LValue firstSum = inVectors ? vectors.splat(m_firstSum) : m_firstSum;
        for (unsigned sum = 0; sum < numberOfSums; ++sum) {
            sums.append(m_out.phiIn(terms, typeOfSums));
            m_out.upsilon(firstSum, sums.last());
        }
        LValue endOfColumns = m_out.add(counter, m_out.constantOfType(type, width));
        m_out.upsilon(m_out.constInt64(0), index);
        m_out.jump(normalEdge(terms));

        m_out.appendTo(terms);
        LValue cell = emitRowCell(guard, holder->second, index);
        Vector<Base, 6> bases = m_bases;
        size_t firstOfColumn = m_body->reads.findIf([](const ElementRead& read) { return read.isColumn; });
        Base row = requireKindAndLength(m_body->reads[firstOfColumn], cell, kind, endOfColumns, exitTo(otherKind, counter), written);
        for (size_t read = 0; read < m_body->reads.size(); ++read) {
            if (m_body->reads[read].isColumn)
                bases[read] = row;
        }
        Vector<LValue, 4> next;
        Vector<LValue, 6> shared;
        for (size_t read = 0; read < m_body->reads.size(); ++read) {
            LValue number = nullptr;
            if (!m_body->reads[read].isColumn) {
                number = emitElement(m_body->reads[read], ArrayStorage::Double, bases[read], index, 0, written);
                if (inVectors)
                    number = vectors.splat(number);
            }
            shared.append(number);
        }
        for (unsigned sum = 0; sum < numberOfSums; ++sum) {
            Vector<LValue, 6> elements;
            for (size_t read = 0; read < m_body->reads.size(); ++read)
                elements.append(shared[read] ? shared[read] : emitElement(m_body->reads[read], kind, bases[read], first, sum * (inVectors ? lanes : 1), written, inVectors));
            next.append(emitTerm(m_loop.nextSum, sums[sum], elements.span(), inVectors));
        }
        m_out.setOrigin(Machine::Origin());
        LValue indexBehind = m_out.add(index, m_out.constInt64(1));
        LBasicBlock again = m_out.newBlock();
        LBasicBlock ended = m_out.newBlock();
        m_out.branch(m_out.lessThan(indexBehind, m_length), normalEdge(again), normalEdge(ended));
        m_out.appendTo(again);
        for (unsigned sum = 0; sum < numberOfSums; ++sum)
            m_out.upsilon(next[sum], sums[sum]);
        m_out.upsilon(indexBehind, index);
        m_out.jump(normalEdge(terms));
        m_out.appendTo(ended);
        for (unsigned sum = 0; sum < numberOfSums; ++sum)
            m_out.store(next[sum], m_out.address(m_generator.heaps().frameSlots, m_out.slotBase(m_sums), sum * (inVectors ? lanes : 1) * sizeof(double)));
        m_out.upsilon(counter, stored);
        m_out.upsilon(m_out.constInt64(0), place);
        m_out.upsilon(endOfColumns, end);
        m_out.jump(normalEdge(stores));
        if (isNarrow)
            m_out.appendTo(isNarrow);
    }

    m_out.appendTo(stores);
    Exit writtenAtStore = exitTo(m_written, stored);
    name(m_loop.counter, stored);
    emitSteps(m_loop.stepsBefore.span(), writtenAtStore);
    emitSteps(m_loop.stepsWithSum.span(), writtenAtStore);
    if (m_generator.m_hasFailed)
        return;
    name(m_loop.sum, m_out.loadDouble(m_out.baseIndex(m_generator.heaps().frameSlots, m_out.slotBase(m_sums), place, ScaleEight)));
    emitSteps(m_loop.stepsAfter.span(), writtenAtStore);
    if (m_generator.m_hasFailed)
        return;
    m_out.setOrigin(Machine::Origin());
    LValue next = m_out.add(stored, m_out.constantOfType(type, 1));
    LBasicBlock again = m_out.newBlock();
    LBasicBlock hasStored = m_out.newBlock();
    m_out.branch(m_out.lessThan(next, end), normalEdge(again), normalEdge(hasStored));
    m_out.appendTo(again);
    m_out.upsilon(next, stored);
    m_out.upsilon(m_out.add(place, m_out.constInt64(1)), place);
    m_out.upsilon(end, end);
    m_out.jump(normalEdge(stores));
    m_out.appendTo(hasStored);
    emitNextIteration(entry, counter, next);
}

bool RowLoopEmitter::isNamedInRows(ValueID list) const
{
    return std::ranges::any_of(m_loop.stepsBefore, [&](const Step& step) {
        return step.value == list || (step.kind == Step::Kind::Row && m_generator.m_rows->guards[step.guard].names.contains(list));
    });
}

void RowLoopEmitter::emitHoistedBases()
{
    m_bases.shrink(0);
    m_basesOfStores.shrink(0);
    for (const ElementRead& read : m_body->reads) {
        Base base;
        if (!read.isColumn && !isNamedInRows(read.list))
            base = requireKindAndLength(read, valueOf(read.list, m_loop.innerHead), ArrayStorage::Double, m_lengthAsWord, m_front, m_front);
        m_bases.append(base);
    }
    for (const ElementStore& store : m_body->stores) {
        Base base;
        if (!isNamedInRows(store.list)) {
            LValue cell = valueOf(store.list, m_loop.innerHead);
            ArrayElements elements = m_elements.elementsOf(CellPointer(cell));
            leaveUnless(m_out.aboveOrEqual(m_elements.publicLengthAsWord(elements).value(), m_lengthAsWord), m_front);
            base = { elements.butterfly.value(), cell };
        }
        m_basesOfStores.append(base);
    }
}

void RowLoopEmitter::emitHolders(std::span<const Step> steps)
{
    for (const Step& step : steps) {
        if (step.kind != Step::Kind::Row)
            continue;
        const RowGuard& guard = m_generator.m_rows->guards[step.guard];
        LValue array = valueOf(guard.array, m_loop.head);
        if (m_isNested)
            emitCountedArray(guard, array);
        LValue counted = emitCountedRows(guard, m_limit, array);
        if (m_first->type() == Machine::Int64)
            counted = m_out.zeroExt(counted, Machine::Int64);
        m_limit = m_out.select(m_out.lessThan(counted, m_limit), counted, m_limit);
        m_storagesOfHolders.append({ step.guard, m_elements.elementsOf(CellPointer(array)).butterfly.value() });
    }
}

void RowLoopEmitter::emitCountedArray(const RowGuard& guard, LValue array)
{
    LBasicBlock isOtherArray = m_out.newBlock();
    LBasicBlock isSameArray = m_out.newBlock();
    m_out.branch(m_out.equal(m_out.load64(m_generator.rowCountAddress(guard.count, CodeGenerator::RowCount::offsetOfArray)), array), normalEdge(isSameArray), normalEdge(isOtherArray));
    m_out.appendTo(isOtherArray);
    m_out.store64(array, m_generator.rowCountAddress(guard.count, CodeGenerator::RowCount::offsetOfArray));
    m_out.store32(m_out.int32Zero, m_generator.rowCountAddress(guard.count));
    m_out.jump(normalEdge(isSameArray));
    m_out.appendTo(isSameArray);
}

void RowLoopEmitter::emitColumnHolder()
{
    const RowGuard& guard = m_generator.m_rows->guards[*m_loop.innerGuard];
    LValue array = valueOf(guard.array, m_loop.innerHead);
    emitCountedArray(guard, array);
    leaveUnless(m_out.lessThanOrEqual(m_lengthAsWord, emitCountedRows(guard, m_lengthAsWord, array)), m_front);
    m_storagesOfHolders.append({ *m_loop.innerGuard, m_elements.elementsOf(CellPointer(array)).butterfly.value() });
    LType type = m_first->type();
    const Operation& store = m_code.at(m_loop.store);
    name(m_loop.counter, m_first);
    emitSteps(m_loop.stepsBefore.span(), m_front);
    emitSteps(m_loop.stepsWithSum.span(), m_front);
    if (m_generator.m_hasFailed)
        return;
    m_out.setOrigin(Machine::Origin());
    if (m_loop.storesAtCounter) {
        LValue stored = valueOf(store.arrayOperand(), m_loop.innerHead);
        for (const ElementRead& read : m_body->reads) {
            if (!read.isColumn)
                leaveUnless(m_out.notEqual(valueOf(read.list, m_loop.innerHead), stored), m_front);
        }
    } else {
        LValue column = valueOf(store.positionOperand(), m_loop.head);
        m_column = column->type() == type ? column : type == Machine::Int32 ? m_out.castToInt32(column) : m_out.signExt32To64(column);
    }
    m_sums = m_generator.m_proc.addStackSlot(8 * sizeof(double));
}

void RowLoopEmitter::emitSums()
{
    LType type = m_first->type();
    bool readsColumns = m_loop.form == RowLoop::Form::ColumnSum;
    LBasicBlock doubles = m_out.newBlock();
    LBasicBlock int32s = admitsInt32s() ? m_out.newBlock() : nullptr;
    LValue counterOfDoubles = m_out.phiIn(doubles, type);
    LValue counterOfInt32s = int32s ? m_out.phiIn(int32s, type) : nullptr;
    m_out.upsilon(m_first, counterOfDoubles);
    m_out.jump(normalEdge(doubles));
    auto emitKind = [&](ArrayStorage kind, LBasicBlock entry, LValue counter, const Exit& otherKind) {
        if (readsColumns)
            emitColumns(kind, entry, counter, otherKind);
        else {
            m_out.appendTo(entry);
            emitRowsByLength(kind, counter, otherKind);
        }
    };
    emitKind(ArrayStorage::Double, doubles, counterOfDoubles, int32s ? Exit { int32s, counterOfInt32s, nullptr } : m_written);
    if (int32s && !m_generator.m_hasFailed)
        emitKind(ArrayStorage::Int32, int32s, counterOfInt32s, m_written);
}

void RowLoopEmitter::emitRowsByLength(ArrayStorage kind, LValue counter, const Exit& otherKind)
{
    LType type = counter->type();
    LBasicBlock others = m_out.newBlock();
    LValue counterOfOthers = m_out.phiIn(others, type);
    if (!m_body->isVector) {
        m_out.upsilon(counter, counterOfOthers);
        m_out.jump(normalEdge(others));
        emitRows(kind, others, counterOfOthers, false, otherKind);
        return;
    }
    LBasicBlock pairs = m_out.newBlock();
    LBasicBlock isPair = m_out.newBlock();
    LBasicBlock isOther = m_out.newBlock();
    LValue counterOfPairs = m_out.phiIn(pairs, type);
    m_out.branch(m_out.equal(m_lengthAsWord, m_out.constInt32(lanes)), normalEdge(isPair), normalEdge(isOther));
    m_out.appendTo(isPair);
    m_out.upsilon(counter, counterOfPairs);
    m_out.jump(normalEdge(pairs));
    m_out.appendTo(isOther);
    m_out.upsilon(counter, counterOfOthers);
    m_out.jump(normalEdge(others));
    emitRows(kind, pairs, counterOfPairs, true, otherKind);
    if (!m_generator.m_hasFailed)
        emitRows(kind, others, counterOfOthers, false, otherKind);
}

void RowLoopEmitter::emitBodies()
{
    struct Entry {
        LBasicBlock block { nullptr };
        size_t place { 0 };
    };
    Vector<Entry, 16> entries;
    entries.grow(m_loop.bodies.size());
    auto isSame = [](const Step& first, const Step& second) {
        return first.kind == second.kind && first.value == second.value && first.expected == second.expected;
    };
    for (size_t index = 0; index < m_loop.bodies.size(); ++index) {
        const Body& body = m_loop.bodies[index];
        if (index) {
            if (!entries[index].block)
                continue;
            m_out.appendTo(entries[index].block);
        }
        for (size_t place = entries[index].place; place < body.decisions.size(); ++place) {
            const Step& step = body.decisions[place];
            if (step.kind == Step::Kind::Value || step.kind == Step::Kind::Check) {
                emitSteps(std::span(&step, 1), m_front);
                if (m_generator.m_hasFailed)
                    return;
                continue;
            }
            size_t other = notFound;
            for (size_t later = index + 1; later < m_loop.bodies.size() && other == notFound; ++later) {
                const auto& decisions = m_loop.bodies[later].decisions;
                bool sharesPrefix = decisions.size() > place && !entries[later].block && decisions[place].value == step.value && decisions[place].kind == step.kind && decisions[place].expected != step.expected;
                for (size_t before = 0; before < place && sharesPrefix; ++before)
                    sharesPrefix = isSame(decisions[before], body.decisions[before]);
                if (sharesPrefix)
                    other = later;
            }
            if (other == notFound) {
                emitSteps(std::span(&step, 1), m_front);
                if (m_generator.m_hasFailed)
                    return;
                continue;
            }
            LBasicBlock holds = m_out.newBlock();
            entries[other] = { m_out.newBlock(), place + 1 };
            BranchTargets targets { normalEdge(holds), normalEdge(entries[other].block) };
            if (!step.expected)
                targets = targets.swapped();
            if (step.kind == Step::Kind::OwnTest) {
                name(step.value, nullptr);
                m_generator.generateBranchCondition(m_contextOfEnd(m_generator, step.block), step.value, targets);
            } else
                m_out.branch(valueOf(step.value, step.block), targets.taken, targets.notTaken);
            m_out.clearDeclaredAccesses();
            if (m_generator.m_hasFailed)
                return;
            m_out.appendTo(holds);
        }
        m_body = &body;
        m_out.setOrigin(Machine::Origin());
        emitBody();
        if (m_generator.m_hasFailed)
            return;
    }
}

void RowLoopEmitter::emitBody()
{
    if (m_loop.form == RowLoop::Form::Gather) {
        emitGather();
        return;
    }
    if (!m_body->isVector) {
        leaveUnless(m_out.lessThanOrEqual(m_lengthAsWord, m_out.constInt32(mostNumbersKept)), m_front);
        if (!m_keptNumbers)
            m_keptNumbers = m_generator.m_proc.addStackSlot(mostNumbersKept * sizeof(double));
    }
    emitHoistedBases();
    emitRowsByLength(ArrayStorage::Double, m_first, m_written);
}

void RowLoopEmitter::emitGather()
{
    const RowGuard& guard = m_generator.m_rows->guards[*m_loop.innerGuard];
    const ElementStore& store = m_body->stores[0];
    LValue holder = m_elements.elementsOf(CellPointer(valueOf(guard.array, m_loop.head))).butterfly.value();
    LValue cellOfStore = valueOf(store.list, m_loop.head);
    ArrayElements elementsOfStore = m_elements.elementsOf(CellPointer(cellOfStore));
    LValue room = m_elements.publicLengthAsWord(elementsOfStore).value();
    LValue limit = m_out.select(m_out.below(room, m_limit), room, m_limit);
    leaveUnless(m_out.lessThan(m_first, limit), m_front);
    Base baseOfStore { elementsOfStore.butterfly.value(), cellOfStore };
    Vector<Base, 6> bases;
    Vector<LValue, 6> columns;
    for (const ElementRead& read : m_body->reads) {
        LValue column = nullptr;
        Base base;
        if (read.isColumn) {
            column = valueOf(m_code.at(read.access).positionOperand(), m_loop.head);
            if (column->type() == Machine::Int32)
                column = m_out.zeroExt(column, Machine::Int64);
        } else
            base = requireKindAndLength(read, valueOf(read.list, m_loop.head), ArrayStorage::Double, limit, m_front, m_front);
        columns.append(column);
        bases.append(base);
    }
    LBasicBlock iteration = m_out.newBlock();
    LValue counter = m_out.phiIn(iteration, Machine::Int32);
    m_out.upsilon(m_first, counter);
    m_out.jump(normalEdge(iteration));
    m_out.appendTo(iteration);
    m_out.setOrigin(Machine::Origin());
    emitPoll();
    Exit written = exitTo(m_written, counter);
    for (auto [check, offset] : m_body->checksOfCounter) {
        LBasicBlock fails = m_out.newBlock();
        m_exits.append({ fails, written });
        emitCheck(m_code.blockOf(check), check, fails, offset ? m_out.add(counter, offset) : counter);
    }
    LValue index = m_out.zeroExt(counter, Machine::Int64);
    LValue cell = emitRowCell(guard, holder, index);
    Vector<LValue, 6> elements;
    LValue checked = nullptr;
    for (size_t place = 0; place < m_body->reads.size(); ++place) {
        const ElementRead& read = m_body->reads[place];
        if (read.isColumn) {
            ValueContext context = m_generator.contextOf(read.block, read.access);
            SetForScope<const OperationContext*> whileAsking(m_generator.m_operation, &context);
            CellPointer row(cell);
            if (m_code.at(read.access).admitsInt32Storage())
                leaveUnless(m_elements.numericListHoldsDoubles(row).value(), written);
            ArrayElements elementsOfRow = m_elements.elementsOf(row);
            leaveUnless(m_out.below(columns[place], m_elements.publicLength(elementsOfRow).value()), written);
            bases[place] = { elementsOfRow.butterfly.value(), cell };
        }
        LValue element = emitElement(read, ArrayStorage::Double, bases[place], read.isColumn ? columns[place] : index, 0, written);
        elements.append(element);
        if (m_body->checkedReads.contains(read.access) && !m_body->stores.isEmpty() && store.number != read.access)
            checked = checked ? m_out.doubleAdd(checked, element) : element;
    }
    LValue number = emitTerm(store.number, nullptr, elements.span(), false);
    if (checked)
        leaveUnless(m_out.doubleEqual(checked, checked), written);
    leaveUnless(m_out.doubleEqual(number, number), written);
    emitStores(std::span(&number, 1), std::span(&baseOfStore, 1), index, 0, false);
    m_out.setOrigin(Machine::Origin());
    LValue next = m_out.add(counter, m_out.int32One);
    LBasicBlock again = m_out.newBlock();
    LBasicBlock ended = m_out.newBlock();
    m_out.branch(m_out.lessThan(next, limit), normalEdge(again), normalEdge(ended));
    m_out.appendTo(again);
    m_out.upsilon(next, counter);
    m_out.jump(normalEdge(iteration));
    m_out.appendTo(ended);
    leave(exitTo(m_written, next));
}

std::pair<LValue, LValue> RowLoopEmitter::emitRange(LValue holder, LValue count)
{
    LBasicBlock rows = m_out.newBlock();
    LValue index = m_out.phiIn(rows, Machine::Int64);
    LValue lowest = m_out.phiIn(rows, Machine::Int64);
    LValue highest = m_out.phiIn(rows, Machine::Int64);
    LValue first = m_out.load64(m_elements.elementOfStorage(ArrayStorage::Contiguous, holder, m_out.constInt64(0)));
    m_out.upsilon(m_out.constInt64(0), index);
    m_out.upsilon(first, lowest);
    m_out.upsilon(first, highest);
    m_out.jump(normalEdge(rows));
    m_out.appendTo(rows);
    LValue row = m_out.load64(m_elements.elementOfStorage(ArrayStorage::Contiguous, holder, index));
    LValue lower = m_out.select(m_out.below(row, lowest), row, lowest);
    LValue higher = m_out.select(m_out.below(highest, row), row, highest);
    LValue next = m_out.add(index, m_out.constInt64(1));
    LBasicBlock again = m_out.newBlock();
    LBasicBlock done = m_out.newBlock();
    m_out.branch(m_out.lessThan(next, m_out.zeroExt(count, Machine::Int64)), normalEdge(again), normalEdge(done));
    m_out.appendTo(again);
    m_out.upsilon(next, index);
    m_out.upsilon(lower, lowest);
    m_out.upsilon(higher, highest);
    m_out.jump(normalEdge(rows));
    m_out.appendTo(done);
    return { lower, higher };
}

void RowLoopEmitter::leaveUnlessDisjoint(std::pair<LValue, LValue> first, std::pair<LValue, LValue> second)
{
    leaveUnless(m_out.bitOr(m_out.below(first.second, second.first), m_out.below(second.second, first.first)), m_front);
}

void RowLoopEmitter::emitFrontOfNested(const RowLoop& nest, const Exit& front)
{
    m_isNested = true;
    m_front = front;
    m_first = m_out.int32Zero;
    emitSteps(nest.stepsOfNest.span(), m_front);
    if (m_generator.m_hasFailed)
        return;
    m_out.setOrigin(Machine::Origin());
    m_limit = valueOf(m_loop.bound, m_loop.head);
    LValue bound = m_limit;
    leaveUnless(m_out.greaterThan(bound, m_out.int32Zero), m_front);
    emitHolders(m_loop.stepsBefore.span());
    emitHolders(m_loop.stepsWithSum.span());
    leaveUnless(m_out.equal(m_limit, bound), m_front);
    m_lengthAsWord = valueOf(m_loop.innerBound, m_loop.head);
    leaveUnless(m_out.below(m_out.sub(m_lengthAsWord, m_out.int32One), m_out.constInt32(longestInnerLoop)), m_front);
    m_length = m_out.zeroExt(m_lengthAsWord, Machine::Int64);
    m_firstSum = valueOf(m_loop.firstSum, m_loop.head);
    m_body = &m_loop.bodies[0];
    if (m_loop.form == RowLoop::Form::ColumnSum) {
        const RowGuard& guard = m_generator.m_rows->guards[*m_loop.innerGuard];
        LValue array = valueOf(guard.array, m_loop.head);
        emitCountedArray(guard, array);
        leaveUnless(m_out.lessThanOrEqual(m_lengthAsWord, emitCountedRows(guard, m_lengthAsWord, array)), m_front);
        m_storagesOfHolders.append({ *m_loop.innerGuard, m_elements.elementsOf(CellPointer(array)).butterfly.value() });
        m_sums = m_generator.m_proc.addStackSlot(8 * sizeof(double));
    }
    emitHoistedBases();
    name(m_loop.counter, bound);
    name(m_loop.innerCounter, m_lengthAsWord);
    emitSteps(nest.stepsAtEnd.span(), m_front);
    m_out.setOrigin(Machine::Origin());
}

void RowLoopEmitter::emitGatherOfNest(std::span<const Base> stores, std::pair<LValue, LValue> storedRows, const Exit& exit)
{
    RELEASE_ASSERT(exit.counter->type() == Machine::Int32);
    LValue column = counterIn64Bits(exit.counter);
    Vector<Base, 6> bases = m_bases;
    bool readsColumn = false;
    for (size_t place = 0; place < m_body->reads.size(); ++place) {
        const ElementRead& read = m_body->reads[place];
        readsColumn |= read.isColumn;
        if (read.isColumn || bases[place].cell)
            continue;
        LValue cell = valueOf(read.list, m_loop.innerHead);
        bases[place] = requireKindAndLength(read, cell, ArrayStorage::Double, m_lengthAsWord, exit, exit);
        leaveUnless(m_out.bitOr(m_out.below(cell, storedRows.first), m_out.below(storedRows.second, cell)), exit);
    }
    if (!readsColumn) {
        m_splats.shrink(0);
        addSplats(m_body->stores[0].number);
        emitInnerMap(bases.span(), stores, false, exit);
        return;
    }
    const RowGuard& guard = m_generator.m_rows->guards[*m_loop.innerGuard];
    auto holder = std::ranges::find(m_storagesOfHolders, *m_loop.innerGuard, &std::pair<unsigned, LValue>::first);
    LBasicBlock rows = m_out.newBlock();
    LValue index = m_out.phiIn(rows, Machine::Int64);
    m_out.upsilon(m_out.constInt64(0), index);
    m_out.jump(normalEdge(rows));
    m_out.appendTo(rows);
    LValue cell = emitRowCell(guard, holder->second, index);
    Vector<LValue, 6> elements;
    Base row;
    for (size_t place = 0; place < m_body->reads.size(); ++place) {
        const ElementRead& read = m_body->reads[place];
        if (read.isColumn && !row.cell)
            row = requireKindAndLength(read, cell, ArrayStorage::Double, m_out.castToInt32(m_out.add(column, m_out.constInt64(1))), exit, exit);
        elements.append(emitElement(read, ArrayStorage::Double, read.isColumn ? row : bases[place], read.isColumn ? column : index, 0, exit));
    }
    LValue number = emitTerm(m_body->stores[0].number, nullptr, elements.span(), false);
    leaveUnless(m_out.doubleEqual(number, number), exit);
    emitStores(std::span(&number, 1), stores, index, 0, false);
    m_out.setOrigin(Machine::Origin());
    LValue next = m_out.add(index, m_out.constInt64(1));
    LBasicBlock again = m_out.newBlock();
    LBasicBlock done = m_out.newBlock();
    m_out.branch(m_out.lessThan(next, m_length), normalEdge(again), normalEdge(done));
    m_out.appendTo(again);
    m_out.upsilon(next, index);
    m_out.jump(normalEdge(rows));
    m_out.appendTo(done);
}

template<typename Functor>
void RowLoopEmitter::emitLoop(LValue count, const Functor& emit)
{
    LBasicBlock iteration = m_out.newBlock();
    LBasicBlock again = m_out.newBlock();
    LBasicBlock done = m_out.newBlock();
    LValue index = m_out.phiIn(iteration, count->type());
    m_out.upsilon(m_out.constantOfTypeOf(count, 0), index);
    m_out.jump(normalEdge(iteration));
    m_out.appendTo(iteration);
    emit(index);
    m_out.setOrigin(Machine::Origin());
    LValue next = m_out.add(index, 1);
    m_out.branch(m_out.lessThan(next, count), normalEdge(again), normalEdge(done));
    m_out.appendTo(again);
    m_out.upsilon(next, index);
    m_out.jump(normalEdge(iteration));
    m_out.appendTo(done);
}

template<typename Functor>
void RowLoopEmitter::emitByWidth(LValue remaining, LBasicBlock done, const Functor& emit)
{
    for (int32_t columns = widestBlock; columns; columns /= 2) {
        LBasicBlock isNarrow = columns > 1 ? m_out.newBlock() : nullptr;
        if (isNarrow) {
            LBasicBlock isWide = m_out.newBlock();
            m_out.branch(m_out.lessThan(remaining, m_out.constInt32(columns)), normalEdge(isNarrow), normalEdge(isWide));
            m_out.appendTo(isWide);
        }
        emit(columns);
        m_out.setOrigin(Machine::Origin());
        m_out.jump(normalEdge(done));
        if (isNarrow)
            m_out.appendTo(isNarrow);
    }
}

LValue RowLoopEmitter::emitTermsOfRow(LValue place, LValue firstTerm, LValue numberOfTerms, const Exit& exit)
{
    const ElementRead& read = m_body->reads[isHoistedBase(0)];
    bool admitsInt32s = m_code.at(read.access).admitsInt32Storage();
    auto branchOnKind = [&](LValue cell, LBasicBlock doubles, LBasicBlock int32s) {
        ValueContext context = m_generator.contextOf(read.block, read.access);
        SetForScope<const OperationContext*> whileAsking(m_generator.m_operation, &context);
        m_out.branch(m_elements.numericListHoldsDoubles(CellPointer(cell)).value(), normalEdge(doubles), normalEdge(int32s));
        m_out.appendTo(int32s);
        leaveUnless(m_elements.numericListHoldsInt32s(CellPointer(cell)).value(), exit);
    };
    if (read.isColumn) {
        const RowGuard& guard = m_generator.m_rows->guards[*m_loop.innerGuard];
        LValue holder = std::ranges::find(m_storagesOfHolders, *m_loop.innerGuard, &std::pair<unsigned, LValue>::first)->second;
        RELEASE_ASSERT(m_code.at(m_loop.counter).representation == Representation::Int32);
        LValue column = counterIn64Bits(valueOf(m_loop.counter, m_loop.head));
        LValue lengthNeeded = m_out.castToInt32(m_out.add(column, 1));
        emitLoop(numberOfTerms, [&](LValue index) {
            LValue cell = emitRowCell(guard, holder, m_out.add(firstTerm, index));
            ArrayElements elements = m_elements.elementsOf(CellPointer(cell));
            leaveUnless(m_out.aboveOrEqual(m_elements.publicLengthAsWord(elements).value(), lengthNeeded), exit);
            Base base { elements.butterfly.value(), cell };
            if (!admitsInt32s) {
                m_out.storeDouble(emitElement(read, ArrayStorage::Double, base, column, 0, exit), frameNumber(place, index));
                return;
            }
            LBasicBlock doubles = m_out.newBlock();
            LBasicBlock int32s = m_out.newBlock();
            LBasicBlock stored = m_out.newBlock();
            branchOnKind(cell, doubles, int32s);
            m_out.storeDouble(emitElement(read, ArrayStorage::Int32, base, column, 0, exit), frameNumber(place, index));
            m_out.jump(normalEdge(stored));
            m_out.appendTo(doubles);
            m_out.storeDouble(emitElement(read, ArrayStorage::Double, base, column, 0, exit), frameNumber(place, index));
            m_out.jump(normalEdge(stored));
            m_out.appendTo(stored);
        });
        return place;
    }
    LValue cell = valueOf(read.list, m_loop.innerHead);
    ArrayElements elements = m_elements.elementsOf(CellPointer(cell));
    leaveUnless(m_out.aboveOrEqual(m_elements.publicLengthAsWord(elements).value(), m_lengthAsWord), exit);
    Base base { elements.butterfly.value(), cell };
    auto inPlace = [&] {
        checkAccess(read.block, read.access, cell, ArrayStorage::Double, m_out.sub(m_length, 1), 1);
        return m_out.valueOf(m_elements.elementOfStorage(ArrayStorage::Double, base.storage, firstTerm));
    };
    if (!admitsInt32s)
        return inPlace();
    LBasicBlock doubles = m_out.newBlock();
    LBasicBlock int32s = m_out.newBlock();
    LBasicBlock known = m_out.newBlock();
    LValue result = m_out.phiIn(known, Machine::Int64);
    branchOnKind(cell, doubles, int32s);
    emitLoop(numberOfTerms, [&](LValue index) {
        m_out.storeDouble(emitElement(read, ArrayStorage::Int32, base, m_out.add(firstTerm, index), 0, exit), frameNumber(place, index));
    });
    m_out.upsilon(place, result);
    m_out.jump(normalEdge(known));
    m_out.appendTo(doubles);
    m_out.upsilon(inPlace(), result);
    m_out.jump(normalEdge(known));
    m_out.appendTo(known);
    return result;
}

void RowLoopEmitter::emitTiles(RowLoopEmitter& sums, std::pair<LValue, LValue> storedRows)
{
    const RowLoop& nested = *m_loop.nested;
    const ElementRead& gathered = m_body->reads[0];
    const Operation& store = m_code.at(nested.store);
    BlockID blockOfStore = m_code.blockOf(nested.store);
    size_t placeOfTerm = sums.isHoistedBase(0);
    VectorOutput vectors(m_out);
    if (!m_generator.m_slotOfTiles)
        m_generator.m_slotOfTiles = m_generator.m_proc.addStackSlot((numbersOfTile + mostTerms) * sizeof(double));
    LValue tile = m_out.slotBase(m_generator.m_slotOfTiles);
    LValue terms = m_out.add(tile, numbersOfTile * sizeof(double));
    m_generator.build().statistics().count(StatisticID::TiledRowNests);
    LValue columnsOfPanel = m_out.constInt32(numbersOfTile / mostTerms);
    for (int32_t few = mostTerms / 2; few >= lanes && !gathered.isColumn; few /= 2)
        columnsOfPanel = m_out.select(m_out.lessThanOrEqual(m_lengthAsWord, m_out.constInt32(few)), m_out.constInt32(numbersOfTile / few), columnsOfPanel);

    LBasicBlock hasManyTerms = m_out.newBlock();
    LBasicBlock areDistinct = m_out.newBlock();
    m_out.branch(m_out.lessThanOrEqual(m_lengthAsWord, m_out.constInt32(mostTerms)), normalEdge(areDistinct), normalEdge(hasManyTerms));
    m_out.appendTo(hasManyTerms);
    auto emitStoredRow = [&](LValue row, const Exit& exit) {
        sums.name(nested.counter, row);
        sums.emitSteps(m_loop.stepsOfStoredRow.span(), exit);
        m_out.setOrigin(Machine::Origin());
        return m_generator.m_hasFailed ? nullptr : sums.valueOf(store.arrayOperand(), nested.head);
    };
    Exit written = exitTo(m_written, m_first);
    auto emitGatheredRow = [&](LValue column, const Exit& exit) -> Base {
        name(m_loop.counter, column);
        emitSteps(m_loop.stepsBefore.span(), exit);
        if (m_generator.m_hasFailed)
            return { };
        m_out.setOrigin(Machine::Origin());
        LValue cell = valueOf(gathered.list, m_loop.innerHead);
        Base base = requireKindAndLength(gathered, cell, ArrayStorage::Double, m_lengthAsWord, exit, exit);
        leaveUnless(m_out.bitOr(m_out.below(cell, storedRows.first), m_out.below(storedRows.second, cell)), exit);
        return base;
    };
    if (!gathered.isColumn) {
        emitLoop(m_out.sub(m_limit, m_first), [&](LValue column) { emitGatheredRow(m_out.add(m_first, column), written); });
        if (m_generator.m_hasFailed)
            return;
    }
    for (bool isStoring : { true, false }) {
        emitLoop(sums.m_limit, [&](LValue row) {
            LValue cell = emitStoredRow(row, written);
            if (m_generator.m_hasFailed)
                return;
            ArrayElements elements = m_elements.elementsOf(CellPointer(cell));
            TypedPointer element = m_elements.elementOfStorage(ArrayStorage::Double, elements.butterfly.value(), counterIn64Bits(m_first));
            LValue number = m_out.intToDouble(row);
            if (!isStoring) {
                leaveUnless(m_out.doubleEqual(m_out.loadDouble(element), number), written);
                return;
            }
            leaveUnless(m_out.above(m_elements.publicLengthAsWord(elements).value(), m_first), written);
            m_out.storeDouble(number, element);
        });
        if (m_generator.m_hasFailed)
            return;
    }
    m_out.jump(normalEdge(areDistinct));
    m_out.appendTo(areDistinct);

    LBasicBlock panels = m_out.newBlock();
    LValue first = m_out.phiIn(panels, Machine::Int32);
    m_out.upsilon(m_first, first);
    m_out.jump(normalEdge(panels));
    m_out.appendTo(panels);
    Exit exit = exitTo(m_written, first);
    emitPoll();
    m_out.setOrigin(Machine::Origin());
    LValue end = m_limit;
    if (!gathered.isColumn) {
        LValue remainingColumns = m_out.sub(m_limit, first);
        end = m_out.add(first, m_out.select(m_out.lessThan(remainingColumns, columnsOfPanel), remainingColumns, columnsOfPanel));
    }

    LBasicBlock tiles = m_out.newBlock();
    LValue firstTerm = m_out.phiIn(tiles, Machine::Int64);
    m_out.upsilon(m_out.int64Zero, firstTerm);
    m_out.jump(normalEdge(tiles));
    m_out.appendTo(tiles);
    LValue remainingTerms = m_out.sub(m_length, firstTerm);
    LValue most = m_out.constInt64(mostTerms);
    LValue numberOfTerms = m_out.select(m_out.lessThan(remainingTerms, most), remainingTerms, most);

    auto emitBlocks = [&](LValue firstChecked, const auto& emit) {
        LBasicBlock blocks = m_out.newBlock();
        LBasicBlock nextBlock = m_out.newBlock();
        LBasicBlock again = m_out.newBlock();
        LBasicBlock done = m_out.newBlock();
        LValue column = m_out.phiIn(blocks, Machine::Int32);
        LValue place = m_out.phiIn(blocks, Machine::Int64);
        LValue checked = m_out.phiIn(blocks, Machine::Vector128);
        LValue nextColumn = m_out.phiIn(nextBlock, Machine::Int32);
        LValue nextPlace = m_out.phiIn(nextBlock, Machine::Int64);
        LValue nextChecked = m_out.phiIn(nextBlock, Machine::Vector128);
        m_out.upsilon(first, column);
        m_out.upsilon(tile, place);
        m_out.upsilon(firstChecked, checked);
        m_out.jump(normalEdge(blocks));
        m_out.appendTo(blocks);
        emitByWidth(m_out.sub(end, column), nextBlock, [&](int32_t columns) {
            m_out.upsilon(emit(column, place, columns, checked), nextChecked);
            m_out.upsilon(m_out.add(column, columns), nextColumn);
            m_out.upsilon(gathered.isColumn ? place : m_out.add(place, m_out.shl(numberOfTerms, WTF::fastLog2(static_cast<unsigned>(columns * sizeof(double))))), nextPlace);
        });
        m_out.appendTo(nextBlock);
        m_out.branch(m_out.lessThan(nextColumn, end), normalEdge(again), normalEdge(done));
        m_out.appendTo(again);
        m_out.upsilon(nextColumn, column);
        m_out.upsilon(nextPlace, place);
        m_out.upsilon(nextChecked, checked);
        m_out.jump(normalEdge(blocks));
        m_out.appendTo(done);
        return nextChecked;
    };

    if (gathered.isColumn) {
        const RowGuard& guard = m_generator.m_rows->guards[*m_loop.innerGuard];
        LValue holder = std::ranges::find(m_storagesOfHolders, *m_loop.innerGuard, &std::pair<unsigned, LValue>::first)->second;
        LValue lastColumn = counterIn64Bits(m_out.sub(end, 1));
        emitLoop(numberOfTerms, [&](LValue index) {
            LValue cell = emitRowCell(guard, holder, m_out.add(firstTerm, index));
            Base base = requireKindAndLength(gathered, cell, ArrayStorage::Double, end, exit, exit);
            checkAccess(gathered.block, gathered.access, cell, ArrayStorage::Double, lastColumn, 1);
            m_out.store64(base.storage, frameNumber(tile, index));
        });
    } else {
        LBasicBlock blocks = m_out.newBlock();
        LBasicBlock again = m_out.newBlock();
        LBasicBlock done = m_out.newBlock();
        LValue column = m_out.phiIn(blocks, Machine::Int32);
        LValue place = m_out.phiIn(blocks, Machine::Int64);
        m_out.upsilon(first, column);
        m_out.upsilon(tile, place);
        m_out.jump(normalEdge(blocks));
        m_out.appendTo(blocks);
        LValue remaining = m_out.sub(end, column);
        LValue shift = m_out.int32Zero;
        for (int32_t columns = 2; columns <= widestBlock; columns *= 2)
            shift = m_out.select(m_out.lessThan(remaining, m_out.constInt32(columns)), shift, m_out.constInt32(WTF::fastLog2(static_cast<unsigned>(columns))));
        LValue width = m_out.shl(m_out.int32One, shift);
        emitLoop(width, [&](LValue offset) {
            Base base = emitGatheredRow(m_out.add(column, offset), exit);
            if (m_generator.m_hasFailed)
                return;
            LValue placeOfColumn = m_out.add(place, m_out.shl(m_out.zeroExt(offset, Machine::Int64), 3));
            emitLoop(numberOfTerms, [&](LValue index) {
                m_out.storeDouble(emitElement(gathered, ArrayStorage::Double, base, m_out.add(firstTerm, index), 0, exit), frameNumber(placeOfColumn, m_out.shl(index, shift)));
            });
        });
        if (m_generator.m_hasFailed)
            return;
        LValue nextColumn = m_out.add(column, width);
        m_out.branch(m_out.lessThan(nextColumn, end), normalEdge(again), normalEdge(done));
        m_out.appendTo(again);
        m_out.upsilon(nextColumn, column);
        m_out.upsilon(m_out.add(place, m_out.shl(m_out.shl(numberOfTerms, shift), 3)), place);
        m_out.jump(normalEdge(blocks));
        m_out.appendTo(done);
    }
    name(m_loop.counter, first);

    LBasicBlock isLast = m_out.newBlock();
    LBasicBlock isGathered = m_out.newBlock();
    m_out.branch(m_out.equal(end, m_limit), normalEdge(isLast), normalEdge(isGathered));
    m_out.appendTo(isLast);
    auto storeGathered = [&](LValue index, LValue number) {
        emitStores(std::span(&number, 1), m_basesOfStores.span(), m_out.add(firstTerm, index), 0, false);
    };
    if (gathered.isColumn) {
        LValue lastColumn = counterIn64Bits(m_out.sub(end, 1));
        emitLoop(numberOfTerms, [&](LValue index) {
            LValue storage = m_out.load64(frameNumber(tile, index));
            storeGathered(index, m_out.loadDouble(m_elements.elementOfStorage(ArrayStorage::Double, storage, lastColumn)));
        });
    } else {
        LValue numberOfColumns = m_out.sub(end, first);
        LValue bits = m_out.bitOr(numberOfColumns, widestBlock);
        LValue lastWidth = m_out.zeroExt(m_out.bitAnd(bits, m_out.neg(bits)), Machine::Int64);
        LValue firstOfLastBlock = m_out.mul(numberOfTerms, m_out.sub(m_out.zeroExt(numberOfColumns, Machine::Int64), lastWidth));
        LValue firstOfLastColumn = m_out.add(firstOfLastBlock, m_out.sub(lastWidth, 1));
        emitLoop(numberOfTerms, [&](LValue index) {
            storeGathered(index, m_out.loadDouble(frameNumber(tile, m_out.add(firstOfLastColumn, m_out.mul(index, lastWidth)))));
        });
    }
    m_out.jump(normalEdge(isGathered));
    m_out.appendTo(isGathered);

    LBasicBlock rows = m_out.newBlock();
    LValue row = m_out.phiIn(rows, Machine::Int32);
    m_out.upsilon(sums.m_first, row);
    m_out.jump(normalEdge(rows));
    m_out.appendTo(rows);
    sums.emitPoll();
    sums.name(nested.counter, row);
    sums.emitSteps(nested.stepsBefore.span(), exit);
    LValue storedRow = emitStoredRow(row, exit);
    if (m_generator.m_hasFailed)
        return;
    ArrayElements elements = m_elements.elementsOf(CellPointer(storedRow));
    leaveUnless(m_out.aboveOrEqual(m_elements.publicLengthAsWord(elements).value(), end), exit);
    LValue firstOfTerms = sums.emitTermsOfRow(terms, firstTerm, numberOfTerms, exit);
    m_out.setOrigin(Machine::Origin());
    LValue sizeOfPairs = m_out.shl(m_out.bitAnd(numberOfTerms, ~static_cast<int64_t>(1)), 3);
    LValue endOfPairs = m_out.add(firstOfTerms, sizeOfPairs);

    LValue checked = emitBlocks(vectors.splat(m_out.constDouble(0)), [&](LValue column, LValue firstPlace, int32_t columns, LValue checkedBefore) -> LValue {
        bool isVector = columns > 1;
        unsigned numberOfSums = isVector ? columns / lanes : 1;
        LType type = isVector ? Machine::Vector128 : Machine::Double;
        LValue columnIn64Bits = counterIn64Bits(column);
        TypedPointer firstElement = m_elements.elementOfStorage(ArrayStorage::Double, elements.butterfly.value(), columnIn64Bits);
        auto addressOfSum = [&](unsigned sum) {
            return TypedPointer(*firstElement.heap(), firstElement.base(), firstElement.offset() + sum * lanes * sizeof(double));
        };
        sums.m_splats.shrink(0);
        if (isVector)
            sums.addSplats(nested.nextSum);
        m_out.setOrigin(Machine::Origin());
        LBasicBlock begins = m_out.newBlock();
        LBasicBlock continues = m_out.newBlock();
        LBasicBlock startsPairs = m_out.newBlock();
        LBasicBlock pairs = m_out.newBlock();
        LBasicBlock rest = m_out.newBlock();
        LBasicBlock done = m_out.newBlock();
        Vector<LValue, 4> started;
        Vector<LValue, 4> added;
        Vector<LValue, 4> addedByPairs;
        Vector<LValue, 4> result;
        for (unsigned sum = 0; sum < numberOfSums; ++sum) {
            started.append(m_out.phiIn(startsPairs, type));
            added.append(m_out.phiIn(pairs, type));
            addedByPairs.append(m_out.phiIn(rest, type));
            result.append(m_out.phiIn(done, type));
        }
        LValue term = m_out.phiIn(pairs, Machine::Int64);
        LValue place = m_out.phiIn(pairs, Machine::Int64);
        LValue termOfRest = m_out.phiIn(rest, Machine::Int64);
        LValue placeOfRest = m_out.phiIn(rest, Machine::Int64);
        auto passSums = [&](const Vector<LValue, 4>& from, const Vector<LValue, 4>& to) {
            for (unsigned sum = 0; sum < numberOfSums; ++sum)
                m_out.upsilon(from[sum], to[sum]);
        };
        auto emitTerms = [&](LValue pointer, LValue row, unsigned offset, const Vector<LValue, 4>& before) {
            LValue number = m_out.loadDouble(m_out.address(m_generator.heaps().root, pointer, offset * sizeof(double)));
            if (isVector)
                number = vectors.splat(number);
            unsigned width = gathered.isColumn ? 1 : columns;
            TypedPointer firstGathered = m_out.address(m_generator.heaps().frameSlots, row, offset * width * sizeof(double));
            if (gathered.isColumn)
                firstGathered = m_elements.elementOfStorage(ArrayStorage::Double, m_out.load64(firstGathered), columnIn64Bits);
            Vector<LValue, 4> after;
            for (unsigned sum = 0; sum < numberOfSums; ++sum) {
                std::array<LValue, 2> elementsOfTerm;
                elementsOfTerm[placeOfTerm] = number;
                elementsOfTerm[!placeOfTerm] = m_out.load(TypedPointer(*firstGathered.heap(), firstGathered.base(), firstGathered.offset() + sum * lanes * sizeof(double)), type);
                after.append(sums.emitTerm(nested.nextSum, before[sum], elementsOfTerm, isVector));
            }
            m_out.setOrigin(Machine::Origin());
            return after;
        };
        m_out.branch(m_out.isZero64(firstTerm), normalEdge(begins), normalEdge(continues));
        m_out.appendTo(begins);
        LValue firstSum = isVector ? vectors.splat(sums.m_firstSum) : sums.m_firstSum;
        for (unsigned sum = 0; sum < numberOfSums; ++sum)
            m_out.upsilon(firstSum, started[sum]);
        m_out.jump(normalEdge(startsPairs));
        m_out.appendTo(continues);
        for (unsigned sum = 0; sum < numberOfSums; ++sum)
            m_out.upsilon(m_out.load(addressOfSum(sum), type), started[sum]);
        m_out.jump(normalEdge(startsPairs));

        m_out.appendTo(startsPairs);
        LBasicBlock hasPairs = m_out.newBlock();
        LBasicBlock hasNone = m_out.newBlock();
        m_out.branch(m_out.isZero64(sizeOfPairs), normalEdge(hasNone), normalEdge(hasPairs));
        m_out.appendTo(hasNone);
        passSums(started, addedByPairs);
        m_out.upsilon(firstOfTerms, termOfRest);
        m_out.upsilon(firstPlace, placeOfRest);
        m_out.jump(normalEdge(rest));
        m_out.appendTo(hasPairs);
        passSums(started, added);
        m_out.upsilon(firstOfTerms, term);
        m_out.upsilon(firstPlace, place);
        m_out.jump(normalEdge(pairs));

        m_out.appendTo(pairs);
        Vector<LValue, 4> afterPair = emitTerms(term, place, 1, emitTerms(term, place, 0, added));
        LValue nextTerm = m_out.add(term, 2 * sizeof(double));
        LValue nextPlace = m_out.add(place, 2 * (gathered.isColumn ? 1 : columns) * sizeof(double));
        LBasicBlock again = m_out.newBlock();
        LBasicBlock ended = m_out.newBlock();
        m_out.branch(m_out.below(nextTerm, endOfPairs), normalEdge(again), normalEdge(ended));
        m_out.appendTo(again);
        passSums(afterPair, added);
        m_out.upsilon(nextTerm, term);
        m_out.upsilon(nextPlace, place);
        m_out.jump(normalEdge(pairs));
        m_out.appendTo(ended);
        passSums(afterPair, addedByPairs);
        m_out.upsilon(nextTerm, termOfRest);
        m_out.upsilon(nextPlace, placeOfRest);
        m_out.jump(normalEdge(rest));

        m_out.appendTo(rest);
        LBasicBlock single = m_out.newBlock();
        LBasicBlock noSingle = m_out.newBlock();
        m_out.branch(m_out.testNonZero64(numberOfTerms, m_out.constInt64(1)), normalEdge(single), normalEdge(noSingle));
        m_out.appendTo(noSingle);
        passSums(addedByPairs, result);
        m_out.jump(normalEdge(done));
        m_out.appendTo(single);
        passSums(emitTerms(termOfRest, placeOfRest, 0, addedByPairs), result);
        m_out.jump(normalEdge(done));

        m_out.appendTo(done);
        LValue total = checkedBefore;
        for (LValue sum : result)
            total = vectors.compute(VectorOutput::Arithmetic::Add, total, isVector ? sum : vectors.splat(sum));
        ValueContext context = m_generator.contextOf(blockOfStore, nested.store);
        SetForScope<const OperationContext*> whileStoring(m_generator.m_operation, &context);
        m_out.setOrigin(machineOriginOf(nested.store));
        checkAccess(blockOfStore, nested.store, storedRow, ArrayStorage::Double, columnIn64Bits, columns);
        m_generator.declareAccessesOf(context);
        for (unsigned sum = 0; sum < numberOfSums; ++sum)
            m_out.store(result[sum], addressOfSum(sum));
        m_out.clearDeclaredAccesses();
        return total;
    });
    LValue total = m_out.doubleAdd(vectors.lane(checked, 0), vectors.lane(checked, 1));
    leaveUnless(m_out.doubleEqual(total, total), exit);

    LBasicBlock anotherRow = m_out.newBlock();
    LBasicBlock noRow = m_out.newBlock();
    LValue nextRow = m_out.add(row, m_out.int32One);
    m_out.branch(m_out.lessThan(nextRow, sums.m_limit), normalEdge(anotherRow), normalEdge(noRow));
    m_out.appendTo(anotherRow);
    m_out.upsilon(nextRow, row);
    m_out.jump(normalEdge(rows));
    m_out.appendTo(noRow);
    LValue nextTerms = m_out.add(firstTerm, numberOfTerms);
    LBasicBlock anotherTile = m_out.newBlock();
    LBasicBlock noTile = m_out.newBlock();
    m_out.branch(m_out.lessThan(nextTerms, m_length), normalEdge(anotherTile), normalEdge(noTile));
    m_out.appendTo(anotherTile);
    m_out.upsilon(nextTerms, firstTerm);
    m_out.jump(normalEdge(tiles));
    m_out.appendTo(noTile);
    LBasicBlock anotherPanel = m_out.newBlock();
    LBasicBlock noPanel = m_out.newBlock();
    m_out.branch(m_out.lessThan(end, m_limit), normalEdge(anotherPanel), normalEdge(noPanel));
    m_out.appendTo(anotherPanel);
    m_out.upsilon(end, first);
    m_out.jump(normalEdge(panels));
    m_out.appendTo(noPanel);
    leave(exitTo(m_written, end));
}

void RowLoopEmitter::emitNest()
{
    const RowLoop& nested = *m_loop.nested;
    RowLoopEmitter sums(m_generator, nested, m_contextOfEnd);
    m_body = &m_loop.bodies[0];
    emitSteps(m_loop.stepsWithSum.span(), m_front);
    if (m_generator.m_hasFailed)
        return;
    sums.emitFrontOfNested(m_loop, m_front);
    if (m_generator.m_hasFailed)
        return;
    emitHoistedBases();
    if (m_loop.innerGuard) {
        const RowGuard& guard = m_generator.m_rows->guards[*m_loop.innerGuard];
        LValue array = valueOf(guard.array, m_loop.innerHead);
        emitCountedArray(guard, array);
        leaveUnless(m_out.lessThanOrEqual(m_lengthAsWord, emitCountedRows(guard, m_lengthAsWord, array)), m_front);
        m_storagesOfHolders.append({ *m_loop.innerGuard, m_elements.elementsOf(CellPointer(array)).butterfly.value() });
    }
    auto holderOf = [&](const RowLoopEmitter& emitter, unsigned guard) { return std::ranges::find(emitter.m_storagesOfHolders, guard, &std::pair<unsigned, LValue>::first)->second; };
    size_t storedStep = nested.stepsWithSum.findIf([&](const Step& step) { return step.kind == Step::Kind::Row && m_generator.m_rows->guards[step.guard].names.contains(m_code.at(nested.store).arrayOperand()); });
    std::pair<LValue, LValue> storedRows = emitRange(holderOf(sums, nested.stepsWithSum[storedStep].guard), sums.m_limit);
    for (const Step& step : nested.stepsBefore) {
        if (step.kind == Step::Kind::Row)
            leaveUnlessDisjoint(storedRows, emitRange(holderOf(sums, step.guard), sums.m_limit));
    }
    if (nested.innerGuard)
        leaveUnlessDisjoint(storedRows, emitRange(holderOf(sums, *nested.innerGuard), sums.m_lengthAsWord));
    if (m_loop.innerGuard)
        leaveUnlessDisjoint(storedRows, emitRange(holderOf(*this, *m_loop.innerGuard), m_lengthAsWord));

    auto finish = makeScopeExit([&] {
        if (m_generator.m_hasFailed)
            return;
        sums.emitExits();
        for (const auto& [value, lowered] : sums.m_saved)
            m_generator.m_values[value.index()] = lowered;
    });
    if (m_loop.isTiled) {
        bool readsColumns = nested.form == RowLoop::Form::ColumnSum;
        LBasicBlock others = readsColumns || !m_loop.hasOneBound ? m_out.newBlock() : nullptr;
        auto requireForTiles = [&](LValue condition) {
            LBasicBlock tiles = m_out.newBlock();
            m_out.branch(condition, normalEdge(tiles), normalEdge(others));
            m_out.appendTo(tiles);
        };
        if (!m_loop.hasOneBound)
            requireForTiles(m_out.equal(m_lengthAsWord, sums.m_lengthAsWord));
        if (readsColumns)
            requireForTiles(m_out.greaterThanOrEqual(m_out.sub(m_limit, m_first), sums.m_limit));
        emitTiles(sums, storedRows);
        if (m_generator.m_hasFailed || !others)
            return;
        m_out.appendTo(others);
        m_out.setOrigin(Machine::Origin());
    }

    LBasicBlock columns = m_out.newBlock();
    LValue column = m_out.phiIn(columns, Machine::Int32);
    m_out.upsilon(m_first, column);
    m_out.jump(normalEdge(columns));
    m_out.appendTo(columns);
    Exit exit = exitTo(m_written, column);
    emitPoll();
    name(m_loop.counter, column);
    emitSteps(m_loop.stepsBefore.span(), exit);
    if (m_generator.m_hasFailed)
        return;
    m_out.setOrigin(Machine::Origin());
    emitGatherOfNest(m_basesOfStores.span(), storedRows, exit);
    name(m_loop.innerCounter, m_lengthAsWord);
    emitSteps(m_loop.stepsAfter.span(), exit);
    if (m_generator.m_hasFailed)
        return;
    sums.m_written = exit;
    sums.m_columnEnd = m_out.newBlock();
    sums.emitSteps(nested.stepsInFront.span(), exit);
    if (m_generator.m_hasFailed)
        return;
    m_out.setOrigin(Machine::Origin());
    if (nested.form == RowLoop::Form::ColumnSum) {
        LValue stored = sums.valueOf(m_code.at(nested.store).positionOperand(), nested.head);
        sums.m_column = stored->type() == Machine::Int64 ? m_out.castToInt32(stored) : stored;
    }
    sums.emitSums();
    if (m_generator.m_hasFailed)
        return;
    sums.emitExits();
    m_out.appendTo(sums.m_columnEnd);
    m_out.setOrigin(Machine::Origin());
    emitNextIteration(columns, column, m_out.add(column, m_out.int32One));
}

void RowLoopEmitter::emit(LValue first, const Exit& front, const Exit& written)
{
    m_first = first;
    m_front = front;
    m_written = written;
    m_out.clearDeclaredAccesses();
    switch (m_loop.form) {
    case RowLoop::Form::Sum:
        m_generator.build().statistics().count(StatisticID::RowSumLoops);
        break;
    case RowLoop::Form::ColumnSum:
        m_generator.build().statistics().count(StatisticID::ColumnSumLoops);
        break;
    case RowLoop::Form::Map:
        m_generator.build().statistics().count(StatisticID::RowMapLoops);
        break;
    case RowLoop::Form::Gather:
        m_generator.build().statistics().count(StatisticID::GatherLoops);
        break;
    case RowLoop::Form::Nest:
        m_generator.build().statistics().count(StatisticID::RowSumNests);
        break;
    }
    m_out.setOrigin(Machine::Origin());
    SetForScope<BlockID> whileEmitting(m_generator.m_headOfTurnsLaidOut, m_loop.head);
    auto finish = makeScopeExit([&] {
        if (m_generator.m_hasFailed)
            return;
        emitExits();
        for (const auto& [value, lowered] : m_saved)
            m_generator.m_values[value.index()] = lowered;
    });
    if (m_loop.form == RowLoop::Form::Gather) {
        const RowGuard& guard = m_generator.m_rows->guards[*m_loop.innerGuard];
        LValue bound = valueOf(m_loop.innerBound, m_loop.head);
        leaveUnless(m_out.lessThan(first, bound), m_front);
        LValue counted = emitCountedRows(guard, bound, valueOf(guard.array, m_loop.head));
        m_limit = m_out.select(m_out.lessThan(counted, bound), counted, bound);
        leaveUnless(m_out.lessThan(first, m_limit), m_front);
        emitBodies();
        return;
    }
    name(m_loop.counter, first);
    emitSteps(m_loop.stepsInFront.span(), m_front);
    if (m_generator.m_hasFailed)
        return;
    m_out.setOrigin(Machine::Origin());
    if (m_loop.bound) {
        m_limit = valueOf(m_loop.bound, m_loop.innerHead);
        leaveUnless(m_out.lessThan(first, m_limit), m_front);
    }
    emitHolders(m_loop.stepsBefore.span());
    emitHolders(m_loop.stepsWithSum.span());
    if (!m_storagesOfHolders.isEmpty())
        leaveUnless(m_out.lessThan(first, m_limit), m_front);
    LValue innerBound = valueOf(m_loop.innerBound, m_loop.innerHead);
    if (countsWide()) {
        leaveUnless(m_out.below(m_out.sub(innerBound, m_out.constInt64(1)), m_out.constInt64(longestInnerLoop)), m_front);
        m_lengthAsWord = m_out.castToInt32(innerBound);
    } else {
        m_lengthAsWord = innerBound;
        leaveUnless(m_out.below(m_out.sub(m_lengthAsWord, m_out.int32One), m_out.constInt32(longestInnerLoop)), m_front);
    }
    m_length = m_out.zeroExt(m_lengthAsWord, Machine::Int64);
    name(m_loop.innerCounter, innerBound);
    if (m_loop.form == RowLoop::Form::Nest) {
        emitNest();
        return;
    }
    if (m_loop.form == RowLoop::Form::Map) {
        emitSteps(m_loop.stepsAfter.span(), m_front);
        if (m_generator.m_hasFailed)
            return;
        emitBodies();
    } else {
        m_body = &m_loop.bodies[0];
        m_firstSum = valueOf(m_loop.firstSum, m_loop.innerHead);
        if (m_loop.form == RowLoop::Form::ColumnSum)
            emitColumnHolder();
        if (m_generator.m_hasFailed)
            return;
        emitHoistedBases();
        emitSums();
    }
}

void CodeGenerator::tryEmitRowLoop(BlockID head)
{
    if (m_keepsValuesInHeapFrame || (m_followsNumbersOutOfBytes && !m_followsMarkers) || m_interleaving || m_headOfTurnsLaidOut || code().at(head).parameters().size() != 1)
        return;
    static constexpr size_t mostLoops = 6;
    Vector<RowLoop, 2> loops;
    Vector<BlockID, mostLoops> innerHeads;
    Vector<std::pair<BlockID, BlockID>, mostLoops> nestedHeads;
    while (loops.size() < mostLoops) {
        std::optional<RowLoop> loop = m_rows ? RowLoopFinder(*this, head, RowLoopFinder::UsesCounts::Yes, innerHeads.span()).find() : std::nullopt;
        if (!loop)
            loop = RowLoopFinder(*this, head, RowLoopFinder::UsesCounts::No, innerHeads.span()).find();
        if (!loop && loops.isEmpty() && m_rows)
            loop = RowLoopFinder(*this, head, RowLoopFinder::UsesCounts::No, { }).findGather();
        if (!loop && m_rows && (loops.isEmpty() || loops.last().form == RowLoop::Form::Nest))
            loop = RowLoopFinder(*this, head, RowLoopFinder::UsesCounts::No, { }).findNest(nestedHeads.span());
        if (!loop)
            break;
        if (loop->form == RowLoop::Form::Nest)
            nestedHeads.append({ loop->innerHead, loop->nested->head });
        else
            innerHeads.append(loop->innerHead);
        loops.append(WTF::move(*loop));
        if (loops.last().form == RowLoop::Form::Gather)
            break;
    }
    if (loops.isEmpty())
        return;

    ValueID counter = loops[0].counter;
    LValue first = m_values[counter.index()];
    LBasicBlock writtenHead = m_out.newBlock();
    LBasicBlock written = m_out.newBlock();
    LValue counterOfWrittenHead = m_out.phiIn(writtenHead, first->type());
    LValue counterOfWritten = m_out.phiIn(written, first->type());
    RowLoopEmitter::Exit exit { written, counterOfWritten, first };
    LBasicBlock entry = blockFor(head);
    for (size_t place = 0; place < loops.size(); ++place) {
        LBasicBlock next = place + 1 < loops.size() ? m_out.newBlock() : nullptr;
        m_out.appendTo(entry);
        RowLoopEmitter(*this, loops[place], [](const CodeGenerator& generator, BlockID block) {
            return TerminatorContext(block, generator.code().at(block).terminator, nullptr);
        }).emit(first, next ? RowLoopEmitter::Exit { next, nullptr, nullptr } : exit, exit);
        if (m_hasFailed)
            return;
        entry = next;
    }
    m_out.appendTo(written);
    m_out.upsilon(counterOfWritten, counterOfWrittenHead);
    m_out.jump(normalEdge(writtenHead));
    m_blocks[head.index()] = writtenHead;
    m_values[counter.index()] = counterOfWrittenHead;
}

struct ArrayAllocationLoop {
    ValueID counter;
    ValueID bound;
    ValueID allocation;
    ValueID given;
    ValueID store;
    ValueID array;
};

class ArrayAllocationLoopFinder {
public:
    ArrayAllocationLoopFinder(const CodeGenerator& generator, BlockID head)
        : m_generator(generator)
        , m_code(generator.code())
        , m_head(head)
    {
    }

    std::optional<ArrayAllocationLoop> find();

private:
    const Operation& at(ValueID value) const { return m_code.at(value); }
    bool isPlainBlock(BlockID id) const
    {
        const Block& block = m_code.at(id);
        return m_code.isReached(id) && block.frequency == BlockFrequency::Normal && !m_code.handlerOf(id) && !block.subject && !block.isEntry && !block.isHandlerBlock();
    }
    bool isAvailableBefore(ValueID value) const { return m_code.isConstant(value) || (!m_blocks.contains(m_code.blockOf(value)) && m_generator.m_values[value.index()]); }
    ValueID withoutNames(ValueID value) const
    {
        static constexpr OpcodeSet names { Opcode::Narrowed, Opcode::Unbox, Opcode::Box, Opcode::WidenInteger, Opcode::NarrowInteger };
        while (!m_code.isConstant(value) && names.contains(at(value).opcode))
            value = at(value).operand(0);
        return value;
    }
    bool add(ValueID);

    static constexpr unsigned mostBlocks = 8;
    const CodeGenerator& m_generator;
    const Code& m_code;
    BlockID m_head;
    Vector<BlockID, mostBlocks> m_blocks;
    ArrayAllocationLoop m_found;
};

bool ArrayAllocationLoopFinder::add(ValueID value)
{
    static constexpr OpcodeSet names { Opcode::Narrowed, Opcode::Unbox, Opcode::Box, Opcode::WidenInteger, Opcode::NarrowInteger, Opcode::Increment };
    const Operation& operation = at(value);
    if (names.contains(operation.opcode))
        return operation.opcode != Opcode::Increment || operation.traits().isPure();
    if (operation.opcode == Opcode::NewArrayOfGiven) {
        Representation given = at(operation.givenOperand()).representation;
        if (m_found.allocation || (given != Representation::JSValue && given != Representation::Int32) || !isAvailableBefore(operation.givenOperand()))
            return false;
        m_found.allocation = value;
        m_found.given = operation.givenOperand();
        return true;
    }
    if (operation.opcode != Opcode::PutArrayElement || !m_found.allocation || m_found.store)
        return false;
    ValueID array = operation.arrayOperand();
    Representation representation = at(array).representation;
    bool isArray = (representation == Representation::Cell || representation == Representation::JSValue) && m_generator.typeOf(array).isObject() && isAvailableBefore(array);
    if (!isArray || withoutNames(operation.positionOperand()) != m_found.counter || withoutNames(operation.valueOperand()) != m_found.allocation)
        return false;
    m_found.store = value;
    m_found.array = array;
    return true;
}

std::optional<ArrayAllocationLoop> ArrayAllocationLoopFinder::find()
{
    const Block& head = m_code.at(m_head);
    if (!isPlainBlock(m_head) || !head.isLoopHead || head.parameters().size() != 1 || head.terminator.kind != TerminatorKind::Branch)
        return std::nullopt;
    m_found.counter = head.parameters()[0];
    ValueID test = head.terminator.conditionOperand();
    if (m_code.isConstant(test) || m_code.blockOf(test) != m_head || at(m_found.counter).representation != Representation::Int32 || m_generator.isCarriedBoxed(m_found.counter) || !m_generator.m_values[m_found.counter.index()] || m_generator.typeOf(m_found.counter).integers.minimum < 0)
        return std::nullopt;
    for (ValueID value : m_code.valuesOf(head)) {
        if (value != test && (at(value).opcode != Opcode::LoopHint || at(value).throwsOwedError()))
            return std::nullopt;
    }
    const Operation& comparison = at(test);
    m_blocks.append(m_head);
    if (comparison.opcode != Opcode::Less || comparison.form() != OperatorForm::Integers || withoutNames(comparison.leftOperand()) != m_found.counter || at(comparison.rightOperand()).representation != Representation::Int32 || !isAvailableBefore(comparison.rightOperand()))
        return std::nullopt;
    m_found.bound = comparison.rightOperand();
    for (const Edge* edge = &m_code.at(head.terminator.taken()); edge->to != m_head;) {
        BlockID id = edge->to;
        const Block& block = m_code.at(id);
        if (m_blocks.size() == mostBlocks || !isPlainBlock(id) || block.isLoopHead || m_blocks.contains(id) || !block.parameters().empty() || block.terminator.kind != TerminatorKind::Jump)
            return std::nullopt;
        m_blocks.append(id);
        for (ValueID value : m_code.valuesOf(block)) {
            if (!add(value))
                return std::nullopt;
        }
        edge = &m_code.at(block.terminator.next());
        if (edge->to != m_head)
            continue;
        ValueID stepped = edge->arguments().size() == 1 ? withoutNames(edge->arguments()[0]) : ValueID();
        if (!stepped || m_code.isConstant(stepped) || at(stepped).opcode != Opcode::Increment || at(stepped).form() != OperatorForm::Integers || withoutNames(at(stepped).operand(0)) != m_found.counter)
            return std::nullopt;
    }
    if (!m_found.store)
        return std::nullopt;
    return m_found;
}

class ArrayAllocationLoopEmitter {
public:
    ArrayAllocationLoopEmitter(CodeGenerator& generator, const ArrayAllocationLoop& loop, Pointer profile)
        : m_generator(generator)
        , m_code(generator.code())
        , m_out(generator.m_out)
        , m_elements(generator.emitter<ElementAccessEmitter>())
        , m_loop(loop)
        , m_profile(profile)
    {
    }

    void emit(LValue first, LBasicBlock written, LValue counterOfWritten);

private:
    LValue loadInstanceWord(ptrdiff_t offset)
    {
        const PinnedValues& pinned = m_generator.pinned();
        bool isInPrefix = offset < 0;
        return m_out.load64(m_out.address(m_generator.heaps().entire(AbstractHeap::AllocatorState), isInPrefix ? pinned.instancePrefix : pinned.instance, isInPrefix ? offset + static_cast<ptrdiff_t>(sizeof(InstancePrefix)) : offset));
    }
    TypedPointer wordOfProfile() { return m_out.address(m_generator.heaps().AOTInstance_arrayProfiles, m_profile.value(), OBJECT_OFFSETOF(ArrayAllocationProfile, word)); }
    void leaveUnless(LValue condition);
    LValue emitHeader(LValue shape);
    void emitBarrier();
    CellPointer emitCell(LValue allocator, LValue header, LValue lengthAndCapacity, LValue size, LValue hole, LBasicBlock slowPath);

    CodeGenerator& m_generator;
    const Code& m_code;
    Output& m_out;
    ElementAccessEmitter& m_elements;
    const ArrayAllocationLoop& m_loop;
    Pointer m_profile;
    LValue m_array { nullptr };
    LBasicBlock m_unchanged { nullptr };
};

void ArrayAllocationLoopEmitter::leaveUnless(LValue condition)
{
    LBasicBlock holds = m_out.newBlock();
    m_out.branch(condition, normalEdge(holds), unlikelyEdge(m_unchanged));
    ScopeFork fork = m_out.forkScope();
    m_out.appendToSuccessor(holds, fork);
}

LValue ArrayAllocationLoopEmitter::emitHeader(LValue shape)
{
    LValue headerOfNumbers = m_out.select(m_out.belowOrEqual(shape, m_out.constInt32(Int32Shape)), loadInstanceWord(Instance::offsetOfNewArrayHeader(ArrayWithInt32)), loadInstanceWord(Instance::offsetOfNewArrayHeader(ArrayWithDouble)));
    return m_out.select(m_out.belowOrEqual(shape, m_out.constInt32(DoubleShape)), headerOfNumbers, loadInstanceWord(Instance::offsetOfNewArrayHeader(ArrayWithContiguous)));
}

void ArrayAllocationLoopEmitter::emitBarrier()
{
    ValueContext context = m_generator.contextOf(m_code.blockOf(m_loop.store), m_loop.store);
    SetForScope<const OperationContext*> whileStoring(m_generator.m_operation, &context);
    m_generator.emitter<BarrierEmitter>().barrier(context, CellPointer(m_array));
}

CellPointer ArrayAllocationLoopEmitter::emitCell(LValue allocator, LValue header, LValue lengthAndCapacity, LValue size, LValue hole, LBasicBlock slowPath)
{
    constexpr ptrdiff_t offsetOfHeader = sizeof(JSArray);
    constexpr ptrdiff_t offsetOfStorage = offsetOfHeader + sizeof(IndexingHeader);
    constexpr ptrdiff_t sizeOfPair = 2 * sizeof(EncodedJSValue);
    CellAllocationEmitter& cells = m_generator.emitter<CellAllocationEmitter>();
    CellPointer cell = cells.allocateHeapCell(Pointer(allocator), std::nullopt, slowPath);
    {
        CodeGenerator::InitializationScope scope(m_generator);
        const Machine::AbstractHeap& heap = m_generator.heaps().root;
        m_out.store64(lengthAndCapacity, m_out.address(heap, cell.value(), offsetOfHeader));
        m_out.store64(hole, m_out.address(heap, cell.value(), offsetOfStorage));
        LBasicBlock pairs = m_out.newBlock();
        LBasicBlock hasPairs = m_out.newBlock();
        LBasicBlock again = m_out.newBlock();
        LBasicBlock filled = m_out.newBlock();
        LValue place = m_out.phiIn(pairs, Machine::Int64);
        LValue first = m_out.add(cell.value(), offsetOfStorage + sizeof(EncodedJSValue));
        LValue end = m_out.add(cell.value(), size);
        m_out.branch(m_out.below(first, end), normalEdge(hasPairs), normalEdge(filled));
        m_out.appendTo(hasPairs);
        LValue pairOfHoles = VectorOutput(m_out).splat(m_out.bitCast(hole, Machine::Double));
        m_out.upsilon(first, place);
        m_out.jump(normalEdge(pairs));
        m_out.appendTo(pairs);
        m_out.store(pairOfHoles, m_out.address(heap, place, 0));
        LValue next = m_out.add(place, sizeOfPair);
        m_out.branch(m_out.below(next, end), normalEdge(again), normalEdge(filled));
        m_out.appendTo(again);
        m_out.upsilon(next, place);
        m_out.jump(normalEdge(pairs));
        m_out.appendTo(filled);
        m_out.store64(m_out.add(cell.value(), offsetOfStorage), m_out.address(heap, cell.value(), JSObject::butterflyOffset()));
        cells.storeHeader(cell, Integer(header));
    }
    m_generator.emitter<BarrierEmitter>().fenceAfterInitialization();
    return cell;
}

void ArrayAllocationLoopEmitter::emit(LValue first, LBasicBlock written, LValue counterOfWritten)
{
    m_generator.build().statistics().count(StatisticID::ArrayAllocationLoops);
    m_out.clearDeclaredAccesses();
    m_out.setOrigin(Machine::Origin());
    m_unchanged = m_out.newBlock();
    auto leave = [&](LValue counter) {
        m_out.upsilon(counter, counterOfWritten);
        m_out.jump(normalEdge(written));
    };
    auto valueOf = [&](ValueID value) {
        ValueContext context = m_generator.contextOf(m_code.blockOf(m_loop.allocation), m_loop.allocation);
        SetForScope<const OperationContext*> whileReading(m_generator.m_operation, &context);
        LValue lowered = m_generator.get(value).value;
        m_out.clearDeclaredAccesses();
        return lowered;
    };
    LValue given = valueOf(m_loop.given);
    if (given->type() != Machine::Int32) {
        leaveUnless(m_elements.areInt32Elements(given).value());
        given = m_out.castToInt32(given);
    }
    leaveUnless(m_out.below(m_out.sub(given, 1), m_out.constInt32(maxHoleArrayCapacity)));
    m_array = valueOf(m_loop.array);
    leaveUnless(m_elements.hasArrayStorage(CellPointer(m_array), ArrayStorage::Contiguous, true).value());
    ArrayElements elements = m_elements.elementsOf(CellPointer(m_array));
    LValue bound = valueOf(m_loop.bound);
    LValue length = m_elements.publicLengthAsWord(elements).value();
    LValue limit = m_out.select(m_out.lessThan(length, bound), length, bound);
    leaveUnless(m_out.lessThan(first, limit));

    LValue word = m_out.load32(wordOfProfile());
    LValue counted = m_out.lShr(word, ArrayAllocationProfile::allocationCountShift);
    LValue remaining = m_out.sub(limit, first);
    LValue number = m_out.select(m_out.below(counted, remaining), counted, remaining);
    LValue shape = m_out.bitAnd(m_out.lShr(word, ArrayAllocationProfile::shapeShift), ArrayAllocationProfile::shapeMask >> ArrayAllocationProfile::shapeShift);
    leaveUnless(m_out.notZero32(number));
    leaveUnless(m_out.notZero64(loadInstanceWord(Instance::offsetOfNewArrayHeader(ArrayWithContiguous))));
    LValue capacity = m_out.zeroExt(m_out.bitOr(given, 1), Machine::Int64);
    static_assert(sizeof(JSArray) == MarkedSpace::sizeStep);
    constexpr ptrdiff_t offsetOfAllocators = CompleteSubspace::offsetOfAllocatorForSizeStep() + sizeof(Allocator);
    LValue sizeStep = m_out.lShr(m_out.add(capacity, 1), 1);
    const Machine::AbstractHeap& allocators = m_generator.heaps().entire(AbstractHeap::AllocatorState);
    LValue allocator = m_out.load64(m_out.baseIndex(allocators, loadInstanceWord(AOT_INSTANCE_OFFSET(allocation.arrayWithStorageSpace)), sizeStep, ScaleEight, offsetOfAllocators));
    leaveUnless(m_out.notZero64(allocator));
    if (m_generator.m_rows)
        m_generator.zeroRowCounts();
    m_out.store32(m_out.sub(word, m_out.shl(number, ArrayAllocationProfile::allocationCountShift)), wordOfProfile());
    LValue header = emitHeader(shape);
    LValue isDouble = m_out.bitAnd(m_out.above(shape, m_out.constInt32(Int32Shape)), m_out.belowOrEqual(shape, m_out.constInt32(DoubleShape)));
    LValue hole = m_out.select(isDouble, m_out.constInt64(std::bit_cast<int64_t>(PNaN)), m_out.int64Zero);
    LValue lengthAndCapacity = m_out.bitOr(m_out.shl(capacity, 32), m_out.zeroExt(given, Machine::Int64));
    LValue size = m_out.add(m_out.shl(capacity, 3), sizeof(JSArray) + sizeof(IndexingHeader));
    LValue end = m_out.add(first, number);

    LBasicBlock iteration = m_out.newBlock();
    LBasicBlock slowPath = m_out.newBlock();
    LBasicBlock again = m_out.newBlock();
    LBasicBlock done = m_out.newBlock();
    LValue counter = m_out.phiIn(iteration, Machine::Int32);
    m_out.upsilon(first, counter);
    m_out.jump(normalEdge(iteration));
    m_out.appendTo(iteration);
    CellPointer cell = emitCell(allocator, header, lengthAndCapacity, size, hole, slowPath);
    m_out.store64(cell.value(), m_elements.elementOfStorage(ArrayStorage::Contiguous, elements.butterfly.value(), m_out.zeroExt(counter, Machine::Int64)));
    LValue next = m_out.add(counter, 1);
    m_out.branch(m_out.lessThan(next, end), normalEdge(again), normalEdge(done));
    m_out.appendTo(again);
    m_out.upsilon(next, counter);
    m_out.jump(normalEdge(iteration));

    m_out.appendTo(done);
    emitBarrier();
    leave(next);

    m_out.appendTo(slowPath);
    LValue uncounted = m_out.sub(end, counter);
    m_out.store32(m_out.add(m_out.load32(wordOfProfile()), m_out.shl(uncounted, ArrayAllocationProfile::allocationCountShift)), wordOfProfile());
    emitBarrier();
    leave(counter);

    m_out.appendTo(m_unchanged);
    leave(first);
}

void CodeGenerator::tryEmitArrayAllocationLoop(BlockID head)
{
    if (m_keepsValuesInHeapFrame || (m_followsNumbersOutOfBytes && !m_followsMarkers) || m_interleaving || m_headOfTurnsLaidOut || m_checksEffects)
        return;
    std::optional<ArrayAllocationLoop> loop = ArrayAllocationLoopFinder(*this, head).find();
    if (!loop)
        return;
    LValue first = m_values[loop->counter.index()];
    LBasicBlock writtenHead = m_out.newBlock();
    LBasicBlock written = m_out.newBlock();
    LValue counterOfWrittenHead = m_out.phiIn(writtenHead, first->type());
    LValue counterOfWritten = m_out.phiIn(written, first->type());
    m_out.appendTo(blockFor(head));
    ValueContext allocation = contextOf(code().blockOf(loop->allocation), loop->allocation);
    if (std::optional<Pointer> profile = ArrayAllocationEmitter(*this).profileOfListsOfLengthAtSite(allocation.origin(), arrayStorageFormOf(ArrayStorage::Int32)))
        ArrayAllocationLoopEmitter(*this, *loop, *profile).emit(first, written, counterOfWritten);
    else {
        m_out.upsilon(first, counterOfWritten);
        m_out.jump(normalEdge(written));
    }
    if (m_hasFailed)
        return;
    m_out.appendTo(written);
    m_out.upsilon(counterOfWritten, counterOfWrittenHead);
    m_out.jump(normalEdge(writtenHead));
    m_blocks[head.index()] = writtenHead;
    m_values[loop->counter.index()] = counterOfWrittenHead;
}

} } } // namespace JSC::AOT::Typed

#endif // ENABLE(AOT)
