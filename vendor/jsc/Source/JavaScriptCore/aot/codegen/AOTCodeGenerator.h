/*
 * Copyright (C) 2026 Oven, Inc. All rights reserved.
 * SPDX-License-Identifier: BSD-2-Clause
 */

#pragma once

#if ENABLE(AOT)

#include "AOTBitVector.h"
#include "AOTBuildContext.h"
#include "AOTCode.h"
#include "AOTEffects.h"
#include "AOTEmitterList.h"
#include "AOTFacts.h"
#include "AOTHeaps.h"
#include "AOTIRProgram.h"
#include "AOTOperand.h"
#include "AOTOperationContext.h"
#include "AOTPlan.h"
#include "AOTRepresentationRules.h"
#include "AOTTypeArena.h"
#include <array>
#include <memory>
#include <optional>
#include <span>
#include <wtf/Function.h>
#include <wtf/HashMap.h>
#include <wtf/Noncopyable.h>

namespace JSC { namespace AOT {

class MentionList;
class StubCatalog;

namespace Typed {

struct CodeRecords;
struct FormAtPlace;

struct CodeGenerationInputs {
    const Program& program;
    const Facts& facts;
    const Plan& plan;
    const StubCatalog& stubCatalog;
    const AOTHeaps& heaps;
};

struct FunctionInputs {
    BuildContext& build;
    TypeArena& types;
    const CodeGenerationInputs& program;
    const Code& code;
    bool mayLeaveBarriersToLaterOnes { true };
};

struct PinnedValues {
    HashMap<LValue, LValue> wordsOfInt32Elements;
    HashMap<LValue, LValue> narrowWordsOfIntegers;
    LValue instance { nullptr };
    LValue instancePrefix { nullptr };
    LValue numberTag { nullptr };
    LValue notCellMask { nullptr };
    LValue cellCageBase { nullptr };
};

enum class GenerationResult : uint8_t { Failed, Generated, MustNotLeaveBarriers };

inline Machine::Origin machineOriginOf(ValueID id)
{
    return Machine::Origin(id ? id.index() + 1 : 0);
}

inline constexpr uint32_t firstOriginOfTerminators = 0xFFFFFE00;

inline Machine::Origin machineOriginOf(TerminatorKind kind)
{
    return Machine::Origin(firstOriginOfTerminators + static_cast<uint32_t>(kind));
}

inline ValueID valueOfOrigin(Machine::Origin origin)
{
    return origin && origin.bits() < firstOriginOfTerminators ? ValueID(origin.bits() - 1) : ValueID();
}

bool mayNameAccessorMadeByDefinition(const Program&, PropertyKeyID);
bool mayBeMadeByDefinitionOfAccessors(const Program&, const Plan&, FunctionID);

class CodeGenerator {
    WTF_MAKE_NONCOPYABLE(CodeGenerator);
public:
    CodeGenerator(const FunctionInputs&, Machine::Procedure&, CodeRecords&);
    ~CodeGenerator();

    GenerationResult run();

    const FunctionInputs& inputs() const LIFETIME_BOUND { return m_inputs; }
    BuildContext& build() { return m_inputs.build; }
    const Program& program() const { return m_inputs.program.program; }
    const Facts& facts() const { return m_inputs.program.facts; }
    const Plan& plan() const { return m_inputs.program.plan; }
    const Code& code() const { return m_inputs.code; }
    BlockID singlePredecessorOf(BlockID block) const { return m_singlePredecessors[block.index()]; }
    bool readsLowWordInRotatingIteration(ValueID unboxed) const { return m_rotatingIteration && std::ranges::contains(m_rotatingIteration->loop->ringReads, unboxed, &RotatingLoop::RingRead::unboxed); }
    LValue startOfRow(ValueID access) { return m_rotatingIteration ? startOfRowSlow(access) : nullptr; }
    LValue placeInRow(ValueID position) { return m_rotatingIteration ? placeInRowSlow(position) : nullptr; }
    ValueID findPristineTestAfter(ValueID typeTest) const;
    ValueID findStorageTestAfter(ValueID pristineTest, bool followsTypeTest = false) const;
    void noteHeaderTested(ValueID test, LBasicBlock passed, bool coversStorage = false) { m_headerTests.set(test.index(), HeaderTest { passed, coversStorage }); }
    bool isHeaderTested(ValueID test) const;
    bool isStorageTestedWith(ValueID pristineTest) const { return m_headerTests.get(pristineTest.index()).coversStorage; }
    bool leadsToInnerLoop(BlockID);
    ValueID testThatFoundElement;
    LValue elementFound { nullptr };
    CodeUnit unit() const { return code().unit(); }
    const Function& function() const;
    Machine::Procedure& procedure() { return m_proc; }
    const AOTHeaps& heaps() const { return m_inputs.program.heaps; }
    Output& out() LIFETIME_BOUND { return m_out; }
    PinnedValues& pinned() LIFETIME_BOUND { return m_pinned; }
    CodeRecords& records() { return m_records; }
    MentionList& mentions() { return m_mentions; }
    ValueID operationBeingGenerated() const { return m_operation ? m_operation->valueID() : ValueID(); }
    const OperationContext* contextBeingGenerated() const { return m_operation; }
    BlockID blockBeingGenerated() const { return m_operation ? m_operation->block() : BlockID(); }

    const Operation& operationAt(ValueID id) const LIFETIME_BOUND { return code().at(id); }
    Opcode opcodeOf(ValueID id) const { return code().at(id).opcode; }
    TypeID typeIDOf(ValueID id) const { return code().at(id).type; }
    Representation representationOf(ValueID id) const { return code().at(id).representation; }
    Type typeOf(ValueID id) const { return m_inputs.types.at(typeIDOf(id)); }

    bool suspends() const { return m_proc.traits().savesFrameOnSuspend; }
    bool hasHandlers() const { return code().hasHandlers(); }
    bool isLayingOutTurns() const { return !!m_headOfTurnsLaidOut; }
    bool mayThrowInPlace() const { return !isLayingOutTurns() || m_iterationMayThrowInPlace; }
    bool leavesTurnLaidOut(BlockID target) const { return m_headOfTurnsLaidOut && target != m_headOfTurnsLaidOut && !std::ranges::contains(m_turnLaidOut, target); }
    bool restartsUnrolledIteration(BlockID target) const { return leavesTurnLaidOut(target) && !(m_blockLeavingLoop && m_exitsOfUnrolledLoop.contains(target)); }
    bool isInLoop(BlockID block) const { return code().at(block).isInLoop; }
    bool mayStayRope(ValueID flatString) const { return m_ropeTolerantStrings.contains(flatString); }
    struct CarriedSubstring {
        ValueID string;
        BlockID head;
        BlockID block { };
        size_t place { 0 };
        LValue start { nullptr };
        LValue length { nullptr };
        ValueID cut { };
    };
    const CarriedSubstring* findCarriedSubstring(ValueID string) const
    {
        for (const CarriedSubstring& carried : m_carriedSubstrings) {
            if (carried.string == string)
                return &carried;
        }
        return nullptr;
    }
    bool carrySubstring(ValueID cut, LValue start, LValue length)
    {
        auto* carried = const_cast<CarriedSubstring*>(findCarriedSubstring(cut));
        if (!carried)
            return false;
        carried->start = start;
        carried->length = length;
        return true;
    }
    void forEachCarryingLoop(ValueID flatString, NOESCAPE const Invocable<void(BlockID head, LValue characters, LValue implFlags)> auto& functor) const
    {
        for (const LoopCarriedString& carried : m_loopCarriedStrings) {
            if (carried.string == flatString)
                functor(carried.head, carried.characters, carried.implFlags);
        }
    }
    struct CarriedKeysForm {
        bool areWide { false };
        bool areTagged { false };

        friend bool operator==(CarriedKeysForm, CarriedKeysForm) = default;
    };
    LValue keysOfCarriedTable(ValueID table) const
    {
        for (const LoopCarriedTable& carried : m_loopCarriedTables) {
            if (carried.table == table)
                return carried.keys;
        }
        return nullptr;
    }
    bool claimKeysOfCarriedTable(ValueID table, CarriedKeysForm form)
    {
        auto claimed = std::ranges::find(m_loopCarriedTables, table, &LoopCarriedTable::table);
        std::optional<CarriedKeysForm>& agreed = m_formsOfCarriedTables[claimed->group];
        if (!agreed)
            agreed = form;
        return *agreed == form;
    }
    void noteKeysOfCheckedTable(ValueID table, LValue keys)
    {
        auto noted = std::ranges::find(m_keysOfCheckedTables, table, &std::pair<ValueID, LValue>::first);
        if (noted != m_keysOfCheckedTables.end())
            noted->second = keys;
        else
            m_keysOfCheckedTables.append({ table, keys });
    }
    bool isStoredIntoByName(ValueID) const;
    bool takesOpenForm(const OperationContext&, StateOfKnowledge = StateOfKnowledge::Always) const;
    bool takesFormOfLoops(const OperationContext&, StateOfKnowledge = StateOfKnowledge::Always) const;
    bool paysForCodeInLine(BlockID block) const { return isInLoop(block); }
    bool runsRepeatedly(BlockID block) const { return isInLoop(block) || isFunctionCalledRepeatedly(); }
    bool isStepOfExactCounter(ValueID integer) const { return m_stepsOfExactCounters.contains(integer); }
    bool isFunctionCalledRepeatedly() const;
    bool isTrapOfProxy() const { return m_isTrapOfProxy; }
    bool isInRecursion(BlockID block) const { return code().callsItself() && code().at(block).frequency != BlockFrequency::Rare; }
    bool usesLoopForms(BlockID block) const { return (isInLoop(block) || isTrapOfProxy()) && code().at(block).frequency != BlockFrequency::Rare; }
    bool laterBarrierCovers(ValueID store) const { return m_inputs.mayLeaveBarriersToLaterOnes && code().marksOf(store).contains(SweepMark::LaterBarrierCovers); }
    void noteThatBarrierIsLeft(ValueID store) { m_storesThatLeftBarriers.set(store.index()); }
    bool barrierIsLeft(ValueID store) const { return m_storesThatLeftBarriers.get(store.index()); }
    bool barrierIsCountedOn(ValueID store) const { return code().barrierIsCountedOn(store); }
    void noteThatOwnerIsRememberedBehind(ValueID store)
    {
        if (barrierIsCountedOn(store)) [[unlikely]]
            m_storesBehindWhichOwnerIsRemembered.set(store.index());
    }
    bool mayHaveCollectedBehindBirthOf(ValueID allocation);
    void noteFirstStores(ValueID allocation, std::span<const ValueID> stores)
    {
        for (ValueID store : stores.first(stores.size() - 1))
            m_storesWithLaterOrderWord.set(store.index());
        m_lastFirstStores.append({ stores.back(), allocation });
    }
    bool laterStoreWritesOrderWord(ValueID store) const { return m_storesWithLaterOrderWord.get(store.index()); }
    ValueID takeAllocationFilledBy(ValueID store)
    {
        size_t index = m_lastFirstStores.findIf([&](const std::pair<ValueID, ValueID>& each) { return each.first == store; });
        if (index == notFound)
            return { };
        ValueID allocation = m_lastFirstStores[index].second;
        m_lastFirstStores.removeAt(index);
        return allocation;
    }
    bool ownerIsYoung(ValueID store) const { return !m_keepsValuesInHeapFrame && code().marksOf(store).contains(SweepMark::OwnerIsYoung); }
    bool laterFenceCovers(ValueID allocation) const { return !m_keepsValuesInHeapFrame && code().marksOf(allocation).contains(SweepMark::LaterFenceCovers); }
    bool definitionMakesAccessors(ValueID, BlockID) const;
    struct TableOfAccessors {
        ValueID lastDefinition;
        Vector<uint32_t, 16> keysAndFunctions;
        // The run time holds the order word of the object against the first and writes the second, unless the code knows them.
        uint32_t expectedOrderWord { 0 };
        std::optional<uint32_t> orderWord;
    };
    const TableOfAccessors* findTableOfAccessors(ValueID lastDefinition) const;
    bool isDeferredClosure(ValueID id) const { return isDeferredClosure(code().at(id)); }
    std::optional<ArrayStorage> kindOfListFoundInFrontOfTurnsLaidOut(ValueID list) const;
    bool liesInsideByQuestionInFrontOfTurnsLaidOut(ValueID read) const;
    bool leavesHoleToTestBehind(const ValueContext& read);
    bool deferCheckToTruthTest(const ValueContext& check);
    bool throwsRuntimeErrorImmediately(const Block&, std::span<const ValueID> errorAndFollowingOperations);
    ValueID checkDeferredToTruthTest(ValueID test) const { return m_truthTestWithCheck == test ? m_checkDeferredToTruthTest : ValueID(); }
    bool holeIsLeftToTestBehind(ValueID read) const { return m_elementsWhoseHolesAreLeftToTestsBehind.get(read.index()); }
    void noteNumberReadByPresenceTest(ValueID read, LValue number)
    {
        takeNumberReadByPresenceTest(read);
        m_numbersReadByPresenceTests.append({ read, number });
    }
    LValue takeNumberReadByPresenceTest(ValueID read)
    {
        LValue number = nullptr;
        m_numbersReadByPresenceTests.removeAllMatching([&](const std::pair<ValueID, LValue>& noted) {
            if (noted.first != read)
                return false;
            number = noted.second;
            return true;
        });
        return number;
    }
    void noteUntaggedElement(ValueID test, LValue untagged)
    {
        takeUntaggedElement(test);
        m_untaggedElements.append({ test, untagged });
    }
    LValue takeUntaggedElement(ValueID test)
    {
        LValue untagged = nullptr;
        m_untaggedElements.removeAllMatching([&](const std::pair<ValueID, LValue>& noted) {
            if (noted.first == test)
                untagged = noted.second;
            return noted.first == test;
        });
        return untagged;
    }
    LValue& wordWhoseHoleIsLeftToTestAtWork() { return m_wordWhoseHoleIsLeftToTestAtWork; }
    void noteWordAskedByMask(LValue word) { m_wordsAskedByMask.set(word->index()); }
    bool isWordAskedByMask(LValue word) const { return m_wordsAskedByMask.get(word->index()); }
    bool holdsByQuestionInFrontOfTurnsLaidOut(ValueID relation) const { return m_relationsAskedInFrontOfTurnsLaidOut.contains(relation); }
    std::optional<TypedArrayType> kindOfViewFoundInFrontOfTurnsLaidOut(ValueID view) const;
    LValue holdsDoublesAsReadInFrontOfTurnsLaidOut(ValueID list) const;
    bool isGenerated(ValueID id) const { return m_values[id.index()]; }
    bool mayReadNonOperand(ValueID);
    struct PushesInLoop {
        ValueID counter;
        ValueID bound;
        bool includesBound { false };
        uint32_t valuesPerIteration { 0 };
        ValueID startOfCounter;
    };
    bool hasArrayStorageTest(ValueID array);
    bool isPoppedInLoop(ValueID array);
    std::optional<PushesInLoop> findPushesInLoop(BlockID, ValueID array);
    LBasicBlock blockThatHoleLeavesTurnLaidOutBy();
    LBasicBlock optionalNumberHoleExit();
    void noteWordOfElementInTurnLaidOut(ValueID read, LValue word) { m_wordsOfElementsInTurnLaidOut.append({ read, word }); }
    bool asksBehindTurnsWhetherElementIsThere(ValueID read) const { return m_asksElementsBehindTurns && isTermOfSumOfElements(read); }
    void noteBoxedWordOfElementInTurns(LValue word) { m_boxedWordsOfElementsInTurns = m_boxedWordsOfElementsInTurns ? m_out.bitAnd(m_boxedWordsOfElementsInTurns, word) : word; }
    const PlacedSlot* slotOfScopeReadInPlaceOfClosure(ValueID id, const Operation& read) const
    {
        if (read.opcode != Opcode::GetDeferredClosureSlot) [[likely]]
            return nullptr;
        return slotOfScopeReadInPlaceOfClosureSlow(id, read);
    }
    void scheduleClosureLifetimeEnd(ValueID closure, ValueID call) { m_scheduledLifetimeEnds.append({ closure, call }); }
    const PlacedSlot* slotOfScopeOfClosureWithoutValue(ValueID closure) const { return closure == m_closureReadForItsScope ? m_slotOfScopeOfClosureRead : nullptr; }
    const Effects& effectsOf(const OperationContext& context LIFETIME_BOUND) const
    {
        if (!context.m_hasEffects)
            computeEffectsOf(context);
        return context.m_effects;
    }

    Operand get(ValueID id) { return get(id, code().at(id)); }
    LValue wordOf(ValueID id) const { return m_values[id.index()]; }
    void nameAgain(ValueID id, LValue lowered) { m_values[id.index()] = lowered; }
    bool keepsValuesInHeapFrame() const { return m_keepsValuesInHeapFrame; }
    bool checksEffects() const { return m_checksEffects; }
    bool callsEndVectors() const;
    void noteCopiesOfBigInts()
    {
        m_copiesBigIntsInRareBlocks = true;
        m_remakesValuesInRareBlocks = true;
    }
    ValueID asyncResultReturnedByStub(const Block&) const;
    ValueContext contextOf(BlockID block, ValueID id) const { return ValueContext(block, id, code().at(id), nullptr); }
    bool isConversionLeftToConcatenation(ValueID id) const { return id && id == m_conversionLeftToConcatenation; }
    bool isProductLeftToRemainder(ValueID id) const { return m_productsLeftToRemainders.get(id.index()); }
    Operand generateProductHere(BlockID, ValueID product);
    size_t remakeValuesInRareBlock(BlockID);
    void forgetRemadeValues(BlockID, size_t numberOfBigIntsInFrame);
    template<typename Functor>
    LValue withConversionLeftToConcatenation(const OperationContext& concatenation, const Functor& functor)
    {
        const ValueID id = m_conversionLeftToConcatenation;
        RELEASE_ASSERT(id);
        ValueContext conversion(concatenation.block(), id, code().at(id), handlerOf(concatenation.block()));
        Effects both = effectsOf(conversion);
        both.merge(effectsOf(concatenation));
        conversion.m_effects = both;
        declareAccessesOf(conversion);
        LValue result = functor(conversion);
        declareAccessesOf(concatenation);
        return result;
    }
    ValueID bodyEnteredAfterNewPromise(const Block&);
    ValueID fulfilledPromiseReturnedByStub(const Block&) const;
    std::span<const BlockID> order() const { return m_order.span(); }
    BlockID onlyPredecessorOf(BlockID block) const { return m_singlePredecessors[block.index()]; }
    bool blockDominates(BlockID above, BlockID below);
    uint32_t suspensionFreeRegionAt(const OperationContext&);
    uint32_t suspensionFreeRegionOf(ValueID id) const
    {
        uint32_t region = m_regionsBehindSuspensions[id.index()];
        return region ? region : m_regionsAtHeads[code().blockOf(id).index()];
    }
    BlockID nearestDominatorOf(BlockID);
    Operand getIn(ValueID id, Representation wanted)
    {
        if (wanted == Representation::Void)
            return { wanted, nullptr };
        const Operation& operation = code().at(id);
        if (isSameWord(operation.representation, wanted)) [[likely]]
            return { wanted, get(id, operation).value };
        return makeInWantedForm(id, operation, wanted);
    }
    bool holdsAnyNaN(ValueID id) const { return m_followsNumbersOutOfBytes && m_valuesHoldingAnyNaN.quickGet(id.index()); }
    bool mayComeToHoldAnyNaN(ValueID id) const { return m_followsNumbersOutOfBytes && !m_valuesReadForBitsOfNaN.quickGet(id.index()); }
    bool takesUndefinedForNaN(ValueID) const;
    bool takesAnyNaNIntoBytes(const Operation& store, uint32_t operandIndex) const { return !m_followsMarkers && takesAnyNaN(store, operandIndex); }
    Operand getWithAnyNaN(ValueID);
    bool isCarriedSum(ValueID id) const { return m_carriesSums && m_carriedSums.get(id.index()); }
    LValue integerOfCarriedSum(LValue number, bool isNotNegative = false);
    static constexpr int64_t biasOfCheckedSums = 1ll << 52;
    bool isUnboxedBySum(ValueID, const Operation&) const;
    bool isCheckedSum(ValueID id) const { return m_checksSums && m_checkedSums.get(id.index()); }
    LValue wordOfCheckedSum(ValueID);
    LValue noteWordOfCheckedSum(LValue word);
    LValue wordOfNumberInCheckedSum(LValue number);
    LValue numberOfCheckedWord(LValue word);
    bool isCarriedBoxed(ValueID id) const { return m_carriesParametersBoxed && m_parametersCarriedBoxed.quickGet(id.index()); }
    bool isCarriedUnboxed(ValueID id) const { return m_carriesParametersUnboxed && m_parametersCarriedUnboxed.quickGet(id.index()); }
    Representation carriedRepresentationOf(ValueID parameter) const
    {
        if (!m_carriesParametersBoxed && !m_carriesParametersUnboxed) [[likely]]
            return representationOf(parameter);
        return isCarriedBoxed(parameter) ? Representation::JSValue : representationOf(isCarriedUnboxed(parameter) ? code().onlyUserOf(parameter) : parameter);
    }
    struct ListStorage {
        ValueID list;
        BlockID block;
        bool isBehindCall { false };
        BlockID usualPredecessor;
        uint32_t usualSource { 0 };
        LValue butterfly { nullptr };
        LValue length { nullptr };
        LValue mode { nullptr };
    };
    ListStorage* listStorageBehindCall(BlockID);
    const ListStorage* listStorageForLength(ValueID) const;
    const ListStorage* listStorageForCall(BlockID) const;
    bool rotatesUnrolledIterationNumbers() const { return m_rotatesUnrolledIterationNumbers; }
    LValue numberOfInteger(LValue);
    LValue loopCarriedNumberOf(ValueID conversion) const
    {
        return m_loopCarriedNumbers.isEmpty() ? nullptr : m_phisOfLoopCarriedNumbers.get(conversion.index());
    }
    void findBoxesLeftToHandlers();
    void findBoxesOnlyTakenAsNumbers();
    uint32_t findLoopExitThatRenames(std::span<const ValueID>) const;
    bool isOnlyTakenAsNumber(ValueID box) const { return m_boxesOnlyTakenAsNumbers.get(box.index()); }
    bool isLeftToHandlers(ValueID id) const { return m_leavesBoxesToHandlers && m_boxesLeftToHandlers.get(id.index()); }
    Operand boxForHandler(ValueID box);
    ALWAYS_INLINE ValueID sumBoxedBy(const Operation& box) const
    {
        if (box.opcode != Opcode::Box || box.representation != Representation::JSValue || (m_followsNumbersOutOfBytes && !m_followsMarkers))
            return { };
        if (code().at(box.valueOperand()).representation != Representation::Double) [[likely]]
            return { };
        return sumBoxedBySlow(box);
    }
    bool waitsForBoxOfSum(ValueID, const Operation&) const;
    bool isRemainderOfBox(ValueID) const;
    bool isLeftToBackEdge(ValueID, const Operation&) const;
    Number settledNaN(Number);
    Number settleNaNOf(const ValueContext&, Number);
    void noteThatNumberIsNoNaN(const ValueContext&);
    bool takesNothingForNaN(const ValueContext&);
    ALWAYS_INLINE void define(const ValueContext& value, Operand result)
    {
        RELEASE_ASSERT(!value.isBranchCondition());
        defineValue(value.id(), value.representation(), result);
    }
    bool isOnlyBoxed(ValueID id) const
    {
        ValueID user = code().useCountOf(id) == 1 ? code().onlyUserOf(id) : ValueID();
        return user && !m_keepsValuesInHeapFrame && code().at(user).opcode == Opcode::Box && code().at(user).representation == Representation::JSValue;
    }
    bool isOnlyUsedAsIndex(ValueID id) const
    {
        const Operation& unboxed = code().at(id);
        if (unboxed.opcode != Opcode::Unbox || unboxed.representation != Representation::Double || m_keepsValuesInHeapFrame || code().useCountOf(id) != 1 || !code().onlyUserOf(id))
            return false;
        const Operation& access = code().at(code().onlyUserOf(id));
        if ((access.opcode != Opcode::GetTypedArrayElement && access.opcode != Opcode::PutTypedArrayElement) || access.positionOperand() != id || access.block() != unboxed.block() || access.isInsideView() || access.level() == KnowledgeLevel::Expected)
            return false;
        return code().at(unboxed.valueOperand()).representation == Representation::JSValue && !isCarriedBoxed(unboxed.valueOperand()) && !isCarriedUnboxed(unboxed.valueOperand());
    }
    void defineBoxed(const ValueContext& value, Boxed result)
    {
        RELEASE_ASSERT(!value.isBranchCondition());
        defineValue(value.id(), Representation::JSValue, result);
        m_valuesDefinedBoxed.set(value.id().index());
    }
    void forgetBoxed(ValueID id)
    {
        if (m_valuesDefinedBoxed.get(id.index())) [[unlikely]]
            m_valuesDefinedBoxed.clear(id.index());
    }
    ALWAYS_INLINE std::optional<Boxed> findBoxed(ValueID id) const { return m_valuesDefinedBoxed.get(id.index()) && m_values[id.index()] ? std::optional { Boxed(m_values[id.index()]) } : std::nullopt; }
    void defineTest(const ValueContext&, Condition);
    void defineResults(const ValueContext&, std::span<const Operand>);
    Operand resultAt(ValueID producer, uint32_t index) const;
    void defineParameter(ValueID parameter, Operand);
    bool goesOnInBlockOfEntry(BlockID id) const { return id == m_onlyEntryBlock && !m_firstBlockHasOtherWaysIn; }
    void defineParameterAsPassed(ValueID parameter, Operand);
    void goOnInBlockOfEntry(BlockID);

    LBasicBlock blockFor(BlockID) const;
    BlockEdge edgeTo(const TerminatorContext&, uint32_t targetIndex, std::span<const Operand> declaredResults = { });
    BlockEdge edgeThatMayPassArguments(const TerminatorContext&, const Edge&, std::span<const Operand> declaredResults);
    std::optional<BlockEdge> edgeThatBringsNothing(EdgeID);
    BlockEdge edgeWithoutArguments(const Edge&);
    std::optional<EdgeID> findEdgeIfAbsent(const ValueContext& lookup);
    void jumpIfAbsent(EdgeID);
    enum class StepTest : bool { IsDone, HasEntry };
    std::optional<BlockEdge> edgeAfterLastStep(const ValueContext& step, uint32_t indexOfTest, StepTest = StepTest::IsDone);
    void findStepsReadElsewhere();
    void expectOtherJumps(BlockID block) { m_blocksWithOtherJumps.set(block.index()); }
    bool endsLoopInBlock(BlockID block) const { return findLoopExit(block); }
    bool canBeValueTableJoin(BlockID) const;
    bool canLoadFromTable(ValueID parameter) const { return !isCarriedBoxed(parameter) && !findCarriedSubstring(parameter); }
    void jumpToJoin(BlockID, std::span<const Operand> passed);
    ValueID testOfBranch(BlockID id) const { return testReadByBranchAlone(id, code().at(id).terminator); }
    bool isTakenIntoSwitchInFront(BlockID block) const { return m_switchesTakenIntoSwitchInFront.get(block.index()); }
    void noteSwitchTakenIntoSwitchInFront(BlockID block) { m_switchesTakenIntoSwitchInFront.set(block.index()); }
    void jumpTo(const TerminatorContext&, uint32_t targetIndex, std::span<const Operand> declaredResults = { });
    ALWAYS_INLINE bool mayHaveUnlikelySide(const TerminatorContext& terminator) const
    {
        static constexpr OpcodeSet testsWithUnlikelySide { Opcode::LogicalNot, Opcode::ToBoolean, Opcode::StrictEq, Opcode::Eq, Opcode::Parameter, Opcode::IsSlotFilled };
        return terminator.kind() == TerminatorKind::Branch && testsWithUnlikelySide.contains(opcodeOf(terminator->conditionOperand()));
    }
    void markUnlikelySide(const TerminatorContext&, BranchTargets&) const;
    void passHandlerArguments(const Edge& handler);

    void generateBranchCondition(const TerminatorContext&, ValueID condition, BranchTargets);

    struct ComparisonWithLiteral {
        BlockID block;
        ValueID subject;
        StringID literal;
    };
    struct LiteralChain {
        Vector<ComparisonWithLiteral, 8> comparisons;
        Vector<std::pair<BlockID, ValueID>, 4> names;
        bool goesByTable { false };
    };
    std::optional<LiteralChain> findLiteralChain(BlockID) const;
    struct SymbolChain {
        ValueID subject;
        VariableID first;
        Vector<BlockID, 16> blocks;
    };
    std::optional<SymbolChain> findSymbolChain(BlockID) const;
    BlockEdge edgeOutOf(BlockID, uint32_t targetIndex);
    void generateName(BlockID, ValueID);
    ValueID readLeftToBranchOnItsTruth(BlockID id, std::span<const ValueID> values, ValueID test)
    {
        if (!test || values.size() < 2 || values.back() != test)
            return { };
        return readLeftToBranchOnItsTruthSlow(id, values, test);
    }
    ValueID readLeftToBranchOnItsTruthSlow(BlockID, std::span<const ValueID> values, ValueID test);
    struct WaysOfTruth {
        BranchTargets targets;
        bool areOfObjectAndNothing { false };
    };
    std::optional<WaysOfTruth> waysOfTruthOf(const ValueContext& read) const;
    bool isReadAgainBehindItsOwnTruthAlone(const ValueContext& read) const;
    bool isGuardedByUndefinedTest(const ValueContext& read) const;
    void generateReturnedCall(const TerminatorContext&, ValueID call);

    template<typename T> T& emitter();

    Subject subjectOf(const OperationContext&) const;
    COLD NEVER_INLINE void fail(const OperationContext&, InternalErrorKind, const String& detail = { });
    void failAtLimit(const OperationContext&, LimitID, uint64_t needed);
    bool hasFailed() const { return m_hasFailed; }

    enum class FillsCellOfHeap : bool { No, Yes };
    class InitializationScope {
        WTF_MAKE_NONCOPYABLE(InitializationScope);
    public:
        explicit InitializationScope(CodeGenerator&, FillsCellOfHeap = FillsCellOfHeap::Yes);
        ~InitializationScope();

    private:
        CodeGenerator& m_generator;
    };

    bool isInitializingCell() const { return m_initializationDepth; }
    bool& owesFenceBehindStores() { return m_owesFenceBehindStores; }

private:
    struct EmittersMade {
#define AOT_DECLARE_EMITTER_POINTER(Class) Class* pointerTo##Class { nullptr };
        FOR_EACH_AOT_EMITTER(AOT_DECLARE_EMITTER_POINTER)
#undef AOT_DECLARE_EMITTER_POINTER
    };
    struct ResultRange {
        static constexpr uint32_t none = UINT32_MAX;

        explicit operator bool() const { return first != none; }

        uint32_t first { none };
        uint32_t count { 0 };
    };
    struct WayIntoBlock {
        BlockID to;
        BlockID from;
    };
    struct SubtreeOfDominators {
        uint32_t first;
        uint32_t size;
    };
    using OperationDispatchers = std::array<void (*)(CodeGenerator&, const ValueContext&), numberOfEnumerators<Opcode>>;
    using TerminatorDispatchers = std::array<void (*)(CodeGenerator&, const TerminatorContext&), numberOfEnumerators<TerminatorKind>>;

    template<typename T> T& makeEmitter();
    bool isDeferredClosure(const Operation& definition) const
    {
        if (definition.opcode != Opcode::NewClosure && definition.opcode != Opcode::Narrowed) [[likely]]
            return false;
        return isDeferredClosureSlow(definition);
    }
    bool isDeferredClosureSlow(const Operation&) const;
    bool isLeftToDefinitionOfAccessors(BlockID, ValueID closure) const;
    struct DefinitionOfAccessor {
        ValueID object;
        LayoutID layout;
        FieldIndex field;
        bool knowsOrderWord { false };
        Vector<uint32_t, 4> keysAndFunctions;
        Vector<ValueID, 4> values;
    };
    bool mayLeaveClosuresToTables(BlockID) const;
    bool mayLeaveClosureToTable(BlockID, ValueID closure) const;
    std::optional<DefinitionOfAccessor> findDefinitionOfAccessor(BlockID, ValueID);
    void findTablesOfAccessors(BlockID);
    bool isLeftToTableOfAccessors(BlockID, ValueID);
    BlockID m_blockWhoseTablesOfAccessorsAreFound;
    Vector<TableOfAccessors, 1> m_tablesOfAccessors;
    BitVector m_valuesLeftToTables;
    const PlacedSlot* slotOfScopeReadInPlaceOfClosureSlow(ValueID, const Operation&) const;
    ValueID m_closureReadForItsScope;
public:
    ValueID m_reservationThatBirthHasServed;
    ValueID m_literalLeftToSpreadRightBehind;
    ValueID m_appendOfRestList;
    LValue bearLiteralAsWritten(BlockID, ValueID literal);
    std::span<const std::pair<ValueID, ValueID>> usersOfLiteralInBlock(BlockID, ValueID literal);
    bool isLiteralStoredIntoByName(BlockID, ValueID literal);
    bool pushesElements();
    bool pushesOnto(ValueID list);
    bool isLiteralHeldAcrossSuspension(BlockID, ValueID literal);
private:
    void listUsersOfLiterals(BlockID);
    BlockID m_blockWhoseUsersOfLiteralsAreListed;
    Vector<std::pair<ValueID, ValueID>> m_usersOfLiteralsInBlock;
    Vector<ValueID> m_literalsStoredIntoByName;
    std::optional<bool> m_pushesElements;
    std::optional<Vector<uint32_t, 4>> m_listsPushedOnto;
    Vector<ValueID> m_literalsHeldAcrossSuspensions;
    struct LoopCarriedString {
        ValueID string;
        BlockID head;
        LValue characters;
        LValue implFlags;
    };
    struct LoopCarriedNumber {
        ValueID parameter;
        BlockID head;
        ValueID conversion;
        size_t place;
        LValue phi;
    };
    struct LoopCarriedTable {
        ValueID table;
        BlockID block;
        size_t place;
        LValue keys;
        size_t group;
    };
    BlockID usualEntranceOf(BlockID) const;
    void findKeysCheckedTwice();
    struct RowCount {
        ValueID array;
        uint32_t mask { 0 };
        uint32_t header { 0 };
        static constexpr ptrdiff_t offsetOfArray = sizeof(uint64_t);
        static constexpr ptrdiff_t size = 2 * sizeof(uint64_t);
    };
    struct RowGuard {
        BlockID presenceBlock;
        Vector<BlockID, 4> checkBlocks;
        BlockID continuation;
        ValueID row;
        Vector<ValueID, 4> names;
        Vector<LValue, 4> checkedNames;
        ValueID array;
        ValueID position;
        ValueID bound;
        BlockID preheader;
        RowCount asked;
        unsigned count { 0 };
        bool precedesOther { false };
        size_t numberOfSharedNames { 0 };
        LBasicBlock checked { nullptr };
        LBasicBlock joinBlock { nullptr };
        LValue joinedRow { nullptr };
        ScopeFork scope { };
    };
    struct CheckedRows {
        Vector<RowGuard> guards;
        Vector<RowCount, 2> counts;
        Machine::StackSlot* slotOfCounts { nullptr };
        BitVector changingBlocks;
        BitVector blocksBeforeChangingLoops;
        Vector<std::pair<ValueID, bool>, 2> unescapedArrays;
    };
    struct KindTried {
        BlockID start;
        BlockID other;
        Vector<BlockID, 2> tests;
        Vector<BlockID, 2> failures;
        Vector<BlockID, 2> preheaders;
        LBasicBlock failed { nullptr };
        LBasicBlock blockOfOther { nullptr };
    };
    struct KindsTried {
        Vector<KindTried> kinds;
        Machine::StackSlot* slot { nullptr };
        size_t testing { notFound };
    };
    enum class TriedFirst : int32_t { Int32s, Doubles, Int32sAlways };
    void findKindsTried();
    std::optional<KindTried> findKindTriedAt(BlockID test);
    bool isReadAfterFailure(const KindTried&);
    TypedPointer kindTriedAddress(size_t place);
    void enterBlockWithKindsTried(BlockID);
    void beginKindsTried(const TerminatorContext&);
    void endKindTried();
    void findRowGuards();
    enum class RowKind : uint8_t { Numbers, Doubles, Any };
    std::optional<RowGuard> findRowGuardAt(BlockID, RowKind);
    bool findLoopOfRows(RowGuard&);
    bool isReadAfterRejoin(const RowGuard&);
    std::optional<BitVector> blocksOfLoop(BlockID head);
    bool mayChangeRows(BlockID, ValueID, const Operation&);
    bool mayChangeRows(const OperationContext&) const;
    bool mayChangeRows(BlockID);
    bool storesNumberInPlace(const OperationContext&) const;
    bool changesRowsByCalls(const OperationContext&);
    bool isArrayWithoutRows(ValueID);
    ValueID withoutNames(ValueID) const;
    TypedPointer rowCountAddress(unsigned count, ptrdiff_t offset = 0);
public:
    bool mustZeroRowCounts(const OperationContext& context) const { return m_rows && storesNumberInPlace(context); }
    void zeroRowCounts();
    bool watchesCalls() const { return m_watchesCalls; }
    void zeroCountsAtCall(const Effects& effects)
    {
        if (m_rows)
            zeroCountsAtCallSlow(effects);
    }
private:
    void zeroCountsAtCallSlow(const Effects&);
    static bool mayChangeRows(const Effects&);
    void enterBlockWithRows(BlockID);
    void beginTerminatorWatched(const TerminatorContext&);
    void endTerminatorWatched();
    void beginRowGuards(const TerminatorContext&);
    void joinAfterChecks(RowGuard&);
    RowGuard* findGuardContinuingIn(BlockID);
    const RowGuard* findCheckingGuard(BlockID id) const { return !m_rows ? nullptr : findCheckingGuardSlow(id); }
    const RowGuard* findCheckingGuardSlow(BlockID) const;
    void findLoopCarriedTables();
    void findCarriedListStorages();
    void carryListStorageFrom(uint32_t storage, BlockID, HashSet<uint64_t>& joinsOfLists);
    bool isBackEdgeOfSimpleLoop(BlockID from, BlockID head);
    bool isJoinWithRareCode(BlockID) const;
    bool isKnownAtEveryEdgeInto(BlockID, ValueID list);
    void passListStorages(const Edge&);
    Vector<ListStorage, 4> m_listStorages;
    Vector<std::pair<BlockID, uint32_t>, 4> m_listStoragesByBlock;
    Vector<std::pair<ValueID, uint32_t>, 4> m_lengthsOfListStorages;
    Vector<std::pair<BlockID, uint32_t>, 4> m_callsOnListStorages;
    Vector<uint32_t> m_regionsAtHeads;
    Vector<uint32_t> m_regionsAtEnds;
    Vector<uint32_t> m_regionsBehindSuspensions;
    Vector<LoopCarriedTable, 2> m_loopCarriedTables;
    Vector<std::optional<CarriedKeysForm>, 2> m_formsOfCarriedTables;
    Vector<std::pair<ValueID, LValue>, 2> m_keysOfCheckedTables;
    void noteIndexOfKey(ValueID);
    void findRopeTolerantStrings();
    void findLoopCarriedNumbers();
    void findCarriedSubstrings();
    bool canCarrySubstring(BlockID head, size_t place, Vector<CarriedSubstring, 4>&);
    bool isLeftOfCarriedSubstring(ValueID, BlockID head, Vector<CarriedSubstring, 4>&);
    Vector<CarriedSubstring, 4> m_carriedSubstrings;
    Vector<LoopCarriedNumber, 4> m_loopCarriedNumbers;
    using IndexMap = HashMap<uint32_t, size_t, IntHash<uint32_t>, WTF::UnsignedWithZeroKeyHashTraits<uint32_t>>;
    IndexMap m_firstLoopCarriedNumbers;
    HashMap<uint32_t, LValue, IntHash<uint32_t>, WTF::UnsignedWithZeroKeyHashTraits<uint32_t>> m_phisOfLoopCarriedNumbers;
    Vector<ValueID, 4> m_ropeTolerantStrings;
    Vector<LoopCarriedString, 4> m_loopCarriedStrings;
public:
private:
    Vector<std::pair<ValueID, ValueID>, 2> m_scheduledLifetimeEnds;
    const PlacedSlot* m_slotOfScopeOfClosureRead { nullptr };
    void computeEffectsOf(const OperationContext&) const;
    bool hasResults(size_t indexOfValue) const { return !m_resultRanges.empty() && m_resultRanges[indexOfValue]; }
    FormAtPlace sayFormNamedFor(const OperationContext&, StateOfKnowledge) const;
    bool recordSitesWithoutCode();
    void orderBlocks();
    bool isProvenToDominate(BlockID home, BlockID user) const { return m_userOfHomesProven == user && m_homesProven[home.index() % m_homesProven.size()] == home; }
    void verifyThatDefinitionDominates(ValueID, BlockID home, BlockID user);
    void verifyThatKeptValueIsNamedInThisStretch(ValueID);
    bool dominates(BlockID home, BlockID user);
    void findDominators();
    void numberDominatorTree();
    void createBlocks();
    void createPhis();
    bool isReadByUnboxAlone(BlockID home, ValueID parameter) const;
    bool isUnboxedBeforeJoin(BlockID home, size_t place, Representation) const;
    bool isReachedWithoutCalls(BlockID from, BlockID to) const;
    bool loopMaySuspend(BlockID head, const BitVector& suspendingBlocks);
    void findSuspensionFreeRegions();
    bool isReadByBoxedSumAlone(BlockID home, ValueID parameter) const;
    bool unboxesNumber(const Operation&) const;
    ValueID boxPassedToJoin(BlockID from, ValueID argument) const;
    bool mayCarryNarrowInteger(BlockID home, ValueID parameter);
    void widenCarriedIntegers(const Block&);
    struct CarriedSum;
    void lookForCarriedSums();
    NEVER_INLINE void tryCarrySum(ValueID parameter);
    bool followCarriedSum(CarriedSum&) const;
    std::optional<double> greatestNumberOfTurns(BlockID head);
    uint32_t endOfLoop(BlockID head);
    bool callsWithin(BlockID head);
    bool isReadInLoops(const CarriedSum&);
    void carrySums();
    bool carriesSum(BlockID head) const;
    std::optional<double> maxIterationsForCarriedSums(BlockID head);
    void takeIntegersOfCarriedSums(const Block&);
    static bool isCarriedNarrow(Representation representation, LValue lowered) { return representation == Representation::OptionalInt64 && lowered && lowered->opcode() == Machine::Phi && lowered->type() == Machine::Int32; }
    bool isReadByBoxAlone(BlockID home, ValueID parameter, unsigned stepsLeft);
    size_t placeAmongJumpArguments(BlockID home, ValueID parameter);
    HashMap<ValueID, uint32_t> m_placesAmongJumpArguments;
    BitVector m_blocksOfJumpArguments;
    ValueID sumBoxedBySlow(const Operation& box) const;
    void followNumbersOutOfBytes();
    bool letsAnyNaNInto(ValueID parameter);
    bool carriesAnyNaN(BlockID head) const;
    bool goesOnBehindJump(size_t positionInOrder) const;
    bool leavesOutBlockThatNothingLeadsTo(BlockID);
    bool isWordBits(ValueID) const;
    std::span<const ValueID> valuesWithBitsAtFirstUses(BlockID, std::span<const ValueID>, Vector<ValueID>& inOrderOfUses);
    void generateBlock(BlockID id) { generateBlock(id, code().at(id)); }
    void generateBlock(BlockID, const Block&);
    void enterBlockOfBodyWithHeapFrame(BlockID, const Block&);
    ValueID testReadByBranchAlone(BlockID, const Terminator&) const;
    ValueID findNextHeaderTest(ValueID test, Opcode) const;
    std::optional<uint32_t> constantMask(ValueID) const;
    enum class LooksBehindJoins : bool { No, Yes };
    std::optional<bool> unlikelyAnswer(ValueID test, LooksBehindJoins) const;
    std::optional<bool> unlikelyJoinResult(ValueID parameter) const;
    bool isInEqualityChain(ValueID test, bool isNegated) const;
    bool isReadOffLinkedEntry(ValueID) const;
    bool comparesLinkedEntry(ValueID test) const;
    bool isOnUnlikelySide(BlockID) const;
    ValueID testReadByBranchBehindJumpAlone(BlockID, const Block&) const;
    bool isAwaitedAtOnce(const Operation& call, std::span<const ValueID> valuesOfBlock, size_t index) const;
    void generateValue(BlockID, ValueID, const Operation&, bool isAwaitedAtOnce, std::span<const ValueID> operationsBehind);
    void generateTerminator(BlockID, const Block&, bool generatesCondition);
    void generate(const ValueContext&);
    void generateWatched(const ValueContext&);
    void endScheduledLifetimes(const ValueContext&);
    void declareAccessesOf(const OperationContext& context)
    {
        if (m_checksAllocation) [[unlikely]]
            declareAccessesSlow(context);
    }
    void declareAccessesSlow(const OperationContext&);
    static const OperationDispatchers& operationDispatchers();
    void dispatch(const ValueContext& value) { m_operationDispatchers[static_cast<size_t>(value.opcode())](*this, value); }
    void dispatchWatched(const ValueContext&);
    template<Opcode> void dispatchOperation(const ValueContext&);
    static const TerminatorDispatchers& terminatorDispatchers();
    void dispatch(const TerminatorContext& terminator) { m_terminatorDispatchers[static_cast<size_t>(terminator.kind())](*this, terminator); }
    template<TerminatorKind> void dispatchTerminator(const TerminatorContext&);

    ALWAYS_INLINE const Edge* handlerOf(BlockID block) const
    {
        // What is made in a landing pad for the parameters of the handler must not lead back to the pad.
        if (m_isPassingHandlerArguments || m_isAheadOfWhatMayThrow)
            return nullptr;
        if (block == m_blockOfCachedHandler) [[likely]]
            return m_cachedHandler;
        return handlerEdgeOf(block, code().at(block));
    }
    ALWAYS_INLINE const Edge* handlerEdgeOf(BlockID id, const Block& block) const
    {
        if (!block.handler) [[likely]]
            return nullptr;
        EdgeID handler = code().handlerOf(id);
        return handler ? &code().at(handler) : nullptr;
    }
    ALWAYS_INLINE Operand get(ValueID id, const Operation& operation)
    {
        Representation representation = operation.representation;
        BlockID home = operation.block();
        BlockID user = blockBeingGenerated();
        bool isNumber = representation == Representation::Double || representation == Representation::OptionalDouble;
        bool hasValue = representation != Representation::Unchosen && representation != Representation::Void && home;
        if (hasValue && !isNumber && !m_keepsValuesInHeapFrame && (user == home || home == m_onlyEntryBlock || isProvenToDominate(home, user))) [[likely]] {
            if (LValue lowered = m_values[id.index()]) [[likely]]
                return { representation, lowered };
        }
        return getSlow(id, operation);
    }
    BitVector m_elementsWhoseHolesAreLeftToTestsBehind;
    ValueID m_truthTestWithCheck;
    ValueID m_checkDeferredToTruthTest;
    Vector<std::pair<ValueID, LValue>, 2> m_untaggedElements;
    LValue m_wordWhoseHoleIsLeftToTestAtWork { nullptr };
    BitVector m_wordsAskedByMask;
public:
    struct ElementPairCopy {
        ValueID lowerRead;
        ValueID upperRead;
        ValueID lowerStore;
        ValueID upperStore;
        ValueID firstRead;
        ValueID firstStore;
        LValue word { nullptr };
    };
    Vector<ElementPairCopy, 2>& elementPairCopies() { return m_elementPairCopies; }
    bool isFollowedByAccessToSameView(ValueID access);
private:
    Vector<ElementPairCopy, 2> m_elementPairCopies;
    bool m_hasLookedForAccessesToSameView { false };
    bool m_someAccessIsFollowedByOneToSameView { false };
    BitVector m_accessesFollowedByOneToSameView;
    bool someAccessIsFollowedByOneToSameView();
    HashMap<uint32_t, ValueID, DefaultHash<uint32_t>, WTF::UnsignedWithZeroKeyHashTraits<uint32_t>> m_elementsMadePresentAtHeadsOfBlocks;
    Operand getSlow(ValueID, const Operation&);
    Operand zeroInPlaceOfValueOfFailedCode(Representation);
    Operand getNumberInFormKept(ValueID, LValue lowered);
    COLD NEVER_INLINE void failAtNumberOrNothingReadForItsBits(ValueID);
    COLD NEVER_INLINE void reportBoxedNumberUse(ValueID);
    Operand makeInWantedForm(ValueID, const Operation&, Representation wanted);
    static constexpr OpcodeSet constantsWithoutCode { Opcode::Undefined, Opcode::Null, Opcode::Absent, Opcode::Boolean, Opcode::Integer, Opcode::Double };
    Operand makeConstant(ValueID, const Operation&);
    ALWAYS_INLINE void defineValue(ValueID id, Representation representation, Operand operand)
    {
        if (m_definitionTaken) [[unlikely]] {
            *m_definitionTaken = operand;
            return;
        }
        RELEASE_ASSERT(operand.representation == representation);
        if (operand.representation == Representation::Void)
            return;
        LValue& lowered = m_values[id.index()];
        RELEASE_ASSERT(!lowered && operand.value && operand.value->type() == machineTypeOf(operand.representation));
        lowered = operand.value;
    }
    BlockEdge edgeLeavingTurnLaidOut(const Edge&);
    BlockEdge edgeThatPassesArguments(const TerminatorContext&, const Edge&, std::span<const Operand> declaredResults);
    void passArguments(const Edge&, std::span<const ValueID> parameters, std::span<const Operand> declaredResults);
    void passArgument(ValueID parameter, Operand);
    void failToPassArgument(ValueID parameter, Representation found, Representation wanted);
    bool currentBlockIsOpen() const;
    struct SumOfIntegers {
        struct EarlierTerm {
            ValueID sum;
            ValueID termAsNumber;
            ValueID term;
            bool isSubtracted { false };
        };
        size_t indexOfParameter { 0 };
        ValueID sum;
        ValueID termAsNumber;
        ValueID term;
        LValue added { nullptr };
        bool termIsElementOfList { false };
        LValue base { nullptr };
        LValue takenOver { nullptr };
        bool termIsInvariant { false };
        LValue invariantTerm { nullptr };
        bool isVectorizable { true };
        double largestBase { 0x1p52 };
        LValue baseAtExit { nullptr };
        bool isSubtracted { false };
        Vector<EarlierTerm, 1> earlierTerms;
        bool isReadInIterations { false };
        LValue wordOfBase { nullptr };
        int64_t largestTerm { 0 };
        bool termIsSum { false };
        std::optional<size_t> indexOfRunningInteger;
        bool subtractsSomeTerm() const { return isSubtracted || std::ranges::any_of(earlierTerms, &EarlierTerm::isSubtracted); }
    };
    struct BoundAskedInFront {
        ValueID read;
        ValueID length;
        int64_t most { 0 };
    };
    struct ListAskedForKind {
        ValueID list;
        ArrayStorage kind { ArrayStorage::Other };
        bool isStoredInto { false };
        bool hasOneKind { false };
        bool otherKindsAreNotAsked { false };
    };
    struct KindToldToReads {
        ValueID list;
        ValueID holdsDoubles;
        uint32_t numberOfReads { 0 };
    };
    struct LoopCarriedValueStore {
        size_t indexOfParameter { 0 };
        ValueID loopCarriedValue;
        ValueID box;
        ValueID store;
    };
    struct SteppedIndex {
        size_t indexOfParameter { 0 };
        int64_t step { 0 };
        int64_t offset { 0 };
        ValueID length;
    };
    struct ExactCounter {
        size_t indexOfParameter { 0 };
        int64_t mostStepped { 0 };
    };
    struct CountedLoop {
        size_t positionOfHead { 0 };
        Vector<BlockID, 4> turn;
        Vector<size_t, 4> positionsOfTurn;
        ValueID counter;
        ValueID bound;
        Opcode relation { Opcode::Less };
        int64_t step { 1 };
        bool testsAtEnd { false };
        int64_t addedBeforeTest { 0 };
        int64_t mostTurns { 0 };
        BlockID asking;
        bool mayComeBack { false };
        bool carriesJoinedValue { false };
        ValueID poll;
        Vector<ValueID, 2> flatStrings;
        bool turnsForWideTextsFollow { false };
        bool asksTextsForWide { false };
        Vector<SumOfIntegers, 2> sumsOfIntegers;
        Vector<ExactCounter, 2> exactCounters;
        Vector<ValueID, 4> stepsOfExactCounters;
        Vector<LoopCarriedValueStore, 2> loopCarriedValueStores;
        Vector<ListAskedForKind, 2> listsAskedForKind;
        bool asksListsForAnotherKind() const { return std::ranges::any_of(listsAskedForKind, [](const ListAskedForKind& asked) { return !asked.hasOneKind; }); }
        Vector<ValueID, 2> listsWhoseKindIsRead;
        Vector<KindToldToReads, 2> kindsToldToReads;
        bool secondTurnsGoByKindsRead { false };
        Vector<ValueID, 2> viewsAskedForKind;
        Vector<BoundAskedInFront, 2> boundsAskedInFront;
        Vector<ValueID, 2> relationsAskedInFront;
        uint8_t rowCountsAsked { 0 };
        Vector<ValueID, 2> lengthsHeldAgainstBound;
        Vector<SteppedIndex, 2> steppedIndexes;
        unsigned numberOfOperations { 0 };
        bool holdsProductSum { false };
        Vector<ValueID, 2> accessesUnderCounterBelowBound;
        Vector<ValueID, 2> relationsOfCounterBelowBound;
        bool conditionIsTestedOnEntry { false };
        TypedArrayType kindAskedOfView { NotTypedArray };
        bool holesLeaveTurns { false };
        unsigned numberOfSlotStores { 0 };
        bool storesIntoSlots { false };
        bool storesIntoLists { false };
        bool rotatesNumbers { false };
        bool asksListsReadAndListsStoredInto { false };
        bool sumsAreTakenOverBehindStretches { false };
        bool layoutWithoutQuestionFollows { false };
        bool isTooLongToUnroll { false };
        bool storesAheadOfTests { false };
    };
    enum class LaneSource : uint8_t { Parameter, IntegerParameter, Conversion, Bytes, Load, Arithmetic, Store };
    struct LanePair {
        LaneSource source { LaneSource::Parameter };
        ValueID first;
        ValueID second;
        ValueID later;
        size_t position { 0 };
        bool firstIsRead { false };
        bool secondIsRead { false };
        LValue vector { nullptr };
    };
    struct LanePlan {
        const LanePair* pairWith(ValueID value) const
        {
            auto found = std::ranges::find_if(pairs, [&](const LanePair& pair) { return pair.first == value || pair.second == value; });
            return found == pairs.end() ? nullptr : &*found;
        }
        LanePair* pairWith(ValueID value) { return const_cast<LanePair*>(std::as_const(*this).pairWith(value)); }

        Vector<LanePair, 16> pairs;
        Vector<LanePair, 8> invariants;
        Vector<std::pair<ValueID, LValue>, 2> spreadWords;
        Vector<ValueID, 8> parametersHoldingAnyNaN;
    };
    enum class WideLanes : uint8_t { Bytes, Halfwords, Words, Numbers };
    struct ElementIndex {
        ValueID base;
        int64_t offset { 0 };
    };
    struct WideReduction {
        size_t indexOfParameter { 0 };
        ValueID result;
        ValueID term;
        Opcode opcode { Opcode::Add };
        LValue vector { nullptr };
    };
    struct WideSum {
        enum class Terms : uint8_t { NarrowWords, Words, BoxedWords };
        size_t indexOfParameter { 0 };
        ValueID sum;
        ValueID termAsNumber;
        ValueID term;
        Terms terms { Terms::Words };
        LValue vector { nullptr };
    };
    struct WideChoice {
        ValueID parameter;
        ValueID test;
        ValueID whenTrue;
        ValueID whenFalse;
    };
    struct WideLoop {
        const WideChoice* choiceOf(ValueID parameter) const
        {
            auto found = std::ranges::find(choices, parameter, &WideChoice::parameter);
            return found == choices.end() ? nullptr : &*found;
        }

        WideLanes lanes { WideLanes::Numbers };
        Vector<std::pair<size_t, int64_t>, 4> steps;
        Vector<ValueID, 8> scalars;
        Vector<int64_t, 8> stepsOfScalars;
        Vector<ValueID, 16> computed;
        Vector<ValueID, 8> accesses;
        Vector<ValueID, 4> accessesComparedWithLength;
        Vector<ValueID, 4> words;
        Vector<ValueID, 4> widenedElements;
        Vector<std::pair<ValueID, int64_t>, 2> steppedWords;
        Vector<LValue, 2> splatsOfSteppedWords;
        struct StepsOfLanes {
            int64_t step;
            unsigned group;
            LValue vector;
        };
        Vector<StepsOfLanes, 4> stepsOfLanes;
        Vector<std::pair<ValueID, int64_t>, 4> indexParameters;
        Vector<std::pair<ValueID, int64_t>, 2> relationsHeldBeforeLoop;
        Vector<ValueID, 2> numbersTested;
        Vector<ValueID, 2> invariantsTested;
        Vector<std::pair<ValueID, LValue>, 2> reciprocals;
        LValue signs { nullptr };
        LValue magnitudes { nullptr };
        Vector<WideChoice, 2> choices;
        Vector<std::pair<ValueID, LValue>, 2> masks;
        Vector<ValueID, 8> invariants;
        Vector<LValue, 8> splats;
        Vector<WideReduction, 2> reductions;
        Vector<WideSum, 2> sums;
        ArrayStorage storageOfLists { ArrayStorage::Double };
        Vector<LValue, 16> vectors;
    };
    friend class WideLoopFinder;
    static unsigned lanesOfVector(WideLanes);
    std::optional<WideLoop> findWideLoop(const CountedLoop&) const;
    void layOutWide(const CountedLoop&, WideLoop&);
    void emitWideOperation(WideLoop&, size_t place, unsigned group);
    LValue emitWideChoice(WideLoop&, const WideChoice&, unsigned group);
    LValue wideOperand(const WideLoop&, ValueID);
    LValue wideNumber(const WideLoop&, ValueID, unsigned group);
    LValue wideInteger(WideLoop&, ValueID, unsigned group);
    std::optional<double> exactReciprocalOf(ValueID divisor) const;
    std::optional<int64_t> maskOfRemainder(const Operation&) const;
    TypedPointer elementOfWideLoop(const WideLoop&, const ValueContext&);
    bool accessSameElement(const Operation& first, const Operation& second) const;
    void requireWholeNumber(LValue number, ValueID parameter, LBasicBlock otherwise, double largest = 0x1p52);
    LValue loadWords(TypedPointer, TypedArrayType, unsigned lanes);
    ElementIndex elementIndexOf(ValueID position) const;
    friend class LaneFinder;
    std::optional<LanePlan> findLanes(const CountedLoop&) const;
    void layOutLanes(const CountedLoop&, LanePlan&);
    bool emitLanes(BlockID, ValueID);
    bool isLeftOutOfTurn(BlockID, ValueID, const Operation&);
    ValueID withoutNarrowing(ValueID) const;
    bool convertsIntegers(const LanePair&, ValueID first, ValueID second) const;
    LValue numberForLane(ValueID);
    LValue vectorOfLanes(ValueID first, ValueID second);
    LValue vectorOfConvertedLanes(ValueID first, ValueID second);
    struct BytesOfWord {
        ValueID word;
        unsigned half { 0 };
    };
    std::optional<BytesOfWord> findBytesOfWord(ValueID first, ValueID second) const;
    LValue spreadBytesOfWord(ValueID word);
    LanePlan* m_lanes { nullptr };
    bool findStoresOfWhatComesRound(CountedLoop&, const Edge& back) const;
    bool isOnlySlotAccess(const CountedLoop&, ValueID store) const;
    bool mayIterationThrow(const CountedLoop&) const;
    bool addsIntegerToParameter(ValueID sum, ValueID parameter) const;
    std::optional<Vector<SumOfIntegers::EarlierTerm, 1>> findEarlierTerms(ValueID last, ValueID parameter) const;
    struct ElementStream {
        ValueID access;
        ValueID list;
        ValueID storage;
        ValueID length;
        size_t indexOfParameter { 0 };
        int64_t offset { 0 };
        bool isStore { false };
        bool isStoredByPreviousRow { false };
    };
    struct Interleaving {
        BlockID outerHead;
        BlockID entry;
        Vector<BlockID, 16> blocksBeforeRow;
        Vector<BlockID, 4> blocksAfterVersion;
        Vector<ValueID, 4> steppedParameters;
        Vector<ValueID, 32> dependentOperations;
        Vector<std::pair<ValueID, size_t>, 2> readsBeforeRow;
        Vector<ElementStream, 8> streams;
        ValueID store;
        Vector<Vector<LValue, 8>, 4> bases;
        Vector<LValue, 4> baseOfStore;
        Machine::StackSlot* kept { nullptr };
        unsigned rows { 0 };
        bool rowsAreEvenlySpaced { false };
        bool rowsAreConsecutive { false };
        unsigned row { 0 };
        LValue step { nullptr };
        LValue numberStored { nullptr };
        LValue numberPassedOn { nullptr };
    };
    friend class MoveLoopFinder;
    friend class MoveLoopEmitter;
    void tryEmitMoveLoop(BlockID head);
    struct ElementMoves {
        struct Read {
            ValueID value;
            ValueID position;
            bool keyIsIntegral { false };
        };
        struct Store {
            ValueID value;
            ValueID position;
            unsigned moved { 0 };
            bool keyIsIntegral { false };
            bool addsNumber { false };
            bool isSubtracted { false };
            ValueID addend;
            int64_t written { 0 };
        };
        ValueID array;
        Vector<Read, 3> reads;
        Vector<Store, 3> stores;
        Vector<ValueID, 8> madeAhead;
        size_t end { 0 };
        LBasicBlock continuation { nullptr };
    };
    bool mayMoveElements(BlockID);
    std::optional<ElementMoves> findElementMoves(std::span<const ValueID> values, size_t first);
    void beginElementMoves(BlockID, ElementMoves&);
    void endElementMoves(std::optional<ElementMoves>&);
    friend class ArrayAllocationLoopFinder;
    friend class ArrayAllocationLoopEmitter;
    void tryEmitArrayAllocationLoop(BlockID head);
    friend class RowLoopFinder;
    friend class RowLoopEmitter;
    void tryEmitRowLoop(BlockID head);
    friend class SearchLoopFinder;
    friend class SearchLoopEmitter;
    void tryEmitSearchLoop(BlockID header);
    bool carriesBesideParameters(BlockID head) const;
    friend class LinearIntegers;
    friend class SumNestFinder;
    friend class SumNestEmitter;
    void tryEmitSumNest(BlockID head);
    friend class InterleavingFinder;
    std::optional<Interleaving> findInterleaving(const CountedLoop&);
    void layOutInterleaved(const CountedLoop&, Interleaving&);
    void generateEndOfRow(const Interleaving&);
    void generateNextRow(const Interleaving&, LBasicBlock isNoRow, Vector<LValue, 2>& addressesRead);
    bool beginInterleavedOperation(ValueID, const Operation&);
    void keepOverwrittenElement(const Interleaving&);
    TypedPointer keptElement(const Interleaving&, unsigned row, LValue iteration);
    Interleaving* m_interleaving { nullptr };
    struct LoopDistribution {
        size_t positionOfHead { 0 };
        Vector<BlockID, 4> turn;
        ValueID counter;
        ValueID bound;
        Opcode relation { Opcode::Less };
        ValueID poll;
        Vector<Vector<ValueID, 16>, 4> passes;
    };
    struct RotatingLoop {
        struct Stage {
            int64_t first { 0 };
            int64_t end { 0 };
        };
        size_t positionOfHead { 0 };
        size_t indexOfCounter { 0 };
        ValueID counter;
        ValueID bound;
        ValueID poll;
        int64_t iterations { 0 };
        Vector<BlockID, 32> blocks;
        Vector<ValueID, 2> invariantConditions;
        Vector<Stage, 4> stages;
        Vector<size_t, 8> indexesOfInt32s;
        struct RingRead {
            ValueID element;
            ValueID narrowed;
            ValueID unboxed;
            BlockID block;
            BlockID blockOfConversion;
        };
        struct WordSum {
            ValueID root;
            Vector<ValueID, 8> terms;
            Vector<ValueID, 8> members;
        };
        struct Majority {
            ValueID root;
            ValueID a;
            ValueID b;
            ValueID c;
            Vector<ValueID, 4> members;
        };
        struct Access {
            Opcode opcode;
            Representation representation;
            ArrayStorage arrayStorage;
            TypedArrayType typedArrayType;
            bool operator==(const Access&) const = default;
        };
        Vector<Access, 8> accesses;
        uint32_t position { 0 };
        Vector<RingRead, 8> ringReads;
        Vector<WordSum, 4> wordSums;
        Vector<Majority, 1> majorities;
    };
    struct PositionInRing {
        int64_t mask { 0 };
        int64_t place { 0 };
    };
    struct RotatingIteration {
        const RotatingLoop* loop { nullptr };
        Vector<std::tuple<LValue, LValue, LValue>, 32> differences;
        struct PartialSum {
            size_t numberOfTerms { 0 };
            LValue sum { nullptr };
        };
        Vector<PartialSum, 4> partialSums;
        struct Address {
            ValueID access;
            ValueID storage;
            ValueID position;
            LValue start { nullptr };
            LValue place { nullptr };
        };
        Vector<Address, 8> addresses;
        const Address* address { nullptr };
        bool takesStart { false };
        bool takesPlace { false };
        Vector<BlockID, 32> blocks;
        Vector<BlockID, 32> blocksOfEveryIteration;
        Vector<BlockID, 32> blocksBegun;
        bool isInEveryIteration { false };
        Vector<std::pair<ValueID, LValue>, 2> storedWords;
        Vector<BlockID, 16> continuations;
        Vector<ValueID, 8> parametersOfContinuations;
        Vector<std::pair<BlockID, uint32_t>, 4> knownEdges;
    };
    std::optional<RotatingLoop> findRotatingLoop(size_t positionOfHead) const;
    RotatingIteration findRotatingIteration(const RotatingLoop&, const RotatingLoop::Stage&) const;
    void unrollRotatingLoop(RotatingLoop&);
    ValueID wordPassedOn(ValueID) const;
    std::optional<int64_t> constantIntegerOf(ValueID) const;
    std::optional<int64_t> distanceFromCounter(const RotatingLoop&, ValueID) const;
    std::optional<int64_t> boundaryOfRelation(const RotatingLoop&, const Operation& relation, bool& holdsBelow) const;
    std::optional<int64_t> valueInRotatingIteration(const RotatingLoop&, const RotatingLoop::Stage&, int64_t iteration, ValueID) const;
    bool takesKnownEdge(const TerminatorContext&);
    void passToContinuation(const Edge&);
    bool isReadForLowWordAlone(const RotatingLoop&, ValueID, unsigned depth) const;
    bool isSumOfWideWords(ValueID) const;
    void findRingReads(RotatingLoop&) const;
    void findWordSums(RotatingLoop&) const;
    void findMajorities(RotatingLoop&) const;
    std::optional<PositionInRing> positionInRing(const RotatingLoop&, ValueID position, int64_t first, int64_t iteration) const;
    LValue wordInRotatingIteration(ValueID);
    void addWordSums();
    void noteStoredWord(ValueID store);
    void beginAccessInRow(ValueID access);
    void endAccessInRow();
    LValue startOfRowSlow(ValueID access);
    LValue placeInRowSlow(ValueID position);
    bool generatesInRotatingIteration(ValueID);
    void generateTerminatorOfRotatingIteration(const TerminatorContext&);
    RotatingIteration* m_rotatingIteration { nullptr };
    Vector<std::pair<uint32_t, Vector<RotatingLoop::Access, 8>>, 1> m_rotatingLoopsUnrolled;
    struct SteppedStore {
        size_t positionOfHead { 0 };
        Vector<BlockID, 4> turn;
        ValueID counter;
        ValueID counterPassedOn;
        ValueID bound;
        Opcode relation { Opcode::Less };
        ValueID step;
        ValueID poll;
        ValueID store;
        Vector<ValueID, 8> values;
    };
    std::optional<SteppedStore> findSteppedStore(size_t positionOfHead) const;
    void layOutSteppedStore(const SteppedStore&);
    std::optional<LoopDistribution> findLoopDistribution(size_t positionOfHead) const;
    void distributeLoop(const LoopDistribution&);
    std::span<const ValueID> valuesOfLastPass(std::span<const ValueID> values, Vector<ValueID>& kept) const;
    Vector<ValueID, 16> m_valuesOfEarlierPasses;
    bool carriesOnlyCounter(const CountedLoop&, ValueID value, ValueID carried, unsigned depth) const;
    ValueID findValuePassedInIteration(const CountedLoop&, ValueID) const;
    void storeLoopCarriedValue(const LoopCarriedValueStore&, LValue);
    void versionIterationsByKind(CountedLoop&) const;
    struct LimitOfWrittenLoop {
        BlockID asking;
        Opcode relation { Opcode::Less };
        int64_t step { 1 };
        size_t indexOfCounter { 0 };
        LValue bound { nullptr };
        LValue limit { nullptr };
        LValue paidUpTo { nullptr };
        LValue paidAtEntry { nullptr };
        LBasicBlock entry { nullptr };
        Vector<LValue, 8> phisOfEntry;
        Vector<LValue, 8> phisOfWrittenHead;
    };
    struct RingOfLoopLaidOut {
        LBasicBlock entry { nullptr };
        LBasicBlock otherKind { nullptr };
        LBasicBlock intoWritten { nullptr };
        LBasicBlock writtenHead { nullptr };
        LValue bound { nullptr };
        LValue lastStart { nullptr };
        LValue limit { nullptr };
        LValue paidIntoWritten { nullptr };
        LValue paidUpTo { nullptr };
        Vector<LValue, 8> phisOfHead;
        Vector<LValue, 8> phisOfEntry;
        Vector<LValue, 8> phisIntoWritten;
        Vector<LValue, 8> phisOfWrittenHead;
        bool nextMayOpenAnother { false };
        bool tripCountIsChecked { false };
    };
    std::optional<RingOfLoopLaidOut> m_ringOfLoopLaidOut;
    struct LayoutsInRow {
        unsigned left { 0 };
        LBasicBlock headBehindAll { nullptr };
        Vector<LValue, 8> phisBehindAll;
    };
    std::optional<LayoutsInRow> m_layoutsInRow;
    bool someHoleLeavesTurn(const CountedLoop&) const;
    bool someUnusualTurnComesRound(const CountedLoop&) const;
    LValue askCounter(Opcode relation, LValue counter, LValue limit);
    void askLimitOfWrittenLoop(const TerminatorContext&);
    std::optional<LimitOfWrittenLoop> m_limitOfWrittenLoop;
    std::optional<CountedLoop> findCountedLoopAt(size_t positionInOrder) const;
    bool leavesKindToTurnsLaidOut(BlockID, ValueID, const Operation&) const;
    size_t m_positionInOrder { 0 };
    void layOutTurns(const CountedLoop&);
    struct LoopExit {
        BlockID block;
        uint32_t enclosing;
        Vector<ValueID, 4> values;
        Vector<LValue, 4> phis;
        Vector<LValue, 4> outerValues;
    };
    struct LoopParameterReader {
        ValueID parameter;
        BlockID block;
    };
    static constexpr uint32_t noLoopExit = UINT32_MAX;
    void findLoopExits(const CountedLoop&);
    void findLoopParameterReaders();
    bool findValuesPassedToExits(const CountedLoop&, std::span<const BlockID> blocksOfLoop, std::span<const BlockID> exits, std::span<const BlockID> directExits);
    Vector<ValueID, 8> findValuesReadOutside(std::span<const BlockID> blocksOfLoop, std::span<const ValueID> candidates) const;
    const LoopExit* findLoopExit(BlockID) const;
    void passValuesToLoopExit(BlockID);
    bool isPassedToExit(const Edge&, ValueID parameter) const;
    void leaveLoop(const Edge&, std::span<const LValue> valuesOfParameters);
    void noteScopeOfLoopExit(BlockID);
    void enterScopeOfLoopExit(BlockID);
    void emitFirstConditions(CountedLoop&);
    void startFromConstant(const CountedLoop&);
    static Range boundsOnEntry(const CountedLoop&, Range bounds, Range counters);
    Vector<LoopExit, 4> m_loopExits;
    HashMap<uint32_t, uint32_t, DefaultHash<uint32_t>, WTF::UnsignedWithZeroKeyHashTraits<uint32_t>> m_loopExitsByBlock;
    Vector<uint32_t> m_scopesByPlace;
    uint32_t m_currentLoopExit { noLoopExit };
    bool m_hasReadersOfLoopParameters { false };
    Vector<LoopParameterReader> m_readersOfLoopParameters;
    Vector<BlockID, 4> m_exitsOfUnrolledLoop;
    WTF::Function<LBasicBlock(const Edge&)> m_blockLeavingLoop;
    bool asksTextsOfLoopForWidth(const CountedLoop&);
    void layOutTurnsForOtherKindOfStorage(CountedLoop&, bool ofListsStoredInto = true);
    uint32_t findSharedViewKinds(const CountedLoop&) const;
    void layOutTurnsForEachKindOfView(CountedLoop&);
    void keepArgumentsForNextTurn(const Edge&);
    std::optional<size_t> findRunningInteger(const Edge& back, ValueID integer, int64_t& largestStep) const;
    void findSumsOfIntegers(CountedLoop&, const Edge& back) const;
    void findExactCounters(CountedLoop&, const Edge& back) const;
    bool addToSumOfIntegers(ValueID);
    LValue numberOfSum(const SumOfIntegers&);
    bool isTermOfSumOfElements(ValueID read) const { return std::ranges::any_of(m_sumsOfIntegers, [&](const SumOfIntegers& sum) { return sum.termIsElementOfList && sum.term == read; }); }
    void failAtLimit(LimitID, uint64_t needed, const Subject&);

    const FunctionInputs m_inputs;
    Machine::Procedure& m_proc;
    CodeRecords& m_records;
    MentionList& m_mentions;
    const TypingContext m_typing;
    const OperationDispatchers& m_operationDispatchers;
    const TerminatorDispatchers& m_terminatorDispatchers;
    Output m_out;
    const bool m_checksAllocation;
    const bool m_checksEffects;
    const uint32_t m_understatedEffects;
    bool m_watchesOperations { false };
    bool m_notesForms { false };
    bool m_keepsValuesInHeapFrame { false };
    ValueID m_conversionLeftToConcatenation;
    BitVector m_productsLeftToRemainders;
    HashMap<uint32_t, Vector<ValueID, 2>, DefaultHash<uint32_t>, WTF::UnsignedWithZeroKeyHashTraits<uint32_t>> m_productsMadeInRareBlocks;
    bool m_remakesValuesInRareBlocks { false };
    bool m_copiesBigIntsInRareBlocks { false };
    Vector<std::pair<ValueID, LValue>> m_bigIntsInFrame;
    BitVector m_switchesTakenIntoSwitchInFront;
    BitVector m_blocksWithOtherJumps;
    std::unique_ptr<CheckedRows> m_rows;
    RowGuard* m_guardChecked { nullptr };
    Machine::StackSlot* m_slotOfTiles { nullptr };
    bool m_notesHeadsOfBlocks { false };
    std::unique_ptr<KindsTried> m_kindsTried;
    bool m_watchesTerminators { false };
    bool m_watchesCalls { false };
    bool m_looksBehindEachOperation { false };
    bool m_generatesWatched { false };
    BitVector m_storesBehindWhichOwnerIsRemembered;
    BitVector m_storesThatLeftBarriers;
    uint32_t m_numberOfOperationsAskedForCollections { 0 };
    const Machine::Operation* m_lastPatchThatMayCollect { nullptr };
    BitVector m_storesWithLaterOrderWord;
    Vector<std::pair<ValueID, ValueID>, 2> m_lastFirstStores;
    PinnedValues m_pinned;
    std::span<LValue> m_values;
    std::span<ResultRange> m_resultRanges;
    Vector<Operand> m_results;
    Machine::UncheckedSpan<LBasicBlock> m_blocks;
    bool m_nextBlockGoesOnHere { false };
    Vector<LBasicBlock, 4> m_blocksLeftOut;
    BlockID m_headOfTurnsLaidOut;
    bool m_iterationMayThrowInPlace { false };
    mutable size_t m_cachedLoopHeaderPosition { std::numeric_limits<size_t>::max() };
    mutable size_t m_cachedLoopQueryPosition { std::numeric_limits<size_t>::max() };
    mutable std::optional<CountedLoop> m_cachedCountedLoop;
    mutable std::optional<bool> m_isFunctionCalledRepeatedly;
    std::optional<Vector<ValueID, 4>> m_arraysTestedForStorage;
    std::optional<Vector<ValueID, 2>> m_arraysPoppedInLoops;
    ValueID m_readLeftToBranch;
    Vector<Operand, 8> m_argumentsForNextTurn;
    std::span<const BlockID> m_turnLaidOut;
    WTF::Function<LBasicBlock()> m_blockLeavingTurnLaidOut;
    WTF::Function<LBasicBlock()> m_blockEndingLoop;
    Vector<BlockID, 16> m_unrolledLoopBlocks;
    Vector<BlockID, 16> collectLoopBlocks(const CountedLoop&) const;
    bool isShortRecursiveLoop(const CountedLoop&) const;
    LBasicBlock exitEdgeBlock(const Edge&);
    void widenFactorsBeforeIterations(const CountedLoop&, Vector<LValue, 2>& words);
    Vector<SumOfIntegers, 2> m_sumsOfIntegers;
    Vector<ValueID, 4> m_stepsOfExactCounters;
    Vector<ValueID, 4> m_valuesLeftOutOfTurnsLaidOut;
    Vector<ValueID, 4> m_stepsLeftToBackEdge;
    BitVector m_boxesLeftToHandlers;
    BitVector m_boxesOnlyTakenAsNumbers;
    bool m_leavesBoxesToHandlers { false };
    std::span<const ListAskedForKind> m_listsAskedForKindInFrontOfTurnsLaidOut;
    std::span<const BoundAskedInFront> m_boundsAskedInFrontOfTurnsLaidOut;
    Vector<ValueID, 2> m_relationsAskedInFrontOfTurnsLaidOut;
    std::span<const ValueID> m_accessesUnderCounterBelowBoundOfTurnsLaidOut;
    Vector<ValueID, 2> m_lengthsHeldAgainstBoundByLayoutThatAsked;
    std::optional<int64_t> mostOfKeyCutByWrittenMask(ValueID key) const;
    std::span<const ValueID> m_viewsAskedForKindInFrontOfTurnsLaidOut;
    TypedArrayType m_kindOfViewFoundInFrontOfTurnsLaidOut { NotTypedArray };
    Vector<std::pair<ValueID, LValue>, 2> m_kindsReadInFrontOfTurnsLaidOut;
    bool m_holesLeaveTurnsLaidOut { false };
    bool m_rotatesUnrolledIterationNumbers { false };
    Vector<std::pair<LValue, LValue>, 8> m_numbersOfIntegers;
    bool m_optionalNumbersLeaveAtHoles { false };
    bool m_asksElementsBehindTurns { false };
    LValue m_boxedWordsOfElementsInTurns { nullptr };
    Vector<std::pair<ValueID, LValue>, 2> m_wordsOfElementsInTurnLaidOut;
    Vector<std::pair<ValueID, LValue>, 2> m_numbersReadByPresenceTests;
    Machine::UncheckedSpan<const BlockID> m_order;
    Machine::UncheckedSpan<BlockID> m_singlePredecessors;
    struct HeaderTest {
        LBasicBlock passed { nullptr };
        bool coversStorage { false };
    };
    HashMap<uint32_t, HeaderTest, DefaultHash<uint32_t>, WTF::UnsignedWithZeroKeyHashTraits<uint32_t>> m_headerTests;
    Machine::UncheckedSpan<ScopeFork> m_scopeAtEndOfBlock;
    Machine::UncheckedSpan<ScopeFork> m_scopesInFrontOfTerminators;
    const ScopeFork* m_scopeOfDominator { nullptr };
    BitVector m_blocksEnteredFromBehind;
    size_t m_endOfBlocksOutOfReach { 0 };
    bool m_joinsInheritScopes { false };
    void prepareScopesOfJoins();
    const ScopeFork* findScopeOfDominator(size_t position);
    BlockID m_onlyEntryBlock;
    bool m_firstBlockHasOtherWaysIn { false };
    Vector<WayIntoBlock, 16> m_waysIntoJoins;
    Machine::UncheckedSpan<uint32_t> m_places;
    Machine::UncheckedSpan<uint32_t> m_dominatorsByPlace;
    Machine::UncheckedSpan<SubtreeOfDominators> m_subtreesByPlace;
    std::array<BlockID, 4> m_homesProven;
    BlockID m_userOfHomesProven;
    std::optional<DominatorsOfCode> m_dominators;
    std::optional<BitVector> m_stepsReadElsewhere;
    BlockID m_blockOfCachedHandler;
    const Edge* m_cachedHandler { nullptr };
    const OperationContext* m_operation { nullptr };
    Operand* m_definitionTaken { nullptr };
    EmittersMade m_emitters;
    unsigned m_initializationDepth { 0 };
    struct DeclaredAccesses {
        LocationMasks reads;
        LocationMasks writes;
        bool mayCollect;
        bool mayConvertCells;
        Machine::HeapSet heapsRead;
        Machine::HeapSet heapsWritten;
    };
    Vector<DeclaredAccesses> m_declaredAccesses;
    bool m_owesFenceBehindStores { false };
    bool m_isPassingHandlerArguments { false };
    bool m_isAheadOfWhatMayThrow { false };
    bool m_hasFailed { false };
    bool m_carriesParametersBoxed { false };
    bool m_carriesParametersUnboxed { false };
    bool m_carriesNarrowIntegers { false };
    bool m_isTrapOfProxy { false };
    BitVector m_parametersCarriedBoxed;
    BitVector m_parametersCarriedUnboxed;
    bool m_looksForCarriedSums { false };
    bool m_carriesSums { false };
    Vector<uint32_t> m_positionsInOrder;
    HashMap<uint32_t, std::optional<double>, DefaultHash<uint32_t>, WTF::UnsignedWithZeroKeyHashTraits<uint32_t>> m_maxIterationsForCarriedSums;
    BitVector m_carriedSums;
    bool m_checksSums { false };
    BitVector m_checkedSums;
    HashMap<LValue, LValue> m_wordsOfCheckedSums;
    Vector<ValueID, 4> m_parametersThatMaySum;
    HashMap<uint32_t, LValue, DefaultHash<uint32_t>, WTF::UnsignedWithZeroKeyHashTraits<uint32_t>> m_integersOfCarriedSums;
    BitVector m_valuesDefinedBoxed;
    bool m_hasKeysAskedTwice { false };
    BitVector m_keysAskedTwice;
    HashMap<uint32_t, BlockID, DefaultHash<uint32_t>, WTF::UnsignedWithZeroKeyHashTraits<uint32_t>> m_blocksOfFirstAccesses;
    bool m_followsNumbersOutOfBytes { false };
    bool m_followsMarkers { false };
    BitVector m_valuesHoldingAnyNaN;
    BitVector m_valuesReadForBitsOfNaN;
    BitVector m_blocksBegun;
};

#define AOT_DEFINE_EMITTER_ACCESSOR(Class) \
    template<> Class& CodeGenerator::makeEmitter<Class>(); \
    template<> inline Class& CodeGenerator::emitter<Class>() \
    { \
        if (Class* made = m_emitters.pointerTo##Class) [[likely]] \
            return *made; \
        return makeEmitter<Class>(); \
    }
FOR_EACH_AOT_EMITTER(AOT_DEFINE_EMITTER_ACCESSOR)
#undef AOT_DEFINE_EMITTER_ACCESSOR

inline ValueID valueOwnedByTerminator(const Terminator& terminator)
{
    switch (terminator.kind) {
    case TerminatorKind::TestAndBranch:
        return terminator.conditionOperand();
    case TerminatorKind::ReturnCall:
        return terminator.callOperand();
    case TerminatorKind::Jump:
    case TerminatorKind::Branch:
    case TerminatorKind::Switch:
    case TerminatorKind::SwitchString:
    case TerminatorKind::Return:
    case TerminatorKind::Throw:
    case TerminatorKind::Rethrow:
    case TerminatorKind::Unreachable:
    case TerminatorKind::SwitchOnShape:
    case TerminatorKind::TryCallInline:
        return { };
    }
    RELEASE_ASSERT_NOT_REACHED();
}

} } } // namespace JSC::AOT::Typed

#endif // ENABLE(AOT)
