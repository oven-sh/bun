/*
 * Copyright (C) 2026 Oven, Inc. All rights reserved.
 * SPDX-License-Identifier: BSD-2-Clause
 */

#include "config.h"
#include "AOTModuleLists.h"

#if ENABLE(AOT)

#include "AOTFacts.h"
#include "AOTIRProgram.h"
#include "AOTPlan.h"
#include "AOTSort.h"
#include "AOTStronglyConnectedComponents.h"
#include <algorithm>
#include <array>
#include <bit>
#include <utility>
#include <wtf/ASCIICType.h>
#include <wtf/HashMap.h>
#include <wtf/text/MakeString.h>

namespace JSC { namespace AOT {

namespace {

struct RequestTargetsOfModuleLists {
    const Vector<Typed::ModuleRequest>& requests;

    size_t size() const { return requests.size(); }
    ModuleID operator[](size_t index) const { return requests[index].target; }
};

struct ImportTargetsOfModuleLists {
    const Vector<Typed::ModuleRequest>& requests;
    ModuleID importer;

    size_t size() const { return requests.size(); }
    ModuleID operator[](size_t index) const { return requests[index].kind == Typed::ModuleRequestKind::Require ? importer : requests[index].target; }
};

using DirectoryNumbersOfModuleLists = HashMap<uint64_t, uint32_t>;
using PiecesOfModulePath = Vector<StringID, 16>;

struct ModuleListsOfChunk : ModuleLists {
    Vector<uint32_t> modulesWithFacades;
};

struct PlacesInModuleLists {
    uint32_t displayPaths { 0 };
    uint32_t requests { 0 };
    uint32_t exports { 0 };
    uint32_t indirectExports { 0 };
    uint32_t syntheticExports { 0 };
    uint32_t requiredNames { 0 };
    uint32_t exportStatements { 0 };
};

} // anonymous namespace

void forEachIndexOfLoopsInParallel(const ParallelLoops& loops, std::initializer_list<LoopBesideOthers> loopsBesideEachOther)
{
    unsigned count = 0;
    for (const LoopBesideOthers& loop : loopsBesideEachOther)
        count += loop.count;
    forEachIndexInParallel(loops, count, [&](unsigned index) {
        for (const LoopBesideOthers& loop : loopsBesideEachOther) {
            if (index < loop.count) {
                loop.body(index);
                return;
            }
            index -= loop.count;
        }
        RELEASE_ASSERT_NOT_REACHED();
    });
}

static bool unitHasCodeForModuleLists(const TableInputs& inputs, CodeUnit unit)
{
    return inputs.functions.positionOfUnit(unit, inputs.plan.conventions().indexOf(unit)).has_value() || inputs.functions.hasFusedCallEntry(unit, inputs.plan.conventions().indexOf(unit));
}

static bool moduleHasCompiledBody(const TableInputs& inputs, ModuleID id)
{
    FunctionID body = inputs.program.at(id).body;
    if (!body)
        return false;
    return unitHasCodeForModuleLists(inputs, { body, Typed::CodeRole::Body })
        || unitHasCodeForModuleLists(inputs, { body, Typed::CodeRole::ModuleStart })
        || unitHasCodeForModuleLists(inputs, { body, Typed::CodeRole::GenericCallEntry });
}

static OptionSet<AnswerAboutModule> askAboutBodyOfModule(const TableInputs& inputs, ModuleID id)
{
    const Typed::ModuleEvaluationPlan& evaluation = inputs.plan.moduleEvaluation();
    FunctionID body = inputs.program.at(id).body;
    bool bodyIsEntered = inputs.plan.moduleBodyIsEntered(id);
    if (!moduleHasCompiledBody(inputs, id)) {
        if (body && bodyIsEntered && !inputs.facts.mayBeReached(body))
            return AnswerAboutModule::IsNeverEvaluated;
        return { };
    }
    OptionSet<AnswerAboutModule> answers { AnswerAboutModule::HasCompiledBody };
    if (!evaluation.isEvaluatedByCodeAlone(id) && (evaluation.findStart(id) || bodyIsEntered))
        answers.add(AnswerAboutModule::IsBodyEnteredByRunTime);
    return answers;
}

static bool hostEntersCodeOfFunction(const TableInputs& inputs, FunctionID function)
{
    return unitHasCodeForModuleLists(inputs, inputs.plan.conventions().closureEntryOf(function)) || unitHasCodeForModuleLists(inputs, { function, Typed::CodeRole::Body });
}

static bool entryOfModuleBodyLeadsToStart(const TableInputs& inputs, FunctionID body)
{
    const Typed::CallingConventions& conventions = inputs.plan.conventions();
    return conventions.genericEntry(conventions.closureEntryOf(body)).target.role == Typed::CodeRole::ModuleStart;
}

static FunctionID functionOfVariableInClosureTable(const TableInputs& inputs, VariableID id)
{
    FunctionID planned = inputs.plan.variable(id).function;
    return planned ? planned : inputs.program.at(id).function;
}

static SlotData slotAtOffsetForModuleLists(const TableEncoder& encoder, uint32_t offset, SlotRepresentation representation)
{
    if (offset > SlotData::maxOffset) {
        encoder.build.reportLimitExceeded(LimitID::MaxFieldOffset, offset);
        return SlotData::create(0, representation);
    }
    return SlotData::create(offset, representation);
}

namespace {

struct NumbersOfImageForModuleLists {
    uint32_t shownString(StringID id) const { return encoder.stringNumber(id); }
    uint32_t nameOfText(StringID text, ASCIILiteral use, ModuleID owner) const { return encoder.identifierNumberOfText(text, use, owner); }
    uint32_t nameOfExport(StringID text) const { return encoder.identifierOrStringNumber(text); }

    uint32_t entryOfBody(FunctionID body, ModuleID owner) const
    {
        const Typed::ModuleStart* start = encoder.plan.moduleEvaluation().findStart(owner);
        if (start && !start->steps.empty() && !entryOfModuleBodyLeadsToStart(encoder.inputs, body))
            encoder.fail("EntryOfModuleBodyPassesByStepsOfItsStart"_s, owner);
        return encoder.entrypointOf(body, "the body of the module"_s, owner);
    }

    SlotData slotOfVariable(VariableID id) const
    {
        const Vector<PlacedVariable>& variables = encoder.numbers.statics().variables;
        if (id.index() >= variables.size()) {
            encoder.fail("VariableReadByTableIsNotPlaced"_s, id);
            return { };
        }
        const PlacedVariable& placed = variables[id.index()];
        switch (placed.plan.storage) {
        case Typed::VariableStorage::Statics:
            if (!placed.hasWord) {
                encoder.fail("VariableReadByTableHasNoWord"_s, id);
                return { };
            }
            return slotAtOffsetForModuleLists(encoder, placed.offset, placed.plan.representation);
        case Typed::VariableStorage::ClosureTable: {
            uint32_t entrypoint = encoder.entrypointOf(functionOfVariableInClosureTable(encoder.inputs, id), "what a table reads from the variable"_s, id);
            return entrypoint == UINT32_MAX ? SlotData { } : slotAtOffsetForModuleLists(encoder, entrypoint, SlotRepresentation::DeferredClosure);
        }
        }
        RELEASE_ASSERT_NOT_REACHED();
    }

    SlotData slotOfField(LayoutID layout, uint32_t field) const
    {
        const Typed::PlacedSlot& slot = encoder.plan.slot(layout, field);
        if (!slot.hasStorage()) {
            if (encoder.plan.isInUse(layout))
                encoder.fail("ExportedFieldWithoutSlot"_s, layout);
            return { };
        }
        return slotAtOffsetForModuleLists(encoder, slot.offset, slot.representation);
    }

    bool hasWordOfModuleValue(ModuleID id) const
    {
        const Vector<uint32_t>& offsets = encoder.numbers.statics().moduleValueOffsets;
        return id.index() < offsets.size() && offsets[id.index()] != PlacedStatics::noOffset;
    }

    SlotData slotOfModuleValue(ModuleID id) const
    {
        const Vector<uint32_t>& offsets = encoder.numbers.statics().moduleValueOffsets;
        uint32_t offset = id.index() < offsets.size() ? offsets[id.index()] : PlacedStatics::noOffset;
        if (offset == PlacedStatics::noOffset) {
            encoder.fail("ModuleValueHasNoWord"_s, id);
            return { };
        }
        return slotAtOffsetForModuleLists(encoder, offset, SlotRepresentation::JSValue);
    }

    bool hasRequireEdge(ModuleID referrer, ModuleID target) const
    {
        std::span<const RequireEdge> edges = encoder.numbers.requireEdges();
        auto found = std::ranges::lower_bound(edges, std::pair(referrer, target), { }, [](const RequireEdge& edge) {
            return std::pair(edge.referrer, edge.target);
        });
        return found != edges.end() && found->referrer == referrer && found->target == target;
    }

    const TableEncoder& encoder;
};

struct IDsNotedForModuleLists {
    void addTo(NamesOfTables& names) const
    {
        for (uint32_t id : strings) {
            names.strings.set(id);
            names.modulePathStrings.set(id);
        }
        for (uint32_t id : namesOfExports)
            names.strings.set(id);
        for (uint32_t id : textsNamedAsKeys)
            names.textsNamedAsKeys.set(id);
        for (uint32_t id : variables)
            names.variables.set(id);
        for (uint32_t id : functionsWithClosureCell)
            names.functionsWithClosureCell.set(id);
    }

    Vector<uint32_t> strings;
    Vector<uint32_t> namesOfExports;
    Vector<uint32_t> textsNamedAsKeys;
    Vector<uint32_t> variables;
    Vector<uint32_t> functionsWithClosureCell;
};

struct NamesNotedForModuleLists {
    uint32_t shownString(StringID id) const
    {
        noted.strings.append((id ? id : inputs.program.strings.emptyString()).index());
        return 0;
    }

    uint32_t nameOfText(StringID text, ASCIILiteral, ModuleID) const
    {
        noted.textsNamedAsKeys.append(text.index());
        return 0;
    }

    uint32_t nameOfExport(StringID text) const
    {
        noted.namesOfExports.append(text.index());
        return 0;
    }

    uint32_t entryOfBody(FunctionID, ModuleID) const { return 0; }

    SlotData slotOfVariable(VariableID id) const
    {
        noted.variables.append(id.index());
        switch (inputs.plan.variable(id).storage) {
        case Typed::VariableStorage::ClosureTable:
            if (FunctionID function = functionOfVariableInClosureTable(inputs, id))
                noted.functionsWithClosureCell.append(function.index());
            break;
        case Typed::VariableStorage::Statics:
            break;
        }
        return { };
    }

    bool hasWordOfModuleValue(ModuleID) const { return true; }
    SlotData slotOfModuleValue(ModuleID) const { return { }; }
    bool hasRequireEdge(ModuleID, ModuleID) const { return false; }

    const TableInputs& inputs;
    IDsNotedForModuleLists& noted;
};

} // anonymous namespace

static bool mayHavePathInPieces(const Typed::Module& module)
{
    return module.kind == ModuleKind::SourceText || module.kind == ModuleKind::Data;
}

static void forEachPieceOfModulePath(std::span<const uint8_t> path, NOESCAPE const Invocable<void(std::span<const uint8_t>)> auto& functor)
{
    if (path.empty() || path.back() == '/' || !std::ranges::contains(path, '/'))
        return;
    while (!path.empty()) {
        auto slash = std::ranges::find(path, '/');
        size_t length = slash == path.end() ? path.size() : static_cast<size_t>(slash - path.begin()) + 1;
        functor(path.first(length));
        path = path.subspan(length);
    }
}

static bool mayBeNamedByNumber(const Typed::Program& program, const Typed::Module& module)
{
    switch (module.kind) {
    case ModuleKind::SourceText:
    case ModuleKind::CommonJs:
        return true;
    case ModuleKind::Data:
        return !module.typeAttribute && !std::ranges::contains(program.string(module.path), '?');
    case ModuleKind::RuntimeSource:
    case ModuleKind::Runtime:
    case ModuleKind::External:
        return false;
    }
    RELEASE_ASSERT_NOT_REACHED();
}

static void forEachModuleWithForms(const Typed::Program& program, NOESCAPE const Invocable<void(ModuleID)> auto& functor)
{
    auto precedes = [](std::span<const uint8_t> a, std::span<const uint8_t> b) {
        return std::ranges::lexicographical_compare(a, b);
    };
    Vector<std::span<const uint8_t>> pathsWithForms;
    for (const Typed::Module& module : program.modules) {
        std::span<const uint8_t> path = program.string(module.path);
        for (size_t index = 0; index < path.size(); ++index) {
            if (path[index] == '?')
                pathsWithForms.append(path.first(index));
        }
    }
    if (pathsWithForms.isEmpty())
        return;
    AOT::sort(pathsWithForms, precedes);
    Vector<std::span<const uint8_t>> filesWithForms;
    for (uint32_t index = 0; index < program.modules.size(); ++index) {
        std::span<const uint8_t> path = program.string(program.modules[index].path);
        if (std::ranges::binary_search(pathsWithForms, path, precedes)) {
            filesWithForms.constructAndAppend(path);
            functor(ModuleID(index));
        }
    }
    if (filesWithForms.isEmpty())
        return;
    AOT::sort(filesWithForms, precedes);
    for (uint32_t index = 0; index < program.modules.size(); ++index) {
        std::span<const uint8_t> path = program.string(program.modules[index].path);
        for (size_t length = 0; length < path.size(); ++length) {
            if (path[length] == '?' && std::ranges::binary_search(filesWithForms, path.first(length), precedes))
                functor(ModuleID(index));
        }
    }
}

void hidePathsOfModules(Typed::Program& program, const Typed::Facts& facts, const Typed::Plan& plan, const BuildContext& build)
{
    using Typed::ModuleFlags;
    if (!build.options().obfuscates())
        return;

    Typed::BitVector isRead = Typed::modulesThatHostAsksFor(program);
    auto read = [&](ModuleID module) {
        if (module)
            isRead.quickSet(module.index());
    };
    for (const Typed::Module& module : program.modules) {
        read(module.referrer);
        for (const Typed::RequiredName& required : module.requiredNames)
            read(required.module);
    }
    for (const Typed::ModuleFailure& failure : program.moduleFailures) {
        // The error of an export that is absent names the module that lacks it, and that of an export statement names neither.
        if (!failure.exporter)
            read(failure.importer);
        else if (!failure.exportSpecifier)
            read(failure.exporter);
        read(failure.failedLoadRoot);
    }
    // The run time finds the forms of a file, such as "x.json?json", by the path of the file, and the file by the path of a form.
    forEachModuleWithForms(program, read);
    constexpr OptionSet<ModuleFlags> isKnownByPath {
        ModuleFlags::IsLibrary, ModuleFlags::IsBundlerHelper, ModuleFlags::ReachesModuleObjects, ModuleFlags::HasInstalledPositions, ModuleFlags::IsFoundByName,
        ModuleFlags::MayBeMocked, ModuleFlags::MayBeEvicted, ModuleFlags::IsListedInCache, ModuleFlags::IsChangedOnDiskByRun,
        ModuleFlags::IsExposedByRequireCache, ModuleFlags::IsExposedByTestRunner, ModuleFlags::IsImportedWithoutExtension, ModuleFlags::IsImportedWithOtherExtension, ModuleFlags::IsImportedAsDirectory,
    };
    for (uint32_t index = 0; index < program.modules.size(); ++index) {
        Typed::Module& module = program.modules[index];
        if (isRead.quickGet(index) || !mayBeNamedByNumber(program, module) || module.flags.containsAny(isKnownByPath))
            continue;
        if (facts.isPathReadByOperation(ModuleID(index)))
            continue;
        if (plan.moduleEvaluation().isPathNamedBySites(ModuleID(index)))
            continue;
        module.path = program.strings.intern(makeString('#', index));
    }
}

void internPiecesOfModulePaths(Typed::Program& program)
{
    std::span<const uint8_t> lastPathInPieces;
    for (const Typed::Module& module : program.modules) {
        if (!mayHavePathInPieces(module))
            continue;
        std::span<const uint8_t> path = program.string(module.path);
        size_t sizeInCommon = static_cast<size_t>(std::ranges::mismatch(path, lastPathInPieces).in1 - path.begin());
        size_t endOfPiece = 0;
        forEachPieceOfModulePath(path, [&](std::span<const uint8_t> piece) {
            endOfPiece += piece.size();
            if (endOfPiece > sizeInCommon || piece.back() != '/')
                program.strings.intern(piece);
        });
        if (endOfPiece)
            lastPathInPieces = path;
    }
}

static bool pathLiesInPiecesOutsideCyclesOfImports(const Typed::Program& program, const Typed::Module& module)
{
    return program.strings.size() <= Number24::max && mayHavePathInPieces(module) && !module.flags.contains(Typed::ModuleFlags::HasTopLevelAwait);
}

static BitVector findModulesOutsideCyclesOfImports(const Typed::Program& program)
{
    const Vector<Typed::Module>& modules = program.modules;
    Typed::StronglyConnectedComponents components = Typed::computeStronglyConnectedComponents(static_cast<unsigned>(modules.size()), [&](unsigned index) {
        return ImportTargetsOfModuleLists { modules[index].requests, ModuleID(index) };
    });
    BitVector result(modules.size());
    for (size_t index = 0; index < modules.size(); ++index) {
        if (components.membersOf(components.componentOf[index]).size() == 1)
            result.quickSet(index);
    }
    return result;
}

static PiecesOfModulePath findPiecesOfModulePath(const Typed::Program& program, const Typed::Module& module)
{
    PiecesOfModulePath pieces;
    bool everyPieceIsString = true;
    forEachPieceOfModulePath(program.string(module.path), [&](std::span<const uint8_t> piece) {
        pieces.append(program.strings.find(piece));
        everyPieceIsString &= !!pieces.last();
    });
    if (!everyPieceIsString)
        pieces.clear();
    return pieces;
}

static void numberDirectoriesOfModulePaths(const BitVector& modulesOutsideCyclesOfImports, std::span<const PiecesOfModulePath> piecesOfPaths, AnswersAboutModules& answers)
{
    DirectoryNumbersOfModuleLists numbersOfDirectories;
    Vector<std::pair<StringID, uint32_t>, 16> directoriesOfLastPath;
    answers.directoryOf.fill(Number24::max, piecesOfPaths.size());
    for (size_t index = 0; index < piecesOfPaths.size(); ++index) {
        const PiecesOfModulePath& pieces = piecesOfPaths[index];
        if (pieces.isEmpty() || !modulesOutsideCyclesOfImports.quickGet(index))
            continue;
        std::span<const StringID> names = pieces.span().first(pieces.size() - 1);
        size_t numberInCommon = 0;
        while (numberInCommon < names.size() && numberInCommon < directoriesOfLastPath.size() && directoriesOfLastPath[numberInCommon].first == names[numberInCommon])
            ++numberInCommon;
        directoriesOfLastPath.shrink(numberInCommon);
        uint32_t directory = numberInCommon ? directoriesOfLastPath.last().second : Number24::max;
        for (StringID name : names.subspan(numberInCommon)) {
            directory = numbersOfDirectories.ensure((static_cast<uint64_t>(directory) << 32 | name.index()) + 1, [&] {
                answers.directories.append({ directory, name });
                return static_cast<uint32_t>(answers.directories.size() - 1);
            }).iterator->value;
            directoriesOfLastPath.append({ name, directory });
        }
        RELEASE_ASSERT(directory < Number24::max);
        answers.directoryOf[index] = directory;
        answers.pathOrNameOf[index] = pieces.last();
    }
}

static bool moduleRunsNothingItself(const Typed::Program& program, const AnswersAboutModules& answers, ModuleID id)
{
    switch (program.at(id).kind) {
    case ModuleKind::SourceText:
        return !answers.has(id, AnswerAboutModule::IsBodyEnteredByRunTime) && (program.at(id).requiredNames.isEmpty() || answers.has(id, AnswerAboutModule::IsNeverEvaluated));
    case ModuleKind::CommonJs:
        return answers.has(id, AnswerAboutModule::IsNeverEvaluated);
    case ModuleKind::Data:
    case ModuleKind::RuntimeSource:
    case ModuleKind::Runtime:
    case ModuleKind::External:
        return false;
    }
    RELEASE_ASSERT_NOT_REACHED();
}

static void markModulesNotWorthVisiting(const Typed::Program& program, const Typed::StronglyConnectedComponents& componentsOfRequests, AnswersAboutModules& answers)
{
    const Vector<Typed::Module>& modules = program.modules;
    const Vector<uint32_t>& componentOf = componentsOfRequests.componentOf;

    BitVector componentsWorthVisiting(componentsOfRequests.numberOfComponents);
    for (uint32_t index : componentsOfRequests.members) {
        bool isWorthVisiting = !moduleRunsNothingItself(program, answers, ModuleID(index)) || std::ranges::any_of(modules[index].requests, [&](const Typed::ModuleRequest& request) {
            return componentsWorthVisiting.quickGet(componentOf[request.target.index()]);
        });
        if (isWorthVisiting)
            componentsWorthVisiting.quickSet(componentOf[index]);
    }
    for (size_t index = 0; index < modules.size(); ++index) {
        if (!componentsWorthVisiting.quickGet(componentOf[index]))
            answers.ofModules[index].add(AnswerAboutModule::IsNotWorthVisiting);
    }
}

AnswersAboutModules askAboutModules(const TableInputs& inputs, const ParallelLoops& loops)
{
    const Typed::Program& program = inputs.program;
    const Vector<Typed::Module>& modules = program.modules;
    unsigned numberOfModules = static_cast<unsigned>(modules.size());
    unsigned numberOfRuntimeFunctions = static_cast<unsigned>(program.runtimeFunctions.size());
    size_t numberOfVariables = program.variables.size();

    AnswersAboutModules answers;
    answers.ofModules = Vector<OptionSet<AnswerAboutModule>>(numberOfModules);
    answers.pathOrNameOf = Vector<StringID>(numberOfModules);
    Typed::StronglyConnectedComponents componentsOfRequests;
    BitVector modulesOutsideCyclesOfImports;
    Typed::BitVector functionsCalledByHost;
    Vector<PiecesOfModulePath> piecesOfPaths(numberOfModules);
    Vector<uint8_t> hostEntersCodeOfRuntimeFunction(FillWith { }, numberOfRuntimeFunctions, static_cast<uint8_t>(false));
    Vector<Vector<uint32_t>> variablesThatHoldMocksInRanges(numberOfRangesOfIndices(numberOfVariables));
    forEachIndexOfLoopsInParallel(loops, {
        { 1, [&](unsigned) {
            componentsOfRequests = Typed::computeStronglyConnectedComponents(numberOfModules, [&](unsigned index) {
                return RequestTargetsOfModuleLists { modules[index].requests };
            });
        } },
        { 1, [&](unsigned) { modulesOutsideCyclesOfImports = findModulesOutsideCyclesOfImports(program); } },
        { 1, [&](unsigned) { functionsCalledByHost = Typed::functionsCalledByHost(program); } },
        { numberOfModules, [&](unsigned index) {
            const Typed::Module& module = modules[index];
            answers.ofModules[index] = askAboutBodyOfModule(inputs, ModuleID(index));
            if (module.kind == ModuleKind::External && module.externalKind == ExternalKind::UncompiledCode)
                answers.ofModules[index].add(AnswerAboutModule::IsUncompiledCode);
            answers.pathOrNameOf[index] = module.path;
            if (pathLiesInPiecesOutsideCyclesOfImports(program, module))
                piecesOfPaths[index] = findPiecesOfModulePath(program, module);
        } },
        { numberOfRuntimeFunctions, [&](unsigned place) {
            FunctionID function = program.runtimeFunctions[place].function;
            hostEntersCodeOfRuntimeFunction[place] = function && hostEntersCodeOfFunction(inputs, function);
        } },
        { static_cast<unsigned>(variablesThatHoldMocksInRanges.size()), [&](unsigned range) {
            auto [first, end] = boundsOfRangeOfIndices(range, numberOfVariables);
            for (size_t index = first; index < end; ++index) {
                if (program.variables[index].flags.containsAny({ Typed::VariableFlags::HoldsMock, Typed::VariableFlags::HoldsInstance, Typed::VariableFlags::GuardsInstance, Typed::VariableFlags::AllocatesInstance, Typed::VariableFlags::HasSeveralInstances }))
                    variablesThatHoldMocksInRanges[range].append(static_cast<uint32_t>(index));
            }
        } },
    });

    markModulesNotWorthVisiting(program, componentsOfRequests, answers);
    numberDirectoriesOfModulePaths(modulesOutsideCyclesOfImports, piecesOfPaths.span(), answers);
    answers.variablesThatHoldMocks = Vector<VariableID>(numberOfModules);
    answers.instanceVariables = Vector<VariableID>(numberOfModules);
    answers.instanceGuards = Vector<VariableID>(numberOfModules);
    answers.instanceAllocators = Vector<VariableID>(numberOfModules);
    answers.severalInstancesVariables = Vector<VariableID>(numberOfModules);
    for (const Vector<uint32_t>& variables : variablesThatHoldMocksInRanges) {
        for (uint32_t index : variables) {
            OptionSet<Typed::VariableFlags> flags = program.variables[index].flags;
            Vector<VariableID>& found = flags.contains(Typed::VariableFlags::HoldsInstance) ? answers.instanceVariables
                : flags.contains(Typed::VariableFlags::GuardsInstance) ? answers.instanceGuards
                : flags.contains(Typed::VariableFlags::AllocatesInstance) ? answers.instanceAllocators
                : flags.contains(Typed::VariableFlags::HasSeveralInstances) ? answers.severalInstancesVariables
                : answers.variablesThatHoldMocks;
            VariableID& first = found[program.variables[index].module.index()];
            if (!first)
                first = VariableID(index);
        }
    }
    for (uint32_t index = 0; index < numberOfModules; ++index) {
        if (answers.ofModules[index].contains(AnswerAboutModule::IsUncompiledCode))
            answers.modulesOfUncompiledCode.append(index);
    }
    const auto& linkedFunctions = inputs.facts.linked().functions;
    FunctionID sorts = Typed::functionThatSorts(program);
    bool runTimeEntersSort = sorts && sorts.index() < linkedFunctions.size() && !linkedFunctions[sorts.index()].everyCallerIsKnown;
    for (uint32_t place = 0; place < numberOfRuntimeFunctions; ++place) {
        FunctionID function = program.runtimeFunctions[place].function;
        if (hostEntersCodeOfRuntimeFunction[place] && (functionsCalledByHost.get(function.index()) || (runTimeEntersSort && function == sorts)))
            answers.compiledRuntimeFunctions.append(place);
    }
    return answers;
}

template<typename Numbers>
static void setDisplayPathInModuleLists(const Typed::Program& program, ModuleID id, bool obfuscates, const Numbers& numbers, ModuleLists& lists, ModuleData& entry)
{
    const Typed::Module& module = program.at(id);
    std::span<const uint8_t> displayPath = module.displayPath ? program.string(module.displayPath) : std::span<const uint8_t>();
    entry.charactersInFrontOfDisplayPath = ModuleData::hasNoDisplayPath;
    if ((obfuscates && !module.runtimeModule) || displayPath.empty())
        return;
    std::span<const uint8_t> publicPath = program.string(module.path);
    if (publicPath.size() >= displayPath.size()) {
        std::span<const uint8_t> inFront = publicPath.first(publicPath.size() - displayPath.size());
        bool isCounted = inFront.size() < ModuleData::hasNoDisplayPath && std::ranges::all_of(inFront, isASCII<uint8_t>);
        if (isCounted && std::ranges::equal(publicPath.subspan(inFront.size()), displayPath)) {
            entry.charactersInFrontOfDisplayPath = static_cast<uint8_t>(inFront.size());
            return;
        }
    }
    entry.charactersInFrontOfDisplayPath = ModuleData::displayPathIsListed;
    lists.displayPaths.append({ Number24(id.index()), Number24(std::min(numbers.shownString(module.displayPath), Number24::max)) });
}

static bool mayRunAsOriginal(const Typed::Program& program, const Typed::Module& module)
{
    return module.kind == ModuleKind::CommonJs && module.body && program.at(module.body).syntax.contains(Typed::FunctionSyntax::MayRunAsOriginal);
}

template<typename Numbers>
static ModuleData createRecordForModuleLists(const TableInputs& inputs, const AnswersAboutModules& answers, ModuleID id, const Numbers& numbers)
{
    using Flag = ModuleData::Flag;
    using Typed::ModuleFlags;
    const Typed::Program& program = inputs.program;
    const Typed::Module& module = program.at(id);
    bool isModuleOfHost = module.kind == ModuleKind::RuntimeSource || module.kind == ModuleKind::Runtime;
    bool isBundlerHelper = Typed::isBundlerHelperModule(program, module);
    bool isOfLibrary = isModuleOfHost || module.flags.contains(ModuleFlags::IsLibrary) || isBundlerHelper;
    bool hasValue = module.exportsVariable || (inputs.plan.hasModuleValue(id) && numbers.hasWordOfModuleValue(id));
    bool isEntered = answers.has(id, AnswerAboutModule::IsBodyEnteredByRunTime);

    ModuleData entry { };
    entry.hasInstalledPositions = module.flags.contains(ModuleFlags::HasInstalledPositions);
    entry.loadedByLoader = module.flags.contains(ModuleFlags::IsLoadedByLoader);
    entry.throwsAtLoadOrIsReloadable = module.flags.contains(module.kind == ModuleKind::CommonJs ? ModuleFlags::IsReloadable : ModuleFlags::ThrowsAtLoad);
    entry.importedWhileItRunsOrAsNamespace = module.flags.contains(module.kind == ModuleKind::CommonJs ? ModuleFlags::IsImportableDuringEvaluation : module.kind == ModuleKind::Data ? ModuleFlags::LoaderReturnsNamespace : ModuleFlags::IsImportedAsNamespace);
    if (isModuleOfHost)
        entry.importedWhileItRunsOrAsNamespace = inputs.plan.hasRequireCacheValue(id);
    entry.evictableOrRejectsOverride = module.flags.contains(isOfLibrary ? ModuleFlags::RejectsRequireCacheOverride : ModuleFlags::MayBeEvicted);
    entry.kind = module.kind;
    entry.externalKind = module.kind != ModuleKind::External && module.flags.contains(ModuleFlags::MayBeMocked) ? ModuleData::mayBeMockedBit : module.externalKind;
    entry.exportRule = module.exportRule;
    entry.requireResult = module.requireResult;
    entry.body = optionalNumber24(isEntered ? numbers.entryOfBody(module.body, id) : UINT32_MAX);
    RELEASE_ASSERT(!module.referrer || !module.runtimeModule);
    uint32_t referrerOrRuntimeModule = module.referrer ? module.referrer.index() : module.runtimeModule ? module.runtimeModule.index() : UINT32_MAX;
    entry.referrerRuntimeModuleOrLoadGroup = optionalNumber24(referrerOrRuntimeModule);
    if (module.exportsVariable)
        entry.value = numbers.slotOfVariable(module.exportsVariable);
    else if (hasValue)
        entry.value = numbers.slotOfModuleValue(id);
    const std::pair<bool, Flag> flags[] = {
        { module.kind == ModuleKind::CommonJs && module.syntheticExports.isEmpty(), Flag::CapturesOnDemand },
        { module.kind != ModuleKind::CommonJs && module.flags.contains(ModuleFlags::HasTopLevelAwait), Flag::HasTopLevelAwait },
        { module.kind == ModuleKind::CommonJs && module.flags.contains(ModuleFlags::MayBeReevaluated), Flag::RunsAgainAfterThrow },
        { module.kind == ModuleKind::CommonJs && module.flags.contains(ModuleFlags::IsImportedAsESModule), Flag::IsImportedAsESModule },
        { mayRunAsOriginal(inputs.program, module), Flag::MayRunAsOriginal },
        { module.kind == ModuleKind::CommonJs && module.exportsVariable && inputs.facts.linked().exportsThatStayIn.get(module.exportsVariable.index()), Flag::HasUnescapedExports },
        { module.kind == ModuleKind::CommonJs && module.flags.contains(ModuleFlags::CachesEvaluationError), Flag::CachesEvaluationError },
        { module.kind == ModuleKind::SourceText && module.flags.contains(ModuleFlags::MayBeReevaluated), Flag::BodyMayRunAgain },
        { module.kind == ModuleKind::Data && module.flags.contains(ModuleFlags::IsFoundByName), Flag::IsDataFoundByName },
        { isEntered && entry.bodyFunction() && entryOfModuleBodyLeadsToStart(inputs, module.body), Flag::EvaluatesItself },
        { hasValue, Flag::HasValue },
        { isBundlerHelper, Flag::IsLibraryCodeWithFilePath },
        { module.kind == ModuleKind::SourceText && module.typeAttribute && !isOfLibrary, Flag::HasTypeInPath },
        { isOfLibrary, Flag::IsOfLibrary },
    };
    for (auto [holds, flag] : flags) {
        if (holds)
            entry.add(flag);
    }
    return entry;
}

template<typename Numbers>
static bool isAnsweredByCode(const TableInputs& inputs, const Numbers& numbers, ModuleID requester, const Typed::ModuleRequest& request)
{
    switch (inputs.program.at(request.target).kind) {
    case ModuleKind::SourceText:
    case ModuleKind::CommonJs:
        return inputs.plan.moduleEvaluation().isCalledWhereRequired(request.target) && !numbers.hasRequireEdge(requester, request.target);
    case ModuleKind::Data:
    case ModuleKind::RuntimeSource:
    case ModuleKind::Runtime:
    case ModuleKind::External:
        return false;
    }
    RELEASE_ASSERT_NOT_REACHED();
}

static bool isExportDescribedInModuleLists(const TableInputs& inputs, const Typed::ModuleExport& moduleExport)
{
    switch (moduleExport.kind) {
    case ModuleExportKind::Variable:
        return inputs.plan.variable(moduleExport.variable).isDescribedToRunTime;
    case ModuleExportKind::Namespace:
    case ModuleExportKind::Indirect:
    case ModuleExportKind::Field:
        return true;
    }
    RELEASE_ASSERT_NOT_REACHED();
}

Vector<WriterOfExportData> listWritersOfExports(const TableInputs& inputs)
{
    Vector<WriterOfExportData> writers;
    const Typed::Program& program = inputs.program;
    for (uint32_t index = 0; index < program.modules.size(); ++index) {
        uint32_t place = 0;
        for (const Typed::ModuleExport& moduleExport : program.modules[index].exports) {
            if (!isExportDescribedInModuleLists(inputs, moduleExport))
                continue;
            if (moduleExport.writer)
                writers.append({ index, place, moduleExport.writer.index() });
            ++place;
        }
    }
    return writers;
}

template<typename Numbers>
static void appendExportsToModuleLists(const TableInputs& inputs, const AnswersAboutModules& answers, ModuleID id, const Numbers& numbers, ModuleLists& lists)
{
    const Typed::Program& program = inputs.program;
    uint32_t indexInRecord = 0;
    for (const Typed::ModuleExport& moduleExport : program.at(id).exports) {
        VariableID behind = program.variableBehindExport(id, indexInRecord++);
        if (!isExportDescribedInModuleLists(inputs, moduleExport))
            continue;
        ModuleExportData entry { };
        entry.staysIn = moduleExport.isOmitted || (behind && inputs.facts.linked().exportsThatStayIn.get(behind.index()));
        entry.name = numbers.nameOfExport(moduleExport.name);
        entry.kindBits = static_cast<uint32_t>(moduleExport.kind);
        entry.isDeferred = moduleExport.phase == ImportPhase::Defer;
        entry.isFromStarExport = moduleExport.isFromStarExport;
        entry.isHiddenUntilInitialized = moduleExport.isHiddenUntilInitialized;
        if ((moduleExport.link || moduleExport.requested) && moduleExport.importName)
            numbers.nameOfText(moduleExport.importName, "what another module exports under a name of"_s, id);
        switch (moduleExport.kind) {
        case ModuleExportKind::Variable:
            entry.variable = numbers.slotOfVariable(moduleExport.variable);
            entry.isReplaceable = program.at(moduleExport.variable).flags.contains(Typed::VariableFlags::IsReplaceable);
            entry.isDeferred = !entry.isReplaceable && program.at(moduleExport.variable).module == id && program.at(moduleExport.variable).flags.contains(Typed::VariableFlags::IsImmutable);
            break;
        case ModuleExportKind::Namespace:
            entry.module = moduleExport.module.index();
            if (moduleExport.importName)
                numbers.nameOfText(moduleExport.importName, "what another module exports under a name of"_s, id);
            break;
        case ModuleExportKind::Indirect:
            entry.indirectExport = static_cast<uint32_t>(lists.indirectExports.size());
            lists.indirectExports.append({ moduleExport.module.index(), numbers.nameOfText(moduleExport.importName, "what another module exports under a name of"_s, id) });
            break;
        case ModuleExportKind::Field: {
            Typed::FieldReference exported { moduleExport.layout, *moduleExport.field };
            std::span<const Typed::FieldReference> exportedFields = program.exportedFields();
            entry.exportedField = static_cast<uint32_t>(std::ranges::lower_bound(exportedFields, exported) - exportedFields.begin());
            entry.isReplaceable = Typed::fieldAt(program, exported).flags.contains(Typed::FieldFlags::IsReplaceable);
            if (moduleExport.importName)
                numbers.nameOfText(moduleExport.importName, "what another module exports under a name of"_s, id);
            break;
        }
        }
        lists.exports.append(entry);
    }
    const std::pair<VariableID, uint32_t> hiddenVariables[] = {
        { answers.variablesThatHoldMocks[id.index()], ModuleExportData::kindBitsOfWordOfMock },
        { answers.instanceVariables[id.index()], ModuleExportData::instanceVariableKindBits },
        { answers.instanceGuards[id.index()], ModuleExportData::instanceGuardKindBits },
        { answers.instanceAllocators[id.index()], ModuleExportData::instanceAllocatorKindBits },
        { answers.severalInstancesVariables[id.index()], ModuleExportData::severalInstancesKindBits },
    };
    for (auto [variable, kindBits] : hiddenVariables) {
        if (!variable)
            continue;
        ModuleExportData entry { };
        entry.setHiddenKindBits(kindBits);
        entry.variable = numbers.slotOfVariable(variable);
        lists.exports.append(entry);
    }
}

template<typename Numbers>
static void appendModuleToModuleLists(const TableInputs& inputs, const AnswersAboutModules& answers, ModuleID id, const Numbers& numbers, ModuleLists& lists)
{
    const Typed::Program& program = inputs.program;
    const Typed::Module& module = program.at(id);
    ModuleData record = createRecordForModuleLists(inputs, answers, id, numbers);
    setDisplayPathInModuleLists(program, id, inputs.options.obfuscates(), numbers, lists, record);
    record.publicPathOrName = numbers.shownString(answers.pathOrNameOf[id.index()]);
    record.directory = Number24(answers.directoryOf[id.index()]);
    lists.setListStarts(record);
    lists.modules.append(record);

    const Typed::ModuleRequest* facadeRequest = Typed::isCommonJSFacade(program, module) ? &module.requests[0] : nullptr;
    for (const Typed::ModuleRequest& request : module.requests) {
        if (answers.ofModules[request.target.index()].containsAll({ AnswerAboutModule::IsNotWorthVisiting, AnswerAboutModule::IsNeverEvaluated }))
            continue;
        bool isRequire = request.kind == Typed::ModuleRequestKind::Require;
        if (isRequire && &request != facadeRequest && !isAnsweredByCode(inputs, numbers, id, request))
            continue;
        lists.requests.append(ModuleRequestData::create(request.target.index(), request.phase == ImportPhase::Defer, request.isDynamicStarExport, isRequire, request.isHoisted));
    }
    appendExportsToModuleLists(inputs, answers, id, numbers, lists);
    for (const Typed::SyntheticExport& syntheticExport : module.syntheticExports) {
        SyntheticExportData entry { };
        entry.name = numbers.nameOfText(syntheticExport.name, "an export that the run time fills for"_s, id);
        entry.absentIsUndefined = syntheticExport.isKnownMember;
        entry.hasVariable = !!syntheticExport.variable;
        entry.isReplaceable = syntheticExport.isReplaceable;
        entry.variable = syntheticExport.variable ? numbers.slotOfVariable(syntheticExport.variable) : SlotData { };
        lists.syntheticExports.append(entry);
    }
    if (answers.has(id, AnswerAboutModule::IsNeverEvaluated))
        return;
    for (const Typed::RequiredName& requiredName : module.requiredNames) {
        if (requiredName.specifier)
            lists.exportStatements.append({ static_cast<uint32_t>(lists.requiredNames.size()), numbers.shownString(requiredName.exportName), requiredName.dropsExportIfAbsent, numbers.shownString(requiredName.specifier), requiredName.isRequestedByStarExport });
        lists.requiredNames.append({ requiredName.module.index(), requiredName.mayBeAbsent, numbers.nameOfText(requiredName.name, "what another module must export for"_s, id) });
    }
}

template<typename Numbers>
static void appendWhatNoModuleOwnsToModuleLists(const TableInputs& inputs, const AnswersAboutModules& answers, const Numbers& numbers, ModuleLists& lists)
{
    const Typed::Program& program = inputs.program;
    lists.directories.reserveInitialCapacity(answers.directories.size());
    for (const AnswersAboutModules::Directory& directory : answers.directories)
        lists.directories.append({ Number24(directory.parent), Number24(numbers.shownString(directory.name)) });
    for (const Typed::AmbiguousExport& ambiguous : program.ambiguousExports)
        lists.ambiguousExports.append({ ambiguous.module.index(), numbers.shownString(ambiguous.name) });
    AOT::stableSort(lists.ambiguousExports, { }, &AmbiguousExportData::module);
    for (const Typed::SourceStamp& stamp : program.sourceStamps)
        lists.sourceStamps.append({ stamp.module.index(), stamp.low, stamp.high });
    AOT::stableSort(lists.sourceStamps, { }, &SourceStampData::module);
}

static void settleBodyInModuleLists(const TableEncoder& encoder, ModuleID id, ModuleData& record)
{
    const Typed::Module& module = encoder.program.at(id);
    const Typed::ModuleEvaluationPlan& evaluation = encoder.plan.moduleEvaluation();
    if (evaluation.isEvaluatedByCodeAlone(id)) {
        record.body = Number24(evaluation.findStart(id) ? ModuleData::bodyIsStartedByCompiledCode : Number24::max);
        record.flags &= ~static_cast<uint16_t>(ModuleData::Flag::EvaluatesItself);
        return;
    }
    const Typed::ModuleStart* start = evaluation.findStart(id);
    bool isEnteredAtStart = record.bodyFunction() && record.evaluatesItself();
    if (start && !start->steps.empty() && !isEnteredAtStart) {
        if (record.bodyFunction() || encoder.hasCode({ module.body, Typed::CodeRole::ModuleStart }))
            encoder.fail("ModuleStartWithStepsIsNotEntered"_s, id);
        return;
    }
    if (!record.bodyFunction() || record.evaluatesItself())
        return;
    bool isFileWithCode = module.kind == ModuleKind::SourceText || module.kind == ModuleKind::CommonJs;
    if (isFileWithCode && encoder.inputs.bodyFacts.functionsThatOnlyReturn.get(module.body.index())) {
        record.body = Number24(Number24::max);
        return;
    }
    if (evaluation.moduleThatBeginsIn(module.body) == id)
        record.add(ModuleData::Flag::EvaluatesItself);
}

static void markFacadeInModuleLists(const Typed::Program& program, ModuleID id, ModuleListsOfChunk& lists)
{
    const Typed::Module& module = program.at(id);
    ModuleData& record = lists.modules.last();
    if (module.kind == ModuleKind::CommonJs) {
        record.wrapsCommonJSModuleOrHasExportsReadOffModuleObject = module.exportsAreReadOffModuleObject;
        return;
    }
    if (!Typed::isCommonJSFacade(program, module))
        return;
    std::span<const ModuleRequestData> requests = lists.requests.span().subspan(record.firstRequest);
    uint32_t file = module.requests[0].target.index();
    if (requests.empty() || !requests.front().isRequire || requests.front().target() != file)
        return;
    record.wrapsCommonJSModuleOrHasExportsReadOffModuleObject = true;
    lists.modulesWithFacades.append(file);
}

static void forEachListOfEntriesOfModules(const auto& functor)
{
    functor(&ModuleLists::displayPaths, &PlacesInModuleLists::displayPaths);
    functor(&ModuleLists::requests, &PlacesInModuleLists::requests);
    functor(&ModuleLists::exports, &PlacesInModuleLists::exports);
    functor(&ModuleLists::indirectExports, &PlacesInModuleLists::indirectExports);
    functor(&ModuleLists::syntheticExports, &PlacesInModuleLists::syntheticExports);
    functor(&ModuleLists::requiredNames, &PlacesInModuleLists::requiredNames);
    functor(&ModuleLists::exportStatements, &PlacesInModuleLists::exportStatements);
}

static ModuleLists joinModuleListsOfChunks(const ParallelLoops& loops, const ChunksOfIndices& chunks, Vector<ModuleListsOfChunk>& listsOfChunks)
{
    Vector<PlacesInModuleLists> starts(chunks.size() + 1);
    for (unsigned chunk = 0; chunk < chunks.size(); ++chunk) {
        forEachListOfEntriesOfModules([&](auto list, auto place) {
            starts[chunk + 1].*place = starts[chunk].*place + static_cast<uint32_t>((listsOfChunks[chunk].*list).size());
        });
    }

    ModuleLists lists;
    lists.modules.grow(chunks.firstIndexOf.last() + 1);
    forEachListOfEntriesOfModules([&](auto list, auto place) {
        (lists.*list).grow(starts.last().*place);
    });
    forEachIndexInParallel(loops, chunks.size(), [&](unsigned chunk) {
        ModuleLists& part = listsOfChunks[chunk];
        const PlacesInModuleLists& start = starts[chunk];
        for (ModuleData& record : part.modules) {
            record.firstRequest = Number24(start.requests + record.firstRequest);
            record.firstExport = Number24(start.exports + record.firstExport);
            record.firstSyntheticExport = Number24(start.syntheticExports + record.firstSyntheticExport);
            record.firstRequiredName = Number24(start.requiredNames + record.firstRequiredName);
        }
        for (ModuleExportData& entry : part.exports) {
            if (entry.kindBits == static_cast<uint32_t>(ModuleExportKind::Indirect))
                entry.indirectExport += start.indirectExports;
            else if (entry.kindBits == static_cast<uint32_t>(ModuleExportKind::Field))
                entry.exportedField += starts.last().indirectExports;
        }
        for (ExportStatementData& statement : part.exportStatements)
            statement.requiredName += start.requiredNames;
        memcpySpan(lists.modules.mutableSpan().subspan(chunks.firstIndexOf[chunk]), part.modules.span());
        forEachListOfEntriesOfModules([&](auto list, auto place) {
            memcpySpan((lists.*list).mutableSpan().subspan(start.*place), (part.*list).span());
        });
        part = { };
    });
    return lists;
}

template<typename Record>
static void appendInstanceRecord(ModuleLists& lists, const Record& record)
{
    for (IndirectExportData part : std::bit_cast<std::array<IndirectExportData, 2>>(record))
        lists.indirectExports.append(part);
}

static Vector<Typed::ModuleLink> sortedLinksOf(const Typed::Program& program, ModuleID module)
{
    Vector<Typed::ModuleLink> links(program.linksOfModule(module));
    std::ranges::stable_sort(links, { }, [](const Typed::ModuleLink& link) {
        return std::pair { !link.path.isEmpty(), link.target.index() };
    });
    return links;
}

static uint32_t countReexports(const TableInputs& inputs, ModuleID module)
{
    return static_cast<uint32_t>(std::ranges::count_if(inputs.program.at(module).exports, [&](const Typed::ModuleExport& moduleExport) {
        return isExportDescribedInModuleLists(inputs, moduleExport) && (moduleExport.link || moduleExport.requested);
    }));
}

static void appendModuleInstances(const TableInputs& inputs, const NumbersOfImageForModuleLists& numbers, ModuleLists& lists)
{
    const Typed::Program& program = inputs.program;
    HashMap<uint64_t, uint32_t, DefaultHash<uint64_t>, WTF::UnsignedWithZeroKeyHashTraits<uint64_t>> firstSteps;
    auto keyOf = [](ModuleID module, uint32_t field) {
        return static_cast<uint64_t>(module.index()) << 32 | field;
    };
    uint32_t position = static_cast<uint32_t>(lists.indirectExports.size());
    for (const Typed::ModuleInstance& instance : program.moduleInstances) {
        std::span<const Typed::ModuleLink> links = program.linksOfModule(instance.module);
        position += 2 * (1 + static_cast<uint32_t>(links.size()) + countReexports(inputs, instance.module));
        for (const Typed::ModuleLink& link : sortedLinksOf(program, instance.module)) {
            if (link.link && !link.path.isEmpty())
                firstSteps.add(keyOf(instance.module, *link.link), position);
            position += static_cast<uint32_t>(link.path.size());
        }
    }
    for (const Typed::ModuleInstance& instance : program.moduleInstances) {
        auto slotOf = [&](uint32_t field) {
            return numbers.slotOfField(instance.layout, field);
        };
        uint32_t end = lists.modules[instance.module.index() + 1].firstExport;
        ModuleExportData* hidden = nullptr;
        for (uint32_t index = lists.modules[instance.module.index()].firstExport; index < end; ++index) {
            if (lists.exports[index].kindBits == ModuleExportData::instanceVariableKindBits)
                hidden = &lists.exports[index];
        }
        RELEASE_ASSERT(hidden);
        hidden->name = static_cast<uint32_t>(lists.indirectExports.size());
        RELEASE_ASSERT(hidden->name == lists.indirectExports.size());
        Vector<Typed::ModuleLink> links = sortedLinksOf(program, instance.module);
        Vector<ReexportedFieldData> reexports;
        uint32_t exportIndex = 0;
        for (const Typed::ModuleExport& moduleExport : program.at(instance.module).exports) {
            if (!isExportDescribedInModuleLists(inputs, moduleExport))
                continue;
            if (moduleExport.link || moduleExport.requested)
                reexports.append({ exportIndex, moduleExport.link ? slotOf(*moduleExport.link) : SlotData { }, (moduleExport.requested ? moduleExport.requested : moduleExport.module).index(), moduleExport.link.has_value(), numbers.nameOfText(moduleExport.importName, "what another module exports under a name of"_s, instance.module) });
            ++exportIndex;
        }
        appendInstanceRecord(lists, ModuleInstanceData { static_cast<uint32_t>(links.size()), static_cast<uint32_t>(reexports.size()), slotOf(instance.namespaceField), slotOf(instance.deferredNamespaceField) });
        uint32_t firstStep = static_cast<uint32_t>(lists.indirectExports.size() + 2 * (links.size() + reexports.size()));
        for (const Typed::ModuleLink& link : links) {
            appendInstanceRecord(lists, ModuleLinkData { link.target.index(), link.link.has_value(), link.mock.has_value(), !link.path.isEmpty(), link.link ? slotOf(*link.link) : SlotData { }, link.mock ? slotOf(*link.mock) : SlotData { }, firstStep });
            firstStep += static_cast<uint32_t>(link.path.size());
        }
        for (const ReexportedFieldData& reexported : reexports)
            appendInstanceRecord(lists, reexported);
        for (const Typed::ModuleLink& link : links) {
            for (size_t place = 0; place < link.path.size(); ++place) {
                uint32_t next = static_cast<uint32_t>(lists.indirectExports.size()) + 1;
                if (place + 1 == link.path.size())
                    next = link.rest ? firstSteps.get(keyOf(link.path[place], *link.rest)) : LinkPathStepData::noStep;
                lists.indirectExports.append(std::bit_cast<IndirectExportData>(LinkPathStepData { link.path[place].index(), next }));
            }
        }
    }
    if (!program.moduleInstances.isEmpty())
        lists.indirectExports.append(endOfModuleInstances);
}

static void markExportsBoundByRequiredNames(ModuleLists& lists)
{
    for (const RequiredNameData& requiredName : lists.requiredNames) {
        const ModuleData& exporter = lists.modules[requiredName.exporter];
        if (exporter.exportRule != SyntheticExportRule::RuntimeModule || requiredName.mayBeAbsent)
            continue;
        uint32_t end = lists.modules[requiredName.exporter + 1].firstSyntheticExport;
        for (uint32_t index = exporter.firstSyntheticExport; index < end; ++index) {
            if (lists.syntheticExports[index].name == requiredName.name)
                lists.syntheticExports[index].isBoundByRequiredName = true;
        }
    }
}

ModuleLists collectModuleLists(TableEncoder& encoder, const AnswersAboutModules& answers)
{
    const TableInputs& inputs = encoder.inputs;
    const Typed::Program& program = inputs.program;
    const ParallelLoops& loops = encoder.build.parallelLoops();
    NumbersOfImageForModuleLists numbers { encoder };

    ChunksOfIndices chunks = divideIntoChunks(static_cast<unsigned>(program.modules.size()));
    Vector<ModuleListsOfChunk> listsOfChunks(chunks.size());
    forEachIndexInParallel(loops, chunks.size(), [&](unsigned chunk) {
        ModuleListsOfChunk& lists = listsOfChunks[chunk];
        for (unsigned index = chunks.firstIndexOf[chunk]; index < chunks.firstIndexOf[chunk + 1]; ++index) {
            appendModuleToModuleLists(inputs, answers, ModuleID(index), numbers, lists);
            settleBodyInModuleLists(encoder, ModuleID(index), lists.modules.last());
            markFacadeInModuleLists(program, ModuleID(index), lists);
        }
    });

    ModuleLists lists = joinModuleListsOfChunks(loops, chunks, listsOfChunks);
    for (Typed::FieldReference exported : program.exportedFields())
        lists.indirectExports.append(std::bit_cast<IndirectExportData>(ExportedFieldData { program.at(exported.layout).module.index(), numbers.slotOfField(exported.layout, exported.field) }));
    ModuleData endRecord { };
    lists.setListStarts(endRecord);
    lists.modules.last() = endRecord;
    appendModuleInstances(inputs, numbers, lists);
    appendWhatNoModuleOwnsToModuleLists(inputs, answers, numbers, lists);
    for (const ModuleListsOfChunk& listsOfChunk : listsOfChunks) {
        for (uint32_t file : listsOfChunk.modulesWithFacades)
            lists.modules[file].wrappedByFacade = true;
    }
    for (size_t index : Typed::modulesThatHostAsksFor(program))
        lists.modules[index].add(ModuleData::Flag::IsEntryPoint);
    markExportsBoundByRequiredNames(lists);
    return lists;
}

void nameWhatModuleListsName(const TableInputs& inputs, const AnswersAboutModules& answers, const ParallelLoops& loops, NamesOfTables& names)
{
    ChunksOfIndices chunks = divideIntoChunks(static_cast<unsigned>(inputs.program.modules.size()));
    Vector<IDsNotedForModuleLists> notedByChunks(chunks.size() + 1);
    forEachIndexInParallel(loops, chunks.size(), [&](unsigned chunk) {
        NamesNotedForModuleLists numbers { inputs, notedByChunks[chunk] };
        ModuleLists lists;
        for (unsigned index = chunks.firstIndexOf[chunk]; index < chunks.firstIndexOf[chunk + 1]; ++index)
            appendModuleToModuleLists(inputs, answers, ModuleID(index), numbers, lists);
    });
    ModuleLists lists;
    appendWhatNoModuleOwnsToModuleLists(inputs, answers, NamesNotedForModuleLists { inputs, notedByChunks.last() }, lists);
    for (const IDsNotedForModuleLists& noted : notedByChunks)
        noted.addTo(names);
}

} } // namespace JSC::AOT

#endif // ENABLE(AOT)
