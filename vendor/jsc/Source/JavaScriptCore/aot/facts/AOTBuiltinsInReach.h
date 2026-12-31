/*
 * Copyright (C) 2026 Oven, Inc. All rights reserved.
 * SPDX-License-Identifier: BSD-2-Clause
 */

#pragma once

#if ENABLE(AOT)

#include "AOTBitVector.h"
#include "AOTBuiltinTable.h"
#include "AOTFactRecords.h"
#include <memory>
#include <wtf/HashSet.h>
#include <wtf/Noncopyable.h>


namespace JSC { namespace AOT {

class BuildContext;
struct BuiltinCondition;

namespace Typed {

class BuilderOfProgramFacts;
class Program;
class ThinSummaries;
struct FactTables;
struct InputsOfProgramFacts;
struct LinkTables;
struct LookupsPastProgramObjects;

class LooksAtBodies;
struct DeleterOfLooksAtBodies {
    void operator()(LooksAtBodies*) const;
};
using OwnedLooksAtBodies = std::unique_ptr<LooksAtBodies, DeleterOfLooksAtBodies>;
OwnedLooksAtBodies makeEmptyLooksAtBodies(const BodyIndexTable&);
void lookAtBodies(LooksAtBodies&, const Program&, const ThinSummaries&, BuildContext&);
const BodyIndexTable& bodiesLookedAt(const LooksAtBodies&);
class FieldsOfNumbers;
class NamesOfModules;
struct LinkTables;
const FieldsOfNumbers& fieldsReadAsIntegersIn(const LooksAtBodies&);
const NamesOfModules& namesReadAsIntegersIn(const LooksAtBodies&);
const FieldsOfNumbers& fieldsReadForArithmeticIn(const LooksAtBodies&);
const FieldsOfNumbers& fieldsStoredWhatIsNoInt32In(const LooksAtBodies&);
const FieldsOfNumbers& fieldsCopiedByNameIn(const LooksAtBodies&);
const FieldsOfNumbers& fieldsStoredUntypedValuesIn(const LooksAtBodies&);
const FieldsOfNumbers& initializerFields(const LooksAtBodies&);
const FieldsOfNumbers& fieldsFilledByEveryInitializerIn(const LooksAtBodies&);
BitVector initializerMethodsIn(const LooksAtBodies&, const Program&);
BitVector variablesCutToInt32In(const LooksAtBodies&, const Program&);
BitVector functionsCalledInLoopsIn(const LooksAtBodies&, const Program&, const ThinSummaries&, const LinkTables& linked, const LinkTables& held, BitVector& keysCalledInLoops, bool& elementsAreCalledInLoops, BitVector& calledInLoopsOfOwnFile);
BitVector constructorsCalledInLoopsIn(const Program&, const ThinSummaries&, const LinkTables& linked, const LinkTables& held);
BitVector constructorsCalledInNestedIterationsIn(const Program&, const ThinSummaries&, const LinkTables& linked, const LinkTables& held);
BitVector mixedClassesConstructedIn(const Program&, const ThinSummaries&, const LinkTables& linked, const LinkTables& held);
BitVector functionsCalledByValueInLoopsIn(const Program&, const ThinSummaries&, const LinkTables&, BitVector& functionsInElements);
BitVector comparatorCallees(const Program&, const ThinSummaries&, const LinkTables& linked, const LinkTables& held);
void markLiteralsStoredByCallees(ThinSummaries&, const LinkTables& linked, const LinkTables& held);
struct FunctionsDoneInIterations {
    BitVector functions;
    BitVector inNestedIterations;
    BitVector reachedByRecursion;
    BitVector copiedInRecursion;
};
FunctionsDoneInIterations findFunctionsFinishedInIterations(const Program&, const ThinSummaries&, const LinkTables& linked, const LinkTables& held);
BitVector functionsNearLoopsIn(const Program&, const LinkTables&);
FieldsOfNumbers fieldsUsedInProductsIn(const LooksAtBodies&, const BitVector& functionsCalledInLoops);
FieldsOfNumbers fieldsStoredCountsIn(const LooksAtBodies&, const Program&, const LinkTables& linked);
const BitVector& keysStoredWhatIsNoInt32In(const LooksAtBodies&);
const FieldsOfNumbers& fieldsStoredNullishIn(const LooksAtBodies&);
const FieldsOfNumbers& fieldsStoredBooleansAloneIn(const LooksAtBodies&);
FieldsOfNumbers fieldsOfPositionsIn(const LooksAtBodies&);

// A module takes a constructor from the realm, but a function like atob from whatever the global holds when the module is made.
inline bool exportMayBeCopyOfGlobal(const BuiltinTable& builtins, BuiltinID member)
{
    BuiltinID canonical = builtins.canonicalID(member);
    return canonical != member && builtins.at(canonical).kind != BuiltinKind::Constructor;
}

class BuiltinsInReach {
    WTF_MAKE_NONCOPYABLE(BuiltinsInReach);
public:
    BuiltinsInReach(const Program&, const LooksAtBodies&, const ThinSummaries&, BuildContext&);
    ~BuiltinsInReach();

    void leaveOutDirectEvals();
    void admitDirectEvals();
    void noteFindingsIn(FunctionID);
    void noteFindingsIn(std::span<const FunctionID>);
    void noteWhatBodyMakes(FunctionID);
    bool hasNoFindingsIn(FunctionID) const;
    bool knowsWhatBodyMakes(FunctionID) const;
    void noteEvaluated(ModuleID);
    void noteNativeCodeMayHoldObjects();
    void noteNameRead(PropertyKeyID);
    void noteNameCalled(PropertyKeyID, bool mayPassOperands);
    void noteNameCalledByNativeCodeOffUnseenObjects(PropertyKeyID);
    void noteNameSpelledByProgram(PropertyKeyID);
    void noteNameThatBecomesText(PropertyKeyID);
    void noteReadUnderKeyNobodyKnows();
    void noteReadUnderKeyNobodyKnowsOff(BuiltinID canonicalHolder);
    void notePrototypeAboveOtherObjects(BuiltinID canonicalPrototype);
    void noteReadUnderNameThatLoopGave();
    void noteReadOffFunctionUnderKeyNobodyKnows();
    void noteReadOfProgramUnderKeyNobodyKnows(FunctionID, ValueID);
    void noteRead(BuiltinID);
    void noteCalled(BuiltinID);
    void noteConstructed(BuiltinID);
    void noteCalledByCode(BuiltinID);
    void noteLetGo(BuiltinID);
    void noteCalledOutOfSight(BuiltinID);
    void noteCalledWithoutRow(BuiltinID);
    void noteCalledWithOperandsNobodyRead(BuiltinID);
    void noteRowApplied(BuiltinID canonical, BuiltinOverloadID);
    Vector<uint64_t> takeCallsWhoseRowsLinkTells();
    void noteCallLeftToUnseen(FunctionID caller, ValueID site);
    void noteCallMayRunCode(BuiltinID);
    void noteOperandMayMeetCondition(BuiltinID, BuiltinName toldUnder);
    void noteCalledAtSite(FunctionID caller, ValueID site, bool isConstruction, BuiltinID row);

    void settle(Vector<BuiltinID>& cameIntoReach, Vector<BuiltinID>& cameOutOfSight);
    Vector<BuiltinID> takeMembersWrittenAfterAll() { return std::exchange(m_membersWrittenAfterAll, { }); }
    struct NameOnHolder {
        BuiltinID holder;
        PropertyKeyID key;
        bool isLocked { false };
        friend bool operator==(const NameOnHolder&, const NameOnHolder&) = default;
    };
    Vector<NameOnHolder> takeNamesLaidAfterAll() { return std::exchange(m_namesLaidAfterAll, { }); }
    std::span<const NameOnHolder> namesTakenForUnlaid() const LIFETIME_BOUND { return m_namesTakenForUnlaid.span(); }
    NameOnHolder nameTakenForUnlaid(BuiltinID canonicalHolder, PropertyKeyID) const;
    Vector<NameOnHolder> forgetAbsentNamesThatNeedLock();
    bool canLockAbsentName(BuiltinID canonicalHolder, PropertyKeyID) const;
    bool needsAbsentNameLock(const NameOnHolder&) const;

    bool mayBeHandedWhatIsNoTextNumberOrBoolean(BuiltinID canonical) const;
    bool hasCallThatMayRunCode(BuiltinID canonical) const;
    bool hasCallWhoseOperandMayMeet(const BuiltinCondition&, BuiltinID canonical) const;
    bool mayRun(BuiltinID canonical) const;
    bool mayRunOrHasObjects(BuiltinID canonical) const;
    bool isAskedForOtherNames(BuiltinID canonical) const;
    bool isOutOfSight(BuiltinID canonical) const;
    bool isInReach(BuiltinID canonical) const;
    const BuiltinCondition* lightFormOf(BuiltinID canonical) const;
    bool loaderOfHostMayRun() const;
    bool hostIsAskedForValueOfModule() const;
    bool unseenCodeCanRun() const;
    bool loaderOfMachineCodeIsInUse() const;
    bool defersRuntimeNames() const;
    Vector<ModuleID> takeModulesSpelledInTexts();
    bool askLightFormsForMoreBeforeRuntimeNames();
    bool allowRuntimeNames();
    bool objectsMayHaveMethodCalledWithStartupLoads() const;

    bool takeForConstant(BuiltinID member);
    void takeForUnlaid(BuiltinID canonicalHolder, PropertyKeyID, bool isLocked);

    void noteWrite(BuiltinID holder, PropertyKeyID, bool onlyDeletes = false);
    void noteHandedWhatIsNoTextNumberOrBoolean(BuiltinID holder);
    void noteWriteThroughLostBuiltins(PropertyKeyID, bool isByFileOfProduct);
    void noteWriteThroughUnseenByProgram(PropertyKeyID, bool isByFileOfProduct);
    void noteNameWrittenThroughUnseenByLibrary(PropertyKeyID);
    void noteWriteThroughUnseenInSight(PropertyKeyID);
    void noteReadThroughLostBuiltins(PropertyKeyID);
    void noteClimbFromLostBuiltins();
    void noteClimbFromUnseenObjects();
    void noteLost(BuiltinID);
    void noteAtUnseen(BuiltinID);
    void noteOptionThatRunsCodePassed(BuiltinID);
    void noteLostBuiltinsReachUnseen();
    void noteInstanceAtUnseen(BuiltinClassID);
    void noteInstanceHasEscaped(BuiltinClassID);
    void noteInstanceHandedToFormatter(BuiltinClassID);
    void noteObjectHandedToFormatter(bool isWalked);
    void noteInstancesLoseTheirConstructor();
    void noteTypeHandedToHandler(BuiltinTypeID);
    void recordUsedViaFlow(BuiltinID);
    void noteFoundWhereFlowBroughtHolder(BuiltinID, FunctionID reader);
    void noteStandsAboveClass(BuiltinID, FunctionID constructor);
    void noteEntryHandsHostNothing(uint32_t entry);
    void noteHostMayFindSomethingAt(uint32_t entry);
    void noteHostStartsByCallInSight(uint32_t entry);
    std::span<const FunctionID> functionsThatAnswerEveryNameOnInstances() const;
    void noteInstancesAnswerEveryNameWithObjects();
    bool isWorthFollowingToWrites(BuiltinID canonical) const { return m_builtinsWorthFollowingToWrites.quickGet(canonical.index()); }

    LookupsPastProgramObjects takeLookups();
    void putBackLookups(const LookupsPastProgramObjects&);

    bool mayHaveNameLaid(const NameOnHolder&) const;
    bool programMayLayName(const NameOnHolder&) const;
    bool mayStillBeTakenForConstant(BuiltinID member) const;
    bool objectOfModuleMayChange(BuiltinID canonical) const;

private:
    std::unique_ptr<FactTables> m_tables;
    std::unique_ptr<LinkTables> m_linked;
    std::unique_ptr<InputsOfProgramFacts> m_inputs;
    std::unique_ptr<BuilderOfProgramFacts> m_builder;
    BitVector m_builtinsWorthFollowingToWrites;
    Vector<BuiltinID> m_membersWrittenAfterAll;
    Vector<NameOnHolder> m_namesTakenForUnlaid;
    HashSet<uint64_t, DefaultHash<uint64_t>, WTF::UnsignedWithZeroKeyHashTraits<uint64_t>> m_namesEverTakenForUnlaid;
    Vector<NameOnHolder> m_namesLaidAfterAll;
    bool m_wasToldSomethingNew { true };
    bool m_writersMayRunUnseen { false };
};

} } } // namespace JSC::AOT::Typed

#endif // ENABLE(AOT)
