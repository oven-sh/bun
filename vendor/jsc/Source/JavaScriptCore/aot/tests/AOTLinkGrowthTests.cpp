/*
 * Copyright (C) 2026 Oven, Inc. All rights reserved.
 * SPDX-License-Identifier: BSD-2-Clause
 */

#include "config.h"

#if ENABLE(AOT)

#include "AOTBodyIndex.h"
#include "AOTFacts.h"
#include "AOTFamilies.h"
#include "AOTGrowthOfWork.h"
#include "AOTIRParser.h"
#include "AOTLinkFlow.h"
#include "AOTNativeTest.h"
#include "AOTProgramFile.h"
#include "AOTShellProgramTestSupport.h"
#include "AOTTestHarness.h"
#include <algorithm>
#include <array>
#include <wtf/text/StringBuilder.h>

namespace JSC { namespace AOT {

std::span<const NativeTest> linkGrowthTests();

using namespace Typed;

static String copyThroughFamilyOfManyLayoutsForLinkGrowthTests(unsigned numberOfLayouts)
{
    StringBuilder text;
    text.append("layout L0 name=\"Message\" module=m0 fields=[{key=\"type\" declared={type=anything} flags=[IsRequired]}] flags=[IsNeverAllocated]\n"_s);
    text.append("layout L1 name=\"Copy\" module=m0 fields=[{key=\"type\" declared={type=anything} flags=[IsRequired]}]\n"_s);
    for (unsigned layout = 0; layout < numberOfLayouts; ++layout)
        text.append("layout L"_s, layout + 2, " module=m0 fields=[{key=\"type\" declared={type=anything} flags=[IsRequired]}, {key=\"k"_s, layout, "\" declared={type=anything} flags=[IsRequired]}] supertypes=[L0]\n"_s);
    text.append("module m0 path=\"main.ts\" displayPath=\"main.ts\" body=f0\nentry module=m0\n"_s);
    text.append("function f0 module=m0 kind=Module thisType={type=anything} results=[{type=anything}] {\n  b0():\n    v0 = Builtin builtin=GlobalThis\n    v1 = PropGet v0 key=\"sink\" [isFreeName]\n"_s);
    text.append("    v2 = NewClosure function=f1\n    v3 = Integer integer=1\n"_s);
    unsigned value = 4;
    for (unsigned layout = 0; layout < numberOfLayouts; ++layout, value += 4) {
        text.append("    v"_s, value, " = NewObject -, v3, v3 layout=L"_s, layout + 2, " fields=[0, 1]\n    v"_s, value + 1, " = FinishObject v"_s, value, '\n');
        text.append("    v"_s, value + 2, " = Call v1, -, v"_s, value + 1, " calleeName=\"sink\"\n    v"_s, value + 3, " = Call v2, -, v"_s, value + 1, " calleeName=\"clone\"\n"_s);
    }
    text.append("    Return v3\n}\n"_s);
    text.append("function f1 name=\"clone\" module=m0 length=1 thisType={type=anything} parameters=[{type=anything}] results=[{type=anything}] {\n  b0(v0: anything):\n"_s);
    text.append("    v1 = NewObject layout=L1\n    CopyDataProperties v1, v0\n    v3 = FinishObject v1\n    Return v3\n}\n"_s);
    return text.toString();
}

static std::optional<uint64_t> instructionsOfFactsForLinkGrowthTests(const String& text)
{
    std::optional<uint64_t> instructions;
    runOnBuildThread([&] {
        BuildContext build(makeOptionsOfTestedProgram());
        std::unique_ptr<Program> parsed = parseProgram(withStandInLibrary(text), build);
        AOT_TEST_CHECK(parsed);
        StagedBuild stages(WTF::move(parsed), build);
        instructions = instructionsOfAllThreadsIn([&] {
            AOT_TEST_CHECK(stages.facts());
        });
    });
    return instructions;
}

static void testLinkGrowsAsLayoutsOfCopiedFamilyDo()
{
    constexpr unsigned numberOfLayouts = 1500;
    InstructionCounts::begin();
    std::optional<uint64_t> smaller = instructionsOfFactsForLinkGrowthTests(copyThroughFamilyOfManyLayoutsForLinkGrowthTests(numberOfLayouts));
    std::optional<uint64_t> large = instructionsOfFactsForLinkGrowthTests(copyThroughFamilyOfManyLayoutsForLinkGrowthTests(4 * numberOfLayouts));
    AOT_TEST_CHECK(growsAsSizeDoes(smaller, large));
}

static String patternBehindManyEarlyReturnsForLinkGrowthTests(unsigned numberOfReturns)
{
    StringBuilder text;
    text.append("module m0 path=\"main.js\" displayPath=\"main.js\" body=f0\nentry module=m0\n"_s);
    text.append("variable g0 name=\"late\" module=m0 declared={type=f1} initialization=Function function=f1 flags=[IsImmutable]\n"_s);
    text.append("function f0 module=m0 kind=Module thisType={type=anything} results=[{type=anything}] {\n  b0():\n    v0 = Undefined\n    Return v0\n}\n"_s);
    text.append("function f1 name=\"late\" module=m0 position=10 length=1 thisType={type=anything} parameters=[{type=anything}] results=[{type=anything}] {\n  b0(v0: anything):\n"_s);
    for (unsigned number = 0; number < numberOfReturns; ++number)
        text.append("    Branch v0 -> taken b"_s, 2 * number + 1, "(), notTaken b"_s, 2 * number + 2, "()\n  b"_s, 2 * number + 1, "():\n    Return v0\n  b"_s, 2 * number + 2, "():\n"_s);
    text.append("    v1 = Builtin builtin=RegExp\n    v2 = Builtin builtin=GlobalThis\n    v3 = PropGet v2 key=\"String\" [isFreeName]\n    v4 = String string=\"te\"\n    v5 = Call v3, -, v4\n"_s);
    text.append("    v6 = String string=\"la\"\n    v7 = Add v6, v5\n    v8 = Construct v1, -, v7\n    Return v8\n}\n"_s);
    return text.toString();
}

static size_t numberOfRegExpTextsWorkedOutForLinkGrowthTests(const String& text)
{
    size_t numberOfTexts = 0;
    runOnBuildThread([&] {
        BuildContext build(makeOptionsOfTestedProgram());
        std::unique_ptr<Program> parsed = parseProgram(withStandInLibrary(text), build);
        AOT_TEST_CHECK(parsed);
        StagedBuild stages(WTF::move(parsed), build);
        AOT_TEST_CHECK(stages.facts());
        numberOfTexts = stages.facts()->regExpTextsWorkedOut().size() + stages.facts()->regExpTextsInSight().size();
    });
    return numberOfTexts;
}

static void testRehearsalOpensAsManyRegionsAsNumberSays()
{
    AOT_TEST_CHECK(numberOfRegExpTextsWorkedOutForLinkGrowthTests(patternBehindManyEarlyReturnsForLinkGrowthTests(1024)) == 1);
    AOT_TEST_CHECK(!numberOfRegExpTextsWorkedOutForLinkGrowthTests(patternBehindManyEarlyReturnsForLinkGrowthTests(1025)));
}

static void testCalleesOfCallStayAsListedInRecordAndBeyondIt()
{
    using Callees = LinkFlow::CalleesOfCall;
    constexpr uint32_t mostOfEach = 40;
    auto functionAt = [](uint32_t place) {
        return FunctionID(1000 - place);
    };
    auto builtinAt = [](uint32_t place) {
        return BuiltinID(500 - place);
    };
    auto sharedAt = [](uint32_t place) {
        return 7 * place;
    };
    auto holdsFirst = [&](const Callees& callees, uint32_t number) {
        if (callees.listed().size() != number || callees.builtins().size() != number || callees.shared().size() != number)
            return false;
        for (uint32_t place = 0; place < number; ++place) {
            if (callees.listed()[place] != functionAt(place) || callees.builtins()[place] != builtinAt(place) || callees.shared()[place] != sharedAt(place))
                return false;
        }
        return callees.mayEnterLost && !callees.mayEnterUnseen;
    };
    auto holdsNothing = [](const Callees& callees) {
        return callees.listed().isEmpty() && callees.builtins().isEmpty() && callees.shared().isEmpty() && !callees.mayEnterLost && !callees.mayEnterUnseen;
    };

    Vector<Callees> rows;
    Callees callees;
    AOT_TEST_CHECK(holdsNothing(callees));
    callees.mayEnterLost = true;
    for (uint32_t number = 0; number <= mostOfEach; ++number) {
        AOT_TEST_CHECK(holdsFirst(callees, number));
        rows.append(callees);
        callees.list(functionAt(number));
        callees.add(builtinAt(number));
        callees.add(builtinAt(number / 2));
        callees.addShared(sharedAt(number));
        callees.addShared(sharedAt(number / 2));
    }
    for (uint32_t number = 0; number <= mostOfEach; ++number)
        AOT_TEST_CHECK(holdsFirst(rows[number], number));

    for (uint32_t number : { 1u, 2u, 3u, mostOfEach }) {
        Callees taken(WTF::move(rows[number]));
        AOT_TEST_CHECK(holdsFirst(taken, number) && holdsNothing(rows[number]));
        rows[number] = taken;
        taken.list(functionAt(number));
        taken.mayEnterUnseen = true;
        AOT_TEST_CHECK(holdsFirst(rows[number], number) && taken.listed().size() == number + 1);
        taken = WTF::move(rows[number]);
        AOT_TEST_CHECK(holdsFirst(taken, number));
        rows[number] = WTF::move(taken);
        AOT_TEST_CHECK(holdsFirst(rows[number], number));
    }

    Callees growsWhileGoneThrough;
    growsWhileGoneThrough.addShared(sharedAt(1));
    for (size_t place = 0; place < growsWhileGoneThrough.shared().size(); ++place) {
        AOT_TEST_CHECK(growsWhileGoneThrough.shared()[place] == sharedAt(1));
        growsWhileGoneThrough.add(builtinAt(0));
        growsWhileGoneThrough.add(builtinAt(1));
    }
    AOT_TEST_CHECK(growsWhileGoneThrough.shared().size() == 1 && growsWhileGoneThrough.builtins().size() == 2);

    constexpr std::array<uint32_t, 3> replacement { 5, 3, 4 };
    for (uint32_t number = 0; number <= mostOfEach; ++number) {
        Callees& row = rows[number];
        row.sortListedAndBuiltins();
        AOT_TEST_CHECK(row.listed().size() == number && std::ranges::is_sorted(row.listed()));
        AOT_TEST_CHECK(row.builtins().size() == number && std::ranges::is_sorted(row.builtins()));
        row.removeListedMatching([](FunctionID callee) {
            return !!(callee.index() % 2);
        });
        AOT_TEST_CHECK(row.listed().size() == (number + 1) / 2 && std::ranges::is_sorted(row.listed()) && row.listed().contains(functionAt(0)) == !!number && !row.listed().contains(functionAt(1)));
        row.replaceShared(replacement);
        AOT_TEST_CHECK(std::ranges::equal(row.shared(), replacement));
        row.clearShared();
        row.clearBuiltins();
        AOT_TEST_CHECK(row.shared().isEmpty() && row.builtins().isEmpty() && row.listed().size() == (number + 1) / 2 && row.mayEnterLost);
    }
}

static void testTellingNameOfFunctionAgainDoesNothing()
{
    runOnBuildThread([&] {
        BuildContext build(makeOptionsOfTestedProgram());
        String text = makeString(
            "module m0 path=\"main.js\" displayPath=\"main.js\" body=f0\nentry module=m0\n"_s,
            "function f0 module=m0 kind=Module thisType={type=anything} results=[{type=anything}] {\n  b0():\n    v0 = Undefined\n    Return v0\n}\n"_s,
            "function f1 name=\"plain\" module=m0 position=10 thisType={type=anything} results=[{type=anything}] {\n  b0():\n    v0 = Undefined\n    Return v0\n}\n"_s);
        std::unique_ptr<Program> program = parseProgram(withStandInLibrary(text), build);
        AOT_TEST_CHECK(program);
        const ParallelLoops& loops = build.parallelLoops();
        ThinSummaries summaries = scanBodies(*program, build.diagnostics(), loops);
        Families families(*program, Families::ClassesAlone, loops);
        BodyIndexTable bodies(static_cast<uint32_t>(program->functions.size()), loops.width());
        OwnedLooksAtBodies looks = makeEmptyLooksAtBodies(bodies);
        LinkFlow flow(*program, summaries, families, *looks, allMechanisms, build);
        for (uint32_t function : { 0u, 1u }) {
            AOT_TEST_CHECK(!isLibraryCode(*program, program->at(FunctionID(function))));
            flow.tellNameThatBecomesText(FunctionID(function));
            flow.tellNameThatBecomesText(FunctionID(function));
        }
    });
}

// `const copied = { ...record }` in each function, where `record` is one of two literals of that function alone: Link lists the two layouts for the copy, as a type that nothing made before.
// `warm` returns such a pair, so the types of the functions are not the first that Link turns. `Subject.prototype.hello = Mixin.prototype.hello` makes Link unite two sets of layouts once the copies are listed.
static String copiesOfRecordsInManyFunctionsForLinkGrowthTests(unsigned numberOfCopies)
{
    auto layoutOfLiteral = [](unsigned literal) {
        return literal + 2;
    };
    StringBuilder text;
    text.append("module m0 path=\"main.js\" displayPath=\"main.js\" body=f0\nentry module=m0\n"_s);
    text.append("layout L0 kind=Instance name=\"Mixin\" module=m0 constructor=f1 fields=[{key=\"name\" declared={type=anything} flags=[IsRequired]}]\n"_s);
    text.append("layout L1 kind=Instance name=\"Subject\" module=m0 constructor=f3 fields=[{key=\"name\" declared={type=anything} flags=[IsRequired]}, {key=\"size\" declared={type=anything} flags=[IsRequired]}]\n"_s);
    unsigned numberOfLiterals = 2 * numberOfCopies + 2;
    for (unsigned literal = 0; literal < numberOfLiterals; ++literal)
        text.append("layout L"_s, layoutOfLiteral(literal), " module=m0 fields=[{key=\"k"_s, literal, "\" declared={type=anything} flags=[IsRequired]}]\n"_s);
    for (unsigned literal = 0; literal < numberOfLiterals; ++literal)
        text.append("data d"_s, literal, " root=Object{layout=L"_s, layoutOfLiteral(literal), " members=[{key=\"k"_s, literal, "\" value=Number{value=1}}]} module=m0\n"_s);

    text.append("function f0 module=m0 kind=Module thisType={type=anything} results=[{type=anything}] {\n  b0():\n"_s);
    text.append("    v0 = NewClosure function=f1\n    v1 = NewClass v0 layout=L0\n    v2 = NewClosure function=f2\n    DefineMethod v1, v2 layout=L0 key=\"hello\"\n    v4 = FinishClass v1 layout=L0\n"_s);
    text.append("    v5 = NewClosure function=f3\n    v6 = NewClass v5 layout=L1\n    v7 = FinishClass v6 layout=L1\n"_s);
    text.append("    v8 = PropGet v7 key=\"prototype\"\n    v9 = PropGet v4 key=\"prototype\"\n    v10 = PropGet v9 key=\"hello\"\n    PropSet v8, v10 key=\"hello\"\n"_s);
    text.append("    v12 = Construct v4 calleeName=\"Mixin\"\n    v13 = PropGet v12 key=\"hello\"\n    v14 = Call v13, v12 calleeKey=\"hello\" calleeName=\"hello\"\n"_s);
    text.append("    v15 = Construct v7 calleeName=\"Subject\"\n    v16 = PropGet v15 key=\"hello\"\n    v17 = Call v16, v15 calleeKey=\"hello\" calleeName=\"hello\"\n"_s);
    text.append("    v18 = Builtin builtin=GlobalThis\n    v19 = PropGet v18 key=\"flag\" [isFreeName]\n"_s);
    unsigned value = 20;
    for (unsigned function = 0; function <= numberOfCopies; ++function, value += 2)
        text.append("    v"_s, value, " = NewClosure function=f"_s, function + 4, "\n    v"_s, value + 1, " = Call v"_s, value, ", -, v19\n"_s);
    text.append("    Return v19\n}\n"_s);

    text.append("function f1 name=\"Mixin\" module=m0 kind=BaseConstructor flags=[HasNewTarget, HasExplicitName] thisType={type=anything} results=[{type=object flags=[IsFromCompiler]}] constructedClass=L0 {\n  b0(v0: anything):\n"_s);
    text.append("    v1 = GetConstructPrototype v0 layout=L0\n    v2 = NewObject v1 layout=L0\n    v3 = Convert v2 declared={type=L0}\n    v4 = String string=\"mixin\"\n    PropSet v3, v4 key=\"name\"\n    Return v3\n}\n"_s);
    text.append("function f2 name=\"hello\" module=m0 kind=Method flags=[HasThis, HasExplicitName] thisType={type=L0 flags=[IsExpected]} results=[{type=anything}] {\n  b0(v0: L0):\n    v1 = PropGet v0 key=\"name\"\n    Return v1\n}\n"_s);
    text.append("function f3 name=\"Subject\" module=m0 kind=BaseConstructor flags=[HasNewTarget, HasExplicitName] thisType={type=anything} results=[{type=object flags=[IsFromCompiler]}] constructedClass=L1 {\n  b0(v0: anything):\n"_s);
    text.append("    v1 = GetConstructPrototype v0 layout=L1\n    v2 = NewObject v1 layout=L1\n    v3 = Convert v2 declared={type=L1}\n    v4 = String string=\"subject\"\n    PropSet v3, v4 key=\"name\"\n    v6 = Integer integer=1\n    PropSet v3, v6 key=\"size\"\n    Return v3\n}\n"_s);
    for (unsigned function = 0; function <= numberOfCopies; ++function) {
        bool copies = function < numberOfCopies;
        text.append("function f"_s, function + 4, " name=\""_s, copies ? "copy"_s : "warm"_s, "\" module=m0 length=1 thisType={type=anything} parameters=[{type=anything}] results=[{type=anything}] {\n  b0(v0: anything):\n"_s);
        text.append("    v1 = ToBoolean v0\n    Branch v1 -> taken b1(), notTaken b2()\n  b1():\n    v2 = Data data=d"_s, 2 * function, "\n    Jump -> next b3(v2)\n  b2():\n    v3 = Data data=d"_s, 2 * function + 1, "\n    Jump -> next b3(v3)\n  b3(v4):\n"_s);
        text.append(copies ? "    v5 = CopyObject v4\n    v6 = Integer integer=1\n    Return v6\n}\n"_s : "    Return v4\n}\n"_s);
    }
    return text.toString();
}

// The loops of Link hand 256 functions at a time to a thread. Link once turned the type of each copy on the thread that found it, and all of them made types in the one arena of the reading.
static void testCopiesOfRecordsAreListedAlikeOnOneThreadAndOnMany()
{
    constexpr unsigned numberOfCopies = 2048;
    struct Copy {
        FunctionID function;
        ValueID site;
        TypeID records;
        bool operator==(const Copy&) const = default;
    };
    String text = copiesOfRecordsInManyFunctionsForLinkGrowthTests(numberOfCopies);
    auto copiesListedOn = [&](unsigned numberOfThreads) {
        Vector<Copy> copies;
        runOnBuildThread([&] {
            Wire::CompileOptions options = makeOptionsOfTestedProgram();
            options.threadCount = numberOfThreads;
            BuildContext build(options);
            std::unique_ptr<Program> parsed = parseProgram(withStandInLibrary(text), build);
            AOT_TEST_CHECK(parsed);
            StagedBuild stages(WTF::move(parsed), build);
            const Facts* facts = stages.facts();
            AOT_TEST_CHECK(facts);
            TypeReader types(stages.program());
            std::span<const LinkedCopyOfRecord> listed = facts->linked().copiesOfRecords.span();
            AOT_TEST_CHECK(listed.size() == numberOfCopies);
            for (unsigned copy = 0; copy < numberOfCopies; ++copy) {
                AOT_TEST_CHECK(listed[copy].function == FunctionID(copy + 4) && listed[copy].records && !holdsOnlyPrimitives(listed[copy].records));
                std::array<LayoutID, 2> layoutsOfLiterals { LayoutID(2 * copy + 2), LayoutID(2 * copy + 3) };
                AOT_TEST_CHECK(std::ranges::equal(membersOf(types, types.at(listed[copy].records)), layoutsOfLiterals));
                copies.append(Copy { listed[copy].function, listed[copy].site, listed[copy].records });
            }
        });
        return copies;
    };
    Vector<Copy> onOneThread = copiesListedOn(1);
    for (unsigned numberOfThreads : { 4u, 8u, 16u })
        AOT_TEST_CHECK(copiesListedOn(numberOfThreads) == onOneThread);
}

std::span<const NativeTest> linkGrowthTests()
{
    static constexpr NativeTest tests[] {
        { "link-growth/link-grows-as-the-layouts-of-a-family-that-is-copied-do"_s, testLinkGrowsAsLayoutsOfCopiedFamilyDo },
        { "link-growth/callees-of-a-call-stay-as-listed-in-the-record-and-beyond-it"_s, testCalleesOfCallStayAsListedInRecordAndBeyondIt },
        { "link-growth/the-rehearsal-of-regexp-texts-opens-as-many-regions-as-a-number-says"_s, testRehearsalOpensAsManyRegionsAsNumberSays },
        { "link-growth/telling-the-name-of-a-function-again-does-nothing"_s, testTellingNameOfFunctionAgainDoesNothing },
        { "link-growth/copies-of-records-are-listed-alike-on-one-thread-and-on-many"_s, testCopiesOfRecordsAreListedAlikeOnOneThreadAndOnMany },
    };
    return tests;
}

} } // namespace JSC::AOT

#endif // ENABLE(AOT)
