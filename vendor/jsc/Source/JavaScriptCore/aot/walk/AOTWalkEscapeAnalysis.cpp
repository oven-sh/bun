/*
 * Copyright (C) 2026 Oven, Inc. All rights reserved.
 * SPDX-License-Identifier: BSD-2-Clause
 */

#include "config.h"
#include "AOTWalk.h"

#if ENABLE(AOT)

#include "AOTBuiltinIDs.h"
#include "AOTCellFormat.h"
#include "AOTEffectsOfOperations.h"
#include "AOTIRProgram.h"
#include "AOTLinkTables.h"
#include "AOTOpcodeSets.h"
#include "AOTOperandKinds.h"
#include "AOTRepresentation.h"
#include "AOTSlotPlan.h"
#include "AOTSweep.h"
#include "AOTWalkBirths.h"
#include "AOTWalkKnown.h"
#include "AOTWalkTextBuilders.h"
#include <algorithm>
#include <optional>

namespace JSC { namespace AOT { namespace Typed {

static constexpr OperandUses usesThatKeepFreshObjectHere {
    OperandUse::Inspects,
    OperandUse::ReadsContents,
    OperandUse::RetainsContents,
    OperandUse::WritesContents,
    OperandUse::MovesElements,
    OperandUse::StoresByKey,
    OperandUse::DeletesByKey,
    OperandUse::AssignsFrom,
    OperandUse::ChangesIntegrity,
};

namespace {

struct FreshOperandOfEscapeAnalysis {
    Reference object;
    uint32_t operandIndex { 0 };
    bool isHeldByClosure { false };
};

} // anonymous namespace

static const LinkTables& linkTablesForEscapeAnalysis(const Walker& walker)
{
    return walker.facts().linked();
}

static Reference freshObjectNamedBy(Walker& walker, Reference name)
{
    if (!name || !name.isValue())
        return { };
    const Code& code = walker.code();
    ValueID cell = underlyingCellOf(code, name.id());
    if (code.isConstant(cell))
        return { };
    Reference object = Reference::value(cell);
    return walker.state().isFresh(object) ? object : Reference();
}

static Reference valueHeldByFreshObject(const Code& code, ValueID held)
{
    while (conversionsOfForm.contains(code.at(held).opcode))
        held = code.at(held).operand(0);
    if (code.at(held).representation == Representation::Void)
        return { };
    return code.isConstant(held) ? Reference::constant(held) : Reference::value(held);
}

static void buildByLinksBehindEscapeAnalysis(Walker& walker, const BodyValue& value)
{
    bool isBuilt = (walker.has(Mechanism::BuiltinCalls) && callBuiltin(walker, value))
        || (walker.has(Mechanism::Inlining) && inlineCallee(walker, value))
        || (walker.has(Mechanism::DirectCalls) && callDirectly(walker, value))
        || (walker.has(Mechanism::TypedOperations) && buildTypedOperation(walker, value))
        || replaceOperation(walker, value);
    if (!isBuilt)
        walker.copy(value);
}

static Reference rootOfObjectBuiltFor(Walker& walker, const BodyValue& value, uint32_t numberOfRecordsBefore)
{
    Reference name = walker.referenceOf(value.id());
    if (!name || !name.isValue())
        return { };
    const Code& code = walker.code();
    ValueID cell = underlyingCellOf(code, name.id());
    if (code.isConstant(cell) || cell.index() < numberOfRecordsBefore)
        return { };
    return Reference::value(cell);
}

static ALWAYS_INLINE bool givesObjectThatNothingElseNames(const Operation& made)
{
    Opcode opcode = made.opcode;
    EffectTraits traits = made.traits();
    if (!allocationsOfEscapeAnalysis.contains(opcode) || traits.mayWriteObservableState() || traits.mayRunOtherCode())
        return false;

    if (opcode == Opcode::NewClosure) {
        if (made.isHeldByClosureTable() || made.isMadeOnDemand())
            return false;
        switch (made.closureForm()) {
        case ClosureForm::Full:
        case ClosureForm::Slim:
            return true;
        case ClosureForm::Deferred:
        case ClosureForm::Singleton:
            return false;
        }
        RELEASE_ASSERT_NOT_REACHED();
    }

    uint32_t numberOfDeclaredOperands = numberOfNamedOperandsOf(opcode) + hasVariadicOperand(opcode);
    for (uint32_t operandIndex = 0; operandIndex < numberOfDeclaredOperands; ++operandIndex) {
        if (operandUsesOf(opcode, operandIndex).contains(OperandUse::Returns))
            return false;
    }
    return true;
}

static Reference keyOfPropertiesAsListed()
{
    return Reference::postponed(Reference::indexMask - 2);
}

static void noteWhatNewObjectFillsIn(Walker& walker, Reference object, const Operation& made, size_t numberOfFieldsWritten)
{
    const Program& program = walker.program();
    LayoutID layout = made.layout();
    if (!walker.plan().layout(layout).hasSlots())
        return;

    WalkState& state = walker.state();
    std::span<const FieldIndex> fillers = walker.fillersOfAllocation(object);
    std::optional<FieldIndex> environmentOfClosures = walker.plan().layout(layout).environmentOfDeferredClosures;
    size_t numberOfNamesListed = made.fields().size() - (environmentOfClosures && !made.fields().empty() && made.fields().back() == *environmentOfClosures);
    bool isAsAllocated = fillers.empty() && (numberOfFieldsWritten == SIZE_MAX || numberOfNamesListed == numberOfFieldsWritten);
    if (made.prototypeOperand() && program.prototypeMaySelectOtherClass(layout)) {
        std::optional<PlacedAllocation> placed = isAsAllocated ? walker.plan().allocation(program, layout, made.fields()) : std::nullopt;
        if (placed && placed->orderWord == unorderedOrderWord)
            state.noteOrderWord(object, unorderedOrderWord);
        return;
    }

    bool isEnvironment = program.at(layout).isEnvironment();
    if (isEnvironment)
        walker.noteThatUnitMakesScope();
    state.noteShape(object, isEnvironment ? walker.types().forEnvironment(layout) : walker.types().forLayout(layout));
    if (!isEnvironment) {
        OptionSet<CellFact> facts { CellFact::NotFrozen, CellFact::IsExtensible };
        if (!made.prototypeOperand())
            facts.add(CellFact::HasLayoutPrototype);
        if (isAsAllocated)
            facts.add(CellFact::NoFieldOutsideSlot);
        state.recordCellFacts(object, facts);
        std::optional<PlacedAllocation> placed = isAsAllocated ? walker.plan().allocation(program, layout, made.fields()) : std::nullopt;
        if (placed)
            state.noteOrderWord(object, placed->orderWord);
    }

    auto fields = made.fields();
    std::span<const ValueID> values = made.valuesOperands();
    if (fields.size() != values.size())
        return;
    const Code& code = walker.code();
    for (size_t index = 0; index < fields.size(); ++index) {
        if (!values[index] || !walker.plan().slot(layout, fields[index]).hasStorage() || std::ranges::find(fillers, fields[index]) != fillers.end()
            || walker.plan().layout(layout).environmentOfDeferredClosures == fields[index])
            continue;
        bool defersClosure = walker.plan().slot(layout, fields[index]).representation == SlotRepresentation::DeferredClosure;
        if (defersClosure && !isClosureLeftUnmade(walker, Reference::value(values[index])))
            continue;
        FieldReference field { layout, fields[index] };
        Reference value = defersClosure ? Reference::value(values[index]) : valueHeldByFreshObject(code, values[index]);
        if (isEnvironment)
            walker.noteEnvironmentField(object, field, value);
        else
            state.noteSlot(object, field, value);
    }
    if (!isEnvironment && fields.size() == numberOfFieldsWritten && fillers.empty())
        state.noteElement(object, keyOfPropertiesAsListed(), object);
    state.noteElementsLieOutsideViews(object);
}

static Reference positionInFreshList(Walker& walker, uint32_t position)
{
    Draft index(Opcode::Integer);
    index.setInteger(static_cast<int64_t>(position));
    return walker.constant(WTF::move(index));
}

static Reference keyOfLengthOfFreshList(Walker& walker)
{
    Draft key(Opcode::String);
    key.setString(walker.program().stringOf(BuiltinNames::length));
    return walker.constant(WTF::move(key));
}

bool isListOfKnownLength(Walker& walker, const WalkState& state, Reference list)
{
    Reference length = state.element(list, keyOfLengthOfFreshList(walker));
    return length ? length.isConstant() : lengthOfListMadeInSight(walker, state, list).has_value();
}

static void noteWhatNewArrayFillsIn(Walker& walker, Reference object, const Operation& made)
{
    WalkState& state = walker.state();
    std::span<const uint32_t> holes = made.holes();
    uint32_t position = 0;
    for (ValueID element : made.elementsOperands()) {
        for (; !holes.empty() && holes.front() == position; holes = holes.subspan(1))
            ++position;
        if (Reference key = positionInFreshList(walker, position++))
            state.noteElement(object, key, valueHeldByFreshObject(walker.code(), element));
    }
    state.noteElement(object, keyOfLengthOfFreshList(walker), positionInFreshList(walker, position + static_cast<uint32_t>(holes.size())));
    state.noteElementsLieOutsideViews(object);
    state.noteShape(object, made.type);
}

static Reference variableInMappedArguments(uint32_t parameter)
{
    return Reference::postponed(parameter);
}

static Reference keyOfListBehindParameters()
{
    return Reference::postponed(Reference::indexMask - 1);
}

static void noteWhatArgumentsObjectHolds(Walker& walker, Reference object, const Operation& made)
{
    WalkState& state = walker.state();
    const Code& code = walker.code();
    bool isMapped = made.opcode == Opcode::CreateMappedArguments;
    uint32_t position = 0;
    for (ValueID parameter : made.parametersOperands()) {
        state.noteElement(object, isMapped ? variableInMappedArguments(position) : positionInFreshList(walker, position), valueHeldByFreshObject(code, parameter));
        ++position;
    }

    Reference list = valueHeldByFreshObject(code, made.restOperand());
    if (std::optional<Vector<Reference, 8>> others = elementsOfFreshList(walker, list)) {
        for (Reference other : *others)
            state.noteElement(object, positionInFreshList(walker, position++), other);
    }
    FunctionID function = code.inlineFrames()[made.origin().inlineFrame].callee;
    if (function && walker.program().at(function).has(FunctionFlags::HasHiddenRest))
        state.noteElement(object, keyOfListBehindParameters(), list);
    state.noteElement(object, keyOfLengthOfFreshList(walker), valueHeldByFreshObject(code, made.countOperand()));
    state.noteElementsLieOutsideViews(object);
    state.noteShape(object, made.type);
}

static size_t numberOfFieldsWrittenForEscapeAnalysis(const Walker& walker, const BodyValue& allocation, const Operation& made)
{
    if (allocation.opcode() == Opcode::NewObject)
        return allocation.as<Opcode::NewObject>().fields().size() + walker.numberOfValuesThatBirthListsFromBehind();
    if (allocation.opcode() != Opcode::Data)
        return SIZE_MAX;
    DataID data = allocation.as<Opcode::Data>().data();
    const DataNode::Object* constant = data ? walker.program().at(data).root.tryAs<DataNode::Object>() : nullptr;
    return constant ? constant->members.size() : SIZE_MAX;
}

static_assert(allocationsOfEscapeAnalysis.contains(Opcode::NewArrayLike));

static bool noteWhatListMadeWithLengthHolds(Walker& walker, Reference object, const Operation& made)
{
    const Code& code = walker.code();
    ValueID length = made.lengthOperand();
    if (made.sourceOperand() || !length || !code.isConstant(length) || code.at(length).opcode != Opcode::Integer)
        return false;
    int64_t known = code.at(length).integer();
    if (known < 0 || known > static_cast<int64_t>(UINT32_MAX))
        return false;
    WalkState& state = walker.state();
    state.noteElement(object, keyOfLengthOfFreshList(walker), positionInFreshList(walker, static_cast<uint32_t>(known)));
    state.noteElementsLieOutsideViews(object);
    state.noteShape(object, made.type);
    return true;
}

static bool buildAllocationOfFreshObject(Walker& walker, const BodyValue& allocation)
{
    uint32_t numberOfRecordsBefore = walker.code().numberOfValues();
    buildByLinksBehindEscapeAnalysis(walker, allocation);

    Reference object = rootOfObjectBuiltFor(walker, allocation, numberOfRecordsBefore);
    if (!object)
        return true;
    const Operation& made = walker.code().at(object.id());
    if (!givesObjectThatNothingElseNames(made))
        return true;

    if (made.opcode == Opcode::NewObject)
        noteWhatNewObjectFillsIn(walker, object, made, numberOfFieldsWrittenForEscapeAnalysis(walker, allocation, made));
    else if (made.opcode == Opcode::NewArray) {
        if (made.elementsOperands().empty())
            walker.noteReleasableArrayMade();
        noteWhatNewArrayFillsIn(walker, object, made);
    } else if (argumentsObjectsOfEscapeAnalysis.contains(made.opcode))
        noteWhatArgumentsObjectHolds(walker, object, made);
    else if ((made.opcode == Opcode::Data && hasKind(walker.types(), made.type, OperandKind::Array)) || made.opcode == Opcode::NewRegExp)
        walker.state().noteShape(object, made.type);
    walker.state().noteFresh(object);
    noteStorageOfListMade(walker, object);
    walker.bind(allocation.id(), object);
    return true;
}

void noteFreshList(Walker& walker, Reference list)
{
    if (!walker.has(Mechanism::EscapeAnalysis) || !list || !list.isValue())
        return;
    const Operation& made = walker.code().at(list.id());
    if ((made.opcode != Opcode::NewArray && made.opcode != Opcode::NewArrayLike) || !givesObjectThatNothingElseNames(made))
        return;
    if (made.opcode == Opcode::NewArrayLike) {
        if (noteWhatListMadeWithLengthHolds(walker, list, made))
            walker.state().noteFresh(list);
        return;
    }
    if (made.elementsOperands().empty())
        walker.noteReleasableArrayMade();
    noteWhatNewArrayFillsIn(walker, list, made);
    walker.state().noteFresh(list);
    noteStorageOfListMade(walker, list);
}

void noteFreshObject(Walker& walker, Reference name, size_t numberOfFieldsWritten)
{
    if (!walker.has(Mechanism::EscapeAnalysis) || !name || !name.isValue())
        return;
    ValueID cell = underlyingCellOf(walker.code(), name.id());
    const Operation& made = walker.code().at(cell);
    if (walker.code().isConstant(cell) || made.opcode != Opcode::NewObject || !givesObjectThatNothingElseNames(made))
        return;
    noteWhatNewObjectFillsIn(walker, Reference::value(cell), made, numberOfFieldsWritten);
    walker.state().noteFresh(Reference::value(cell));
}

static std::optional<std::span<const FieldIndex>> fieldsListedByOrderWordInEscapeAnalysis(const Walker& walker, LayoutID layout, uint32_t orderWord)
{
    const KeyOrders& orders = walker.plan().keyOrders();
    uint32_t count = countOf(orderWord);
    if (orderWord & ~orderAndCountMask || isOrderStoredOutOfLine(orderWord) || !orderWordTellsOwnKeysOf(walker, layout))
        return std::nullopt;
    if (!count)
        return std::span<const FieldIndex>();
    if (orderOf(orderWord) >= orders.numberOfOrdersOf(layout) || count > orders.order(layout, orderOf(orderWord)).size())
        return std::nullopt;
    return orders.order(layout, orderOf(orderWord)).first(count);
}

bool orderWordContainsField(const Walker& walker, Reference object, uint32_t orderWord, FieldIndex field)
{
    const Operation& made = walker.code().at(object.id());
    std::optional<PlacedAllocation> placed = walker.plan().allocation(walker.program(), made.layout(), made.fields());
    if (placed && orderWord == placed->orderWord && std::ranges::contains(made.fields(), field))
        return true;
    std::optional<std::span<const FieldIndex>> listed = fieldsListedByOrderWordInEscapeAnalysis(walker, made.layout(), orderWord);
    return listed && std::ranges::contains(*listed, field);
}

std::optional<Vector<PropertyOfFreshObject, 8>> propertiesOfFreshObject(Walker& walker, Reference name)
{
    Reference object = freshObjectNamedBy(walker, name);
    WalkState& state = walker.state();
    if (!object || !state.shapeOf(object) || !state.element(object, keyOfPropertiesAsListed()))
        return std::nullopt;
    const Operation& made = walker.code().at(object.id());
    const Program& program = walker.program();
    LayoutID layout = made.layout();
    if (made.opcode != Opcode::NewObject || program.at(layout).kind != LayoutKind::Record || !walker.plan().slots().layout(layout).appendedKeys.isEmpty())
        return std::nullopt;
    std::optional<PlacedAllocation> placed = walker.plan().allocation(program, layout, made.fields());
    std::optional<uint32_t> orderWord = state.orderWordOf(object);
    if (!placed || !orderWord)
        return std::nullopt;
    std::span<const FieldIndex> created = made.fields();
    if (*orderWord != placed->orderWord) {
        std::optional<std::span<const FieldIndex>> createdSince = fieldsListedByOrderWordInEscapeAnalysis(walker, layout, *orderWord);
        if (!createdSince || !std::ranges::all_of(created, [&](FieldIndex listed) { return std::ranges::contains(*createdSince, listed); }))
            return std::nullopt;
        created = *createdSince;
    }

    Vector<PropertyOfFreshObject, 8> properties;
    for (FieldIndex listed : created) {
        FieldReference field { layout, listed };
        Reference value = state.slot(object, field);
        TypeID type = value && !isClosureLeftUnmade(walker, value) ? walker.typeOf(value) : TypeID();
        if (!type || (walker.types().at(type).primitives & Primitive::Absent))
            return std::nullopt;
        properties.append({ field, value });
    }
    return properties;
}

static void checkWhatFilledObjectRestsOn(Walker& walker, Reference object, LayoutID layout, std::span<const FieldIndex> fields, std::span<const Reference> values, Origin origin)
{
    walker.checkFactsRememberedOfCell(object, origin);
    for (size_t place = 0; place < fields.size() && !walker.isUnreachable(); ++place) {
        if (!walker.types().at(walker.typeOf(values[place])).isJavaScriptValue() || holdsBrandOfClass(walker, { layout, fields[place] }))
            continue;
        Draft read(Opcode::GetSlot, origin);
        read.setObjectOperand(object);
        read.setKey(walker.plan().slots().keyOf(walker.program(), { layout, fields[place] }));
        read.setReceivers(walker.types().at(walker.types().forLayout(layout)).layouts);
        read.setLevel(KnowledgeLevel::Proven);
        walker.checkThatMemoryAnswersAsBelieved(values[place], WTF::move(read));
    }
}

Reference allocateFilledObject(Walker& walker, Reference returned, Origin origin)
{
    if (!returned || !returned.isValue() || walker.isUnreachable() || !walker.has(Mechanism::EscapeAnalysis) || !walker.has(Mechanism::TypedOperations))
        return returned;
    const Program& program = walker.program();
    const Plan& plan = walker.plan();
    const Code& code = walker.code();
    const WalkState& state = walker.state();
    ValueID cell = underlyingCellOf(code, returned.id());
    if (code.isConstant(cell) || code.at(cell).opcode != Opcode::NewObject || !walker.wasBuiltInCurrentFrame(cell))
        return returned;
    Reference object = Reference::value(cell);
    const Operation& made = code.at(cell);
    LayoutID layout = made.layout();
    const PlannedLayout& planned = plan.layout(layout);
    LayoutKind kind = program.at(layout).kind;
    if ((kind != LayoutKind::Instance && kind != LayoutKind::Record) || !planned.holdsCompiledObjects() || planned.environmentOfDeferredClosures || planned.cellsAreHandedBack)
        return returned;
    ValueID prototype = made.prototypeOperand();
    if (!state.isFresh(object) || (prototype && program.prototypeMaySelectOtherClass(layout)) || made.storage() != AllocationStorage::Heap || !walker.fillersOfAllocation(object).empty())
        return returned;
    if (!hasPrototypeOfConstruction(walker, object, layout))
        return returned;
    std::optional<uint32_t> orderWord = state.orderWordOf(object);
    OptionSet<CellFact> known = state.cellFacts(object);
    if (!orderWord || !known.containsAll({ CellFact::NotFrozen, CellFact::IsExtensible, CellFact::NoFieldOutsideSlot }) || (!prototype && !known.contains(CellFact::HasLayoutPrototype)))
        return returned;
    std::optional<std::span<const FieldIndex>> fields = fieldsListedByOrderWordInEscapeAnalysis(walker, layout, *orderWord);
    if (!fields || fields->size() <= made.fields().size())
        return returned;

    Vector<Reference, 16> values;
    for (FieldIndex field : *fields) {
        Reference value = state.slot(object, { layout, field });
        TypeID type = value && value.isRecord() && !isClosureLeftUnmade(walker, value) ? walker.typeOf(value) : TypeID();
        if (!type || (walker.types().at(type).primitives & Primitive::Absent) || planned.slots[field].storage != SlotStorage::Inline || !valueFitsSlot(walker, { layout, field }, value))
            return returned;
        if (walker.hasStringsInBuilders() && isStringInBuilder(walker, value))
            return returned;
        values.append(value);
    }
    static constexpr ptrdiff_t mostWaitingValues = 16;
    if (std::ranges::count_if(values, [](Reference value) { return value.isValue(); }) > mostWaitingValues)
        return returned;
    std::optional<PlacedAllocation> placed = plan.allocation(program, layout, *fields);
    if (!placed || placed->orderWord != *orderWord)
        return returned;
    bool bearsNoMark = !placed->isBornUnfinished && known.contains(CellFact::BearsNoMark);
    bool hasLayoutPrototype = known.contains(CellFact::HasLayoutPrototype);

    origin.isTailCall = false;
    if (walker.checksProofsOf(ProofSource::Lifetime)) {
        checkWhatFilledObjectRestsOn(walker, object, layout, *fields, values.span(), origin);
        return returned;
    }
    Draft allocation(Opcode::NewObject, origin);
    allocation.standsForNoValueOfInput = true;
    allocation.setLayout(layout);
    if (prototype)
        allocation.setPrototypeOperand(code.isConstant(prototype) ? Reference::constant(prototype) : Reference::value(prototype));
    allocation.setFields(*fields);
    allocation.setValuesOperands(values.span());
    walker.chooseConservativeFields(allocation);
    allocation.setEndsNoGuards(made.endsNoGuards());
    if (walker.makerLacksWhatIsHeldFilled(allocation))
        return returned;
    Reference filled = walker.build(WTF::move(allocation));
    if (!filled)
        return returned;
    noteFreshObject(walker, filled, fields->size());
    notePrototypeOfConstruction(walker, filled, layout);
    if (bearsNoMark && (hasLayoutPrototype || !planned.marksOtherPrototypes))
        walker.state().recordCellFacts(filled, CellFact::BearsNoMark);
    if (hasLayoutPrototype)
        walker.state().recordCellFacts(filled, CellFact::HasLayoutPrototype);
    return filled;
}

static constexpr OpcodeSet opcodesOfListsThatMeet { Opcode::NewArray, Opcode::Data };

static constexpr OptionSet<CellFact> factsOfMergeableObject { CellFact::NotFrozen, CellFact::NoFieldOutsideSlot, CellFact::HasLayoutPrototype };

static bool isAllocatedAlikeEverywhere(Walker& walker, LayoutID layout)
{
    const Program& program = walker.program();
    LayoutID declared = declaredLayoutOf(program, layout);
    if (!declared || program.at(declared).has(LayoutFlags::IsConstructorFunction))
        return false;
    LayoutKind kind = program.at(declared).kind;
    return kind == LayoutKind::Record || (kind == LayoutKind::Instance && walker.facts().isEvaluatedAtMostOnce(declared));
}

static ArrayStorage numericStorageOfElements(Walker& walker, std::span<const Reference> elements)
{
    bool areInt32 = true;
    bool mayHaveFraction = false;
    for (Reference element : elements) {
        TypeID proven = element ? walker.typeOf(element) : TypeID();
        if (!proven || !walker.types().at(proven).isNumber())
            return ArrayStorage::Other;
        areInt32 &= walker.types().at(proven).isInt32();
        mayHaveFraction |= !!(walker.types().at(proven).primitives & Primitive::Number & ~Primitive::NumberWithoutFraction);
    }
    if (elements.empty())
        return ArrayStorage::Other;
    return areInt32 ? ArrayStorage::Int32 : mayHaveFraction ? ArrayStorage::Double : ArrayStorage::Other;
}

static Draft draftOfMergeableObject(Walker& walker, const MergeableObject& merged, Origin origin)
{
    origin.isTailCall = false;
    if (merged.length) {
        const ClassPart* written = singleBuiltinClassOf(walker.types(), walker.types().at(merged.shape));
        TypeID contents = written ? written->writtenContentsAt(walker.program().builtins(), ContentsSlot::Element) : TypeID();
        Draft allocation(Opcode::NewArray, origin);
        allocation.standsForNoValueOfInput = true;
        allocation.setContents(contents ? contents : TypeID(TypeTable::anything));
        allocation.setVariadicOperands(merged.values.span());
        walker.chooseConservativeFields(allocation);
        if (walker.has(Mechanism::TypedOperations) && allocation.arrayStorage() == ArrayStorage::Other && (!contents || walker.types().at(contents).isAnything()))
            allocation.setArrayStorage(numericStorageOfElements(walker, merged.values.span()));
        if (allocation.arrayStorage() != ArrayStorage::Other)
            walker.count(StatisticID::MergedLiteralsAllocatedNumeric);
        return allocation;
    }
    Draft allocation(Opcode::NewObject, origin);
    allocation.standsForNoValueOfInput = true;
    allocation.setLayout(merged.layout);
    allocation.setFields(merged.fields.span());
    allocation.setValuesOperands(merged.values.span());
    walker.chooseConservativeFields(allocation);
    return allocation;
}

TypeID typeOfMergeableObject(Walker& walker, const MergeableObject& merged)
{
    return walker.resultTypeOf(draftOfMergeableObject(walker, merged, walker.originOfOperation()));
}

bool holdsBrandOfClass(const Walker& walker, FieldReference field)
{
    constexpr OptionSet<FieldFlags> brands { FieldFlags::IsBrand, FieldFlags::IsBrandOfMethods };
    const Vector<Field>& fields = walker.program().at(field.layout).fields;
    return field.field < fields.size() && fields[field.field].flags.containsAny(brands);
}

static std::optional<MergeableObject> findMergeableArray(Walker&, const WalkState&, ValueID cell);

std::optional<MergeableObject> findMergeableObject(Walker& walker, const WalkState& state, ValueID cell)
{
    static constexpr size_t maxFields = 8;
    const Code& code = walker.code();
    const Plan& plan = walker.plan();
    if (code.isConstant(cell))
        return std::nullopt;
    Reference object = Reference::value(cell);
    if (!state.isFresh(object))
        return std::nullopt;
    const Operation& made = code.at(cell);
    bool isMergedArray = made.opcode == Opcode::Parameter && walker.isMergedFreshObject(cell) && state.element(object, keyOfLengthOfFreshList(walker));
    if (isMergedArray || opcodesOfListsThatMeet.contains(made.opcode))
        return findMergeableArray(walker, state, cell);
    MergeableObject found;
    found.shape = state.shapeOf(object);
    if (!found.shape)
        return std::nullopt;
    if (made.opcode == Opcode::NewObject) {
        if (made.prototypeOperand() || made.storage() != AllocationStorage::Heap || !walker.fillersOfAllocation(object).empty())
            return std::nullopt;
        found.layout = made.layout();
    } else if (made.opcode == Opcode::Parameter && walker.isMergedFreshObject(cell) && walker.types().at(found.shape).hasOnlyLayouts())
        found.layout = singleLayoutOf(walker.types(), walker.types().at(found.shape));
    if (!found.layout || !isAllocatedAlikeEverywhere(walker, found.layout))
        return std::nullopt;
    const PlannedLayout& planned = plan.layout(found.layout);
    if (!planned.holdsCompiledObjects() || planned.environmentOfDeferredClosures || planned.cellsAreHandedBack)
        return std::nullopt;
    std::optional<uint32_t> orderWord = state.orderWordOf(object);
    if (!orderWord || !state.cellFacts(object).containsAll(factsOfMergeableObject))
        return std::nullopt;
    std::optional<std::span<const FieldIndex>> fields = fieldsListedByOrderWordInEscapeAnalysis(walker, found.layout, *orderWord);
    if (!fields || fields->empty() || fields->size() > maxFields)
        return std::nullopt;
    std::optional<PlacedAllocation> placed = plan.allocation(walker.program(), found.layout, *fields);
    if (!placed || placed->orderWord != *orderWord)
        return std::nullopt;
    found.orderWord = *orderWord;
    for (FieldIndex field : *fields) {
        Reference value = state.slot(object, { found.layout, field });
        TypeID type = value && value.isRecord() && !isClosureLeftUnmade(walker, value) ? walker.typeOf(value) : TypeID();
        if (!type || (walker.types().at(type).primitives & Primitive::Absent) || planned.slots[field].storage != SlotStorage::Inline || !valueFitsSlot(walker, { found.layout, field }, value))
            return std::nullopt;
        if (walker.hasStringsInBuilders() && isStringInBuilder(walker, value))
            return std::nullopt;
        found.fields.append(field);
        found.values.append(value);
    }
    if (!walker.has(Mechanism::TypedOperations) || walker.makerLacksWhatIsHeldFilled(draftOfMergeableObject(walker, found, walker.originOfOperation())))
        return std::nullopt;
    return found;
}

bool arrivesAsMergedObject(Walker& walker, ValueID cell, const MergeableObject& expected)
{
    std::optional<MergeableObject> arriving = findMergeableObject(walker, walker.state(), cell);
    if (arriving && expected.length)
        return arriving->length && arriving->values.size() == expected.values.size();
    if (!arriving || arriving->length || arriving->layout != expected.layout || arriving->shape != expected.shape || arriving->orderWord != expected.orderWord)
        return false;
    for (size_t place = 0; place < expected.fields.size(); ++place) {
        if (holdsBrandOfClass(walker, { expected.layout, expected.fields[place] }) && arriving->values[place] != expected.values[place])
            return false;
    }
    return true;
}

void noteMergedObject(Walker& walker, Reference parameter, const MergeableObject& merged)
{
    WalkState& state = walker.state();
    state.noteShape(parameter, merged.shape);
    if (merged.length) {
        state.noteElement(parameter, keyOfLengthOfFreshList(walker), merged.length);
        state.noteElementsLieOutsideViews(parameter);
    } else {
        state.recordCellFacts(parameter, factsOfMergeableObject);
        state.noteOrderWord(parameter, merged.orderWord);
        for (size_t place = 0; place < merged.fields.size(); ++place) {
            if (FieldReference field { merged.layout, merged.fields[place] }; holdsBrandOfClass(walker, field))
                state.noteSlot(parameter, field, merged.values[place]);
        }
    }
    state.noteFresh(parameter);
    walker.recordMergedFreshObject(parameter.id());
}

Reference allocateMergeableObject(Walker& walker, const MergeableObject& merged, Origin origin)
{
    if (walker.isUnreachable())
        return { };
    Reference object = walker.build(draftOfMergeableObject(walker, merged, origin));
    if (!object)
        return { };
    if (merged.length) {
        noteFreshList(walker, object);
        return object;
    }
    noteFreshObject(walker, object, merged.fields.size());
    walker.state().recordCellFacts(object, CellFact::HasLayoutPrototype);
    return object;
}

Reference allocateMergedObject(Walker& walker, ValueID parameter, Origin origin)
{
    std::optional<MergeableObject> merged = findMergeableObject(walker, walker.state(), parameter);
    return merged ? allocateMergeableObject(walker, *merged, origin) : Reference();
}

Reference allocateFilledObjectAtReturn(Walker& walker, Reference returned, Origin origin)
{
    const Function& maker = walker.program().at(walker.currentFunction());
    return maker.isCoroutine() || maker.isModuleBody() ? returned : allocateFilledObject(walker, returned, origin);
}

static constexpr OpcodeSet readsThatProveNoSlotFilledInEscapeAnalysis { Opcode::GetSlotOrUndefined, Opcode::GetDeferredClosureSlotOrUndefined };

static bool mayMeetAsSlot(Walker& walker, Reference value, Reference holder)
{
    const Code& code = walker.code();
    TypeID type = value && value.isRecord() && !isClosureLeftUnmade(walker, value) ? walker.typeOf(value) : TypeID();
    return type && !(walker.types().at(type).primitives & Primitive::Absent)
        && !(value.isValue() && (readsThatProveNoSlotFilledInEscapeAnalysis.contains(code.at(value.id()).opcode) || underlyingCellOf(code, value.id()) == holder.id()));
}

Reference knownElementOfArray(Walker& walker, const WalkState& state, Reference array, Reference position)
{
    Reference value = state.element(array, position);
    if (value || !position.isConstant() || walker.code().at(position.id()).opcode != Opcode::Integer)
        return value;
    return elementWrittenInListMadeInSight(walker, state, array, static_cast<uint32_t>(walker.code().at(position.id()).integer()));
}

static std::optional<MergeableObject> findMergeableArray(Walker& walker, const WalkState& state, ValueID cell)
{
    static constexpr int64_t maxElements = 8;
    const Code& code = walker.code();
    Reference array = Reference::value(cell);
    MergeableObject found;
    found.shape = state.shapeOf(array);
    if (!found.shape || !hasKind(walker.types(), found.shape, OperandKind::Array) || !walker.has(Mechanism::TypedOperations))
        return std::nullopt;
    found.length = state.element(array, keyOfLengthOfFreshList(walker));
    if (std::optional<uint32_t> written = found.length ? std::nullopt : lengthOfListMadeInSight(walker, state, array))
        found.length = positionInFreshList(walker, *written);
    if (!found.length || !found.length.isConstant() || code.at(found.length.id()).opcode != Opcode::Integer)
        return std::nullopt;
    int64_t length = code.at(found.length.id()).integer();
    if (length < 1 || length > maxElements)
        return std::nullopt;
    for (uint32_t position = 0; position < length; ++position) {
        Reference value = knownElementOfArray(walker, state, array, positionInFreshList(walker, position));
        if (!mayMeetAsSlot(walker, value, array) || (walker.hasStringsInBuilders() && isStringInBuilder(walker, value)))
            return std::nullopt;
        found.values.append(value);
    }
    const Operation& made = code.at(cell);
    if (made.opcode == Opcode::Parameter && !walker.types().isSubset(typeOfMergeableObject(walker, found), made.type))
        return std::nullopt;
    return found;
}

static std::optional<ObjectsThatMeet> findListsThatMeetAsOne(Walker& walker, std::span<const WalkState* const> ways, std::span<const Reference> arguments, uint32_t firstRecordBehindParting)
{
    const Code& code = walker.code();
    ObjectsThatMeet met;
    Vector<Reference, 4> lists;
    for (size_t way = 0; way < ways.size(); ++way) {
        ValueID cell = arguments[way] && arguments[way].isValue() ? underlyingCellOf(code, arguments[way].id()) : ValueID();
        if (!cell || code.isConstant(cell) || cell.index() < firstRecordBehindParting || !(opcodesOfListsThatMeet.contains(code.at(cell).opcode) || walker.isMergedFreshObject(cell)))
            return std::nullopt;
        Reference list = Reference::value(cell);
        const WalkState& state = *ways[way];
        TypeID shape = state.isFresh(list) ? state.shapeOf(list) : TypeID();
        Reference length = shape ? state.element(list, keyOfLengthOfFreshList(walker)) : Reference();
        if (std::optional<uint32_t> written = shape && !length ? lengthOfListMadeInSight(walker, state, list) : std::nullopt)
            length = positionInFreshList(walker, *written);
        if (!length || !length.isConstant() || code.at(length.id()).opcode != Opcode::Integer || (way && length != met.lengthOfLists))
            return std::nullopt;
        met.lengthOfLists = length;
        met.shape = !way || shape == met.shape ? shape : walker.types().unionOf(met.shape, shape);
        met.facts = way ? met.facts & state.cellFacts(list) : state.cellFacts(list);
        lists.append(list);
    }

    uint32_t length = static_cast<uint32_t>(code.at(met.lengthOfLists.id()).integer());
    for (uint32_t position = 0; position < length; ++position) {
        ObjectsThatMeet::Slot slot { { }, positionInFreshList(walker, position), { }, { } };
        for (size_t way = 0; way < ways.size(); ++way) {
            Reference value = ways[way]->element(lists[way], slot.position);
            if (!value)
                value = elementWrittenInListMadeInSight(walker, *ways[way], lists[way], position);
            if (!mayMeetAsSlot(walker, value, lists[way]))
                return std::nullopt;
            slot.valueOnEveryWay = !way || value == slot.valueOnEveryWay ? value : Reference();
            slot.valuesOfWays.append(value);
        }
        met.slots.append(WTF::move(slot));
    }
    return met;
}

std::optional<ObjectsThatMeet> findObjectsThatMeetAsOne(Walker& walker, std::span<const WalkState* const> ways, std::span<const Reference> arguments, uint32_t firstRecordBehindParting, const ScopedLambda<bool(size_t way, ValueID cell)>* canMergeOlder)
{
    const Code& code = walker.code();
    if (ValueID cell = arguments[0] && arguments[0].isValue() ? underlyingCellOf(code, arguments[0].id()) : ValueID(); cell && !code.isConstant(cell)) {
        bool isMergedList = walker.isMergedFreshObject(cell) && ways[0]->element(Reference::value(cell), keyOfLengthOfFreshList(walker));
        if (isMergedList || opcodesOfListsThatMeet.contains(code.at(cell).opcode))
            return findListsThatMeetAsOne(walker, ways, arguments, firstRecordBehindParting);
    }
    ObjectsThatMeet met;
    LayoutID layout;
    Vector<Reference, 4> cells;
    for (size_t way = 0; way < ways.size(); ++way) {
        if (!arguments[way] || !arguments[way].isValue())
            return std::nullopt;
        ValueID cell = underlyingCellOf(code, arguments[way].id());
        if (code.isConstant(cell) || (cell.index() < firstRecordBehindParting && !canMergeOlder))
            return std::nullopt;
        const Operation& made = code.at(cell);
        Reference object = Reference::value(cell);
        const WalkState& state = *ways[way];
        bool isMerged = made.opcode == Opcode::Parameter && walker.isMergedFreshObject(cell);
        if ((!isMerged && (made.opcode != Opcode::NewObject || made.prototypeOperand())) || !state.isFresh(object))
            return std::nullopt;
        TypeID shape = state.shapeOf(object);
        std::optional<uint32_t> orderWord = state.orderWordOf(object);
        if (!shape || !orderWord || (isMerged && !walker.types().at(shape).hasOnlyLayouts()))
            return std::nullopt;
        LayoutID layoutOfWay = isMerged ? singleLayoutOf(walker.types(), walker.types().at(shape)) : made.layout();
        if (!layoutOfWay || walker.program().at(layoutOfWay).isEnvironment())
            return std::nullopt;
        if (!way) {
            layout = layoutOfWay;
            met.shape = shape;
            met.orderWord = *orderWord;
            met.facts = state.cellFacts(object);
        } else if (layoutOfWay != layout || shape != met.shape || *orderWord != met.orderWord)
            return std::nullopt;
        else
            met.facts = met.facts & state.cellFacts(object);
        if (cell.index() < firstRecordBehindParting && !(*canMergeOlder)(way, cell))
            return std::nullopt;
        cells.append(object);
    }

    for (const WalkState::SlotOfObject& first : ways[0]->listSlotsOf(cells[0])) {
        ObjectsThatMeet::Slot slot { first.field, { }, first.value, { } };
        bool everyWayKnowsIt = true;
        for (size_t way = 0; way < ways.size() && everyWayKnowsIt; ++way) {
            Reference value = ways[way]->slot(cells[way], first.field);
            everyWayKnowsIt = mayMeetAsSlot(walker, value, cells[way]);
            if (value != first.value)
                slot.valueOnEveryWay = { };
            slot.valuesOfWays.append(value);
        }
        if (everyWayKnowsIt)
            met.slots.append(WTF::move(slot));
    }
    return met;
}

void noteObjectsThatHaveMetAsOne(Walker& walker, Reference parameter, const ObjectsThatMeet& met, std::span<const Reference> parametersOfSlots)
{
    WalkState& state = walker.state();
    state.noteShape(parameter, met.shape);
    state.recordCellFacts(parameter, met.facts);
    if (met.lengthOfLists)
        state.noteElement(parameter, keyOfLengthOfFreshList(walker), met.lengthOfLists);
    else
        state.noteOrderWord(parameter, met.orderWord);
    size_t numberOfParametersTaken = 0;
    for (const ObjectsThatMeet::Slot& slot : met.slots) {
        Reference value = slot.valueOnEveryWay ? slot.valueOnEveryWay : parametersOfSlots[numberOfParametersTaken++];
        if (met.lengthOfLists)
            state.noteElement(parameter, slot.position, value);
        else
            state.noteSlot(parameter, slot.field, value);
    }
    state.noteFresh(parameter);
    walker.recordMergedFreshObject(parameter.id());
}

void noteListMadeByCaller(Walker& walker, Reference list)
{
    if (!walker.has(Mechanism::EscapeAnalysis) || !list || !list.isValue())
        return;
    walker.state().noteShape(list, walker.code().at(list.id()).type);
    walker.state().noteFresh(list);
}

static Reference rootOfListInEscapeAnalysis(Walker& walker, Reference name)
{
    if (!walker.has(Mechanism::EscapeAnalysis) || !name || !name.isValue())
        return { };
    ValueID cell = underlyingCellOf(walker.code(), name.id());
    return walker.code().isConstant(cell) ? Reference() : Reference::value(cell);
}

static bool haveDifferentClassesInEscapeAnalysis(Walker& walker, TypeID made, TypeID named)
{
    if (made == named || holdsOnlyPrimitives(named))
        return false;
    TypeArena& types = walker.types();
    auto classOf = [&](const Type& type) {
        const ClassPart* part = singleBuiltinClassOf(types, type);
        return part ? part->builtinClass : BuiltinClassID();
    };
    BuiltinClassID classOfNamed = classOf(types.recordOf(named));
    if (classOfNamed != BuiltinClasses::Uint8Array && classOfNamed != BuiltinClasses::Buffer)
        return false;
    return holdsOnlyPrimitives(made) || classOf(types.recordOf(made)) != classOfNamed;
}

void markObjectPristine(Walker& walker, Reference name)
{
    Reference list = rootOfListInEscapeAnalysis(walker, name);
    if (!list)
        return;
    TypeID made = walker.code().at(list.id()).type;
    TypeID named = walker.code().at(name.id()).type;
    if (haveDifferentClassesInEscapeAnalysis(walker, made, named))
        walker.state().noteShape(name, named);
    else
        walker.state().noteShape(list, made);
}

bool isKnownPristine(Walker& walker, Reference name)
{
    Reference list = rootOfListInEscapeAnalysis(walker, name);
    if (!list)
        return false;
    const Code& code = walker.code();
    TypeID named = code.at(name.id()).type;
    if (TypeID made = walker.state().shapeOf(list); made && !haveDifferentClassesInEscapeAnalysis(walker, made, named))
        return true;
    if (!haveDifferentClassesInEscapeAnalysis(walker, code.at(list.id()).type, named))
        return false;
    for (ValueID passed = name.id(); passed != list.id(); passed = code.at(passed).operand(0)) {
        TypeID noted = walker.state().shapeOf(Reference::value(passed));
        if (noted && !haveDifferentClassesInEscapeAnalysis(walker, noted, named))
            return true;
    }
    return false;
}

std::optional<uint32_t> lengthOfFreshList(Walker& walker, Reference name)
{
    Reference list = freshObjectNamedBy(walker, name);
    Reference length = list ? walker.state().element(list, keyOfLengthOfFreshList(walker)) : Reference();
    if (!length || !length.isConstant() || walker.code().at(length.id()).opcode != Opcode::Integer)
        return std::nullopt;
    return static_cast<uint32_t>(walker.code().at(length.id()).integer());
}

Reference elementOfFreshList(Walker& walker, Reference name, uint32_t position)
{
    Reference list = freshObjectNamedBy(walker, name);
    return list ? walker.state().element(list, positionInFreshList(walker, position)) : Reference();
}

static std::optional<Vector<Reference, 8>> elementsOfConstantList(Walker& walker, Reference name)
{
    static constexpr uint32_t mostElements = 8;
    Reference list = freshObjectNamedBy(walker, name);
    if (!list || walker.code().at(list.id()).opcode != Opcode::Data || !walker.state().shapeOf(list))
        return std::nullopt;
    std::optional<uint32_t> length = lengthOfListMadeInSight(walker, list);
    if (!length || *length > mostElements)
        return std::nullopt;
    Vector<Reference, 8> elements;
    for (uint32_t position = 0; position < *length; ++position) {
        Reference element = elementWrittenInListMadeInSight(walker, list, position);
        if (!element)
            return std::nullopt;
        elements.append(element);
    }
    walker.count(StatisticID::ConstantListsWrittenOut);
    return elements;
}

std::optional<Vector<Reference, 8>> elementsOfFreshList(Walker& walker, Reference name)
{
    std::optional<uint32_t> length = lengthOfFreshList(walker, name);
    if (!length)
        return elementsOfConstantList(walker, name);
    Vector<Reference, 8> elements;
    for (uint32_t position = 0; position < *length; ++position) {
        Reference element = elementOfFreshList(walker, name, position);
        if (!element)
            return std::nullopt;
        elements.append(element);
    }
    return elements;
}

std::optional<uint32_t> lengthOfListInSight(Walker& walker, Reference name)
{
    Reference list = rootOfListInEscapeAnalysis(walker, name);
    Reference length = list ? walker.state().element(list, keyOfLengthOfFreshList(walker)) : Reference();
    if (!length || !length.isConstant() || walker.code().at(length.id()).opcode != Opcode::Integer)
        return std::nullopt;
    return static_cast<uint32_t>(walker.code().at(length.id()).integer());
}

Reference elementOfListInSight(Walker& walker, Reference name, uint32_t position)
{
    Reference list = rootOfListInEscapeAnalysis(walker, name);
    return list ? walker.state().element(list, positionInFreshList(walker, position)) : Reference();
}

bool isFreshPristineArray(Walker& walker, Reference name)
{
    Reference list = freshObjectNamedBy(walker, name);
    return list && walker.state().shapeOf(list) && hasKind(walker.types(), walker.typeOf(list), OperandKind::Array);
}

static Reference freshArgumentsNamedBy(Walker& walker, Reference name)
{
    Reference object = freshObjectNamedBy(walker, name);
    return object && argumentsObjectsOfEscapeAnalysis.contains(walker.code().at(object.id()).opcode) ? object : Reference();
}

static bool mayBeAbsentInEscapeAnalysis(Walker& walker, Reference value)
{
    TypeID type = walker.typeOf(value);
    return !type || (walker.types().at(type).primitives & Primitive::Absent);
}

Reference lengthOfFreshArguments(Walker& walker, Reference name)
{
    Reference object = freshArgumentsNamedBy(walker, name);
    return object ? walker.state().element(object, keyOfLengthOfFreshList(walker)) : Reference();
}

static bool countOfFreshArgumentsIsAbove(Walker& walker, Reference object, uint32_t position)
{
    Reference count = walker.state().element(object, keyOfLengthOfFreshList(walker));
    TypeID type = count ? walker.typeOf(count) : TypeID();
    return type && walker.types().at(type).isInteger() && walker.types().at(type).integers.minimum > position;
}

Reference elementOfFreshArguments(Walker& walker, Reference name, uint32_t position)
{
    Reference object = freshArgumentsNamedBy(walker, name);
    if (!object)
        return { };
    WalkState& state = walker.state();
    const Operation& made = walker.code().at(object.id());
    Reference held = state.element(object, positionInFreshList(walker, position));
    if (made.opcode == Opcode::CreateMappedArguments && position < made.parametersOperands().size()) {
        held = state.shapeOf(object) ? state.element(object, variableInMappedArguments(position)) : Reference();
        bool isAsAtEntry = held == valueHeldByFreshObject(walker.code(), made.parametersOperands()[position]);
        if (!isAsAtEntry && !countOfFreshArgumentsIsAbove(walker, object, position))
            return { };
    }
    return held && !mayBeAbsentInEscapeAnalysis(walker, held) ? held : Reference();
}

Reference variableOfMappedArguments(Walker& walker, Reference name, uint32_t parameter)
{
    Reference object = freshArgumentsNamedBy(walker, name);
    Reference held = object && walker.state().shapeOf(object) ? walker.state().element(object, variableInMappedArguments(parameter)) : Reference();
    return held && !mayBeAbsentInEscapeAnalysis(walker, held) ? held : Reference();
}

std::optional<ListBehindParametersOfArguments> listBehindParametersOfFreshArguments(Walker& walker, Reference name, bool forItsOwnElementsAlone)
{
    Reference object = freshArgumentsNamedBy(walker, name);
    Reference list = object && walker.state().shapeOf(object) ? walker.state().element(object, keyOfListBehindParameters()) : Reference();
    if (!list || !(forItsOwnElementsAlone ? !!freshObjectNamedBy(walker, list) : isFreshPristineArray(walker, list)))
        return std::nullopt;
    return ListBehindParametersOfArguments { list, static_cast<uint32_t>(walker.code().at(object.id()).parametersOperands().size()) };
}

bool positionsOfFreshArgumentsAreInSight(Walker& walker, Reference name, int64_t lowest)
{
    std::optional<ListBehindParametersOfArguments> behind = listBehindParametersOfFreshArguments(walker, name);
    if (!behind || lowest < 0)
        return false;
    if (lowest >= behind->firstPosition)
        return true;
    if (behind->firstPosition - lowest > mostParametersOfArgumentsAskedOneByOne)
        return false;
    for (uint32_t position = static_cast<uint32_t>(lowest); position < behind->firstPosition; ++position) {
        if (!elementOfFreshArguments(walker, name, position))
            return false;
    }
    return true;
}

Reference listStandingForFreshArguments(Walker& walker, Reference name)
{
    std::optional<ListBehindParametersOfArguments> behind = listBehindParametersOfFreshArguments(walker, name);
    if (!behind || behind->firstPosition || !walker.state().shapeOf(freshArgumentsNamedBy(walker, name)))
        return { };
    return behind->list;
}

std::optional<Vector<Reference, 8>> elementsOfFreshArguments(Walker& walker, Reference name)
{
    Reference object = freshArgumentsNamedBy(walker, name);
    std::optional<uint32_t> count = object && walker.state().shapeOf(object) ? lengthOfFreshList(walker, object) : std::nullopt;
    if (!count)
        return std::nullopt;
    Vector<Reference, 8> elements;
    for (uint32_t position = 0; position < *count; ++position) {
        Reference element = elementOfFreshArguments(walker, object, position);
        if (!element)
            return std::nullopt;
        elements.append(element);
    }
    return elements;
}

static bool answerMappedArgumentFromState(Walker& walker, const BodyValue& read)
{
    Reference object = freshArgumentsNamedBy(walker, walker.referenceOf(read.as<Opcode::GetMappedArgument>().argumentsOperand()));
    Reference held = object ? walker.state().element(object, variableInMappedArguments(read.as<Opcode::GetMappedArgument>().index())) : Reference();
    if (!held || mayBeAbsentInEscapeAnalysis(walker, held))
        return false;
    walker.bind(read.id(), held);
    return true;
}

static bool bindNameToFreshObjectItself(Walker& walker, const BodyValue& name)
{
    Reference object = freshObjectNamedBy(walker, walker.referenceOf(name.operand(0)));
    if (!object)
        return false;
    walker.bind(name.id(), object);
    return true;
}

static bool wasThereBeforeFreshObject(const Code& code, Reference other, Reference object)
{
    if (!other || !other.isRecord())
        return false;
    ValueID root = underlyingCellOf(code, other.id());
    return code.isConstant(root) || root.index() < object.id().index();
}

static bool foldIdentityOfFreshObject(Walker& walker, const BodyValue& comparison)
{
    Reference left = walker.referenceOf(comparison.operand(OperandIndex::StrictEq::left));
    Reference right = walker.referenceOf(comparison.operand(OperandIndex::StrictEq::right));
    Reference freshLeft = freshObjectNamedBy(walker, left);
    Reference freshRight = freshObjectNamedBy(walker, right);
    if (!freshLeft && !freshRight)
        return false;

    bool isSameObject = freshLeft == freshRight;
    if (!freshLeft || !freshRight) {
        if (!wasThereBeforeFreshObject(walker.code(), freshLeft ? right : left, freshLeft ? freshLeft : freshRight))
            return false;
    }

    Draft answer = walker.draftOf(comparison);
    answer.become(Opcode::Boolean);
    answer.setBoolean(isSameObject);
    walker.bind(comparison.id(), walker.constant(WTF::move(answer)));
    return true;
}

static std::optional<FieldReference> fieldThatDeleteClearsInFreshObject(Walker& walker, Reference object, PropertyKeyID key)
{
    LayoutID layout = walker.code().at(object.id()).layout();
    std::optional<FieldReference> field = findField(walker.program(), layout, key);
    if (!field || field->layout != layout)
        return std::nullopt;
    const PlacedSlot& slot = walker.plan().slot(layout, field->field);
    if (!slot.hasStorage() || slot.isOutOfLine() || slot.holdsAccessor || slot.representation == SlotRepresentation::DeferredClosure || !canLeaveSlot(slot.representation))
        return std::nullopt;
    return field;
}

static std::optional<uint32_t> fieldsRemovedFromFreshRecord(Walker& walker, Reference object)
{
    Reference removed = walker.state().element(object, keyOfPropertiesAsListed());
    if (!removed || removed == object || !removed.isConstant() || walker.code().at(removed.id()).opcode != Opcode::Integer)
        return std::nullopt;
    return static_cast<uint32_t>(walker.code().at(removed.id()).integer());
}

static Reference freshRecordThatHoldsNothingButFields(Walker& walker, Reference name)
{
    Reference object = freshObjectNamedBy(walker, name);
    WalkState& state = walker.state();
    if (!object || !state.shapeOf(object) || !state.element(object, keyOfPropertiesAsListed()))
        return { };
    if (!state.orderWordOf(object) && !fieldsRemovedFromFreshRecord(walker, object))
        return { };
    const Operation& made = walker.code().at(object.id());
    if (made.opcode != Opcode::NewObject || walker.program().at(made.layout()).kind != LayoutKind::Record || !walker.plan().slots().layout(made.layout()).appendedKeys.isEmpty())
        return { };
    if (!orderWordTellsOwnKeysOf(walker, made.layout()))
        return { };
    return state.cellFacts(object).containsAll({ CellFact::NotFrozen, CellFact::IsExtensible, CellFact::NoFieldOutsideSlot }) ? object : Reference();
}

static constexpr size_t maxFieldsFollowedThroughRemovals = 31;

std::optional<Vector<FieldIndex, 8>> remainingFieldsOfFreshRecord(Walker& walker, Reference name)
{
    if (!walker.state().holdsFreshObjects())
        return std::nullopt;
    Reference object = freshRecordThatHoldsNothingButFields(walker, name);
    std::optional<uint32_t> removed = object && !walker.state().orderWordOf(object) ? fieldsRemovedFromFreshRecord(walker, object) : std::nullopt;
    if (!removed)
        return std::nullopt;
    const Operation& made = walker.code().at(object.id());
    Vector<FieldIndex, 8> remaining;
    for (size_t place = 0; place < made.fields().size(); ++place) {
        if (place >= maxFieldsFollowedThroughRemovals || !(*removed >> place & 1))
            remaining.append(made.fields()[place]);
    }
    return remaining;
}

static bool followDeleteOffFreshObject(Walker& walker, const BodyValue& removal)
{
    if (removal.isFreeName())
        return false;
    Reference object = freshRecordThatHoldsNothingButFields(walker, walker.referenceOf(removal.objectOperand()));
    if (!object)
        return false;

    std::optional<FieldReference> named = findField(walker.program(), walker.code().at(object.id()).layout(), removal.key());
    bool isHeld = !!named;
    if (named) {
        Reference held = walker.state().slot(object, *named);
        TypeID type = held && !isClosureLeftUnmade(walker, held) ? walker.typeOf(held) : TypeID();
        if (!type || (walker.types().at(type).primitives & Primitive::Absent))
            return false;
    }
    if (isHeld) {
        if (!fieldThatDeleteClearsInFreshObject(walker, object, removal.key()))
            return false;
        Draft closed = walker.draftOf(removal);
        walker.chooseConservativeFields(closed);
        Effects effects = Effects::ofReadByNameThatRunsNoCode();
        effects.writes = LocationMasks::top().restrictedTo(perObjectHeaps | unobservableWriteHeaps);
        if (!walker.build(WTF::move(closed), &effects) || walker.isUnreachable())
            return true;
    }
    walker.count(isHeld ? StatisticID::FreshObjectDeletesTracked : StatisticID::FreshObjectDeletesFolded);
    Draft yes = walker.draftOf(removal);
    yes.become(Opcode::Boolean);
    yes.setBoolean(true);
    walker.bind(removal.id(), walker.constant(WTF::move(yes)));
    return true;
}

bool buildFreshObjectOfItsOpcodes(Walker& walker, const BodyValue& value)
{
    Opcode opcode = value.opcode();
    if (!opcodesOfEscapeAnalysis.contains(opcode))
        return false;

    if (opcode == Opcode::PropDelete)
        return walker.state().holdsFreshObjects() && followDeleteOffFreshObject(walker, value);
    if (opcode == Opcode::StrictEq)
        return walker.state().holdsFreshObjects() && foldIdentityOfFreshObject(walker, value);
    if (opcode == Opcode::GetMappedArgument)
        return answerMappedArgumentFromState(walker, value);
    if (namesOfOperandInEscapeAnalysis.contains(opcode))
        return walker.state().holdsFreshObjects() && bindNameToFreshObjectItself(walker, value);
    return buildAllocationOfFreshObject(walker, value);
}

static Effects effectsOfDraftForEscapeAnalysis(const Program& program, const Draft& draft, bool doesGenericOperation)
{
    Opcode opcode = draft.opcode;
    Effects effects = declaredEffectsOfOperation(program, opcode, draft);
    if (doesGenericOperation)
        effects.merge(declaredBoundOf(*genericOperationOf(opcode)));
    if (operandsMayRunCode(opcode))
        effects.merge(Effects::unknownCode());
    return effects;
}

static bool useLetsFreshObjectLeave(const OperandInfo& info, bool runsOtherCode)
{
    if (!info.uses.containsOnly(usesThatKeepFreshObjectHere) || !info.protocols.isEmpty())
        return true;
    return runsOtherCode && !info.uses.contains(OperandUse::ReadsContents);
}

static bool fillsEmptySlotByDefinition(const Draft& draft, const FreshOperandOfEscapeAnalysis& operand)
{
    return draft.opcode == Opcode::DefineOwnProperty && draft.orderWordAfter() && !operand.isHeldByClosure && operand.operandIndex == OperandIndex::DefineOwnProperty::object;
}

static constexpr OpcodeSet opcodesThatMayBorrowScopesInEscapeAnalysis { Opcode::NewClosure, Opcode::Call, Opcode::CallResolved, Opcode::CallDirect };
static constexpr OpcodeSet appendsFollowedByEscapeAnalysis { Opcode::AppendElement, Opcode::AppendHole };
static_assert(!OperandIndex::AppendElement::array && !OperandIndex::AppendHole::array);

static bool followAppendToFreshList(Walker& walker, const Draft& append, const FreshOperandOfEscapeAnalysis& written)
{
    std::optional<uint32_t> length = lengthOfFreshList(walker, written.object);
    if (written.operandIndex || !length || *length == UINT32_MAX || !isKnownPristine(walker, written.object))
        return false;

    WalkState& state = walker.state();
    state.markEscaped(written.object);
    if (append.opcode == Opcode::AppendElement && append.valueOperand().isRecord())
        state.noteElement(written.object, positionInFreshList(walker, *length), valueHeldByFreshObject(walker.code(), append.valueOperand().id()));
    state.noteElement(written.object, keyOfLengthOfFreshList(walker), positionInFreshList(walker, *length + 1));
    state.noteFresh(written.object);
    return true;
}

static bool followStoreUnderKnownIndexIntoFreshList(Walker& walker, const Draft& store, const FreshOperandOfEscapeAnalysis& written)
{
    if (written.operandIndex != OperandIndex::PutArrayElement::array || !store.fillsPlaceOfListMadeHere() || !store.valueOperand().isRecord())
        return false;
    std::optional<uint32_t> length = lengthOfFreshList(walker, written.object);
    Reference position = store.positionOperand();
    if (!length || !isKnownPristine(walker, written.object) || !position || !position.isConstant() || walker.code().at(position.id()).opcode != Opcode::Integer)
        return false;
    int64_t index = walker.code().at(position.id()).integer();
    if (index < 0 || index >= static_cast<int64_t>(UINT32_MAX))
        return false;
    WalkState& state = walker.state();
    state.markEscaped(written.object);
    state.noteElement(written.object, positionInFreshList(walker, static_cast<uint32_t>(index)), valueHeldByFreshObject(walker.code(), store.valueOperand().id()));
    if (index >= static_cast<int64_t>(*length))
        state.noteElement(written.object, keyOfLengthOfFreshList(walker), positionInFreshList(walker, static_cast<uint32_t>(index) + 1));
    state.noteFresh(written.object);
    walker.count(StatisticID::StoresFollowedIntoFreshLists);
    return true;
}

static bool followStoreToMappedArgument(Walker& walker, const Draft& store, const FreshOperandOfEscapeAnalysis& written)
{
    if (written.operandIndex != OperandIndex::SetMappedArgument::arguments || !store.valueOperand().isRecord())
        return false;
    WalkState& state = walker.state();
    state.markEscaped(written.object);
    state.noteElement(written.object, variableInMappedArguments(store.index()), valueHeldByFreshObject(walker.code(), store.valueOperand().id()));
    state.noteFresh(written.object);
    return true;
}

static bool followStoreIntoFreshObject(Walker& walker, const Draft& store, const FreshOperandOfEscapeAnalysis& written)
{
    Opcode opcode = store.opcode;
    if (appendsFollowedByEscapeAnalysis.contains(opcode))
        return followAppendToFreshList(walker, store, written);
    if (opcode == Opcode::PutArrayElement)
        return followStoreUnderKnownIndexIntoFreshList(walker, store, written);
    if (opcode == Opcode::SetMappedArgument)
        return followStoreToMappedArgument(walker, store, written);
    if (opcode == Opcode::PropDelete) {
        if (written.operandIndex != OperandIndex::PropDelete::object || freshRecordThatHoldsNothingButFields(walker, written.object) != written.object)
            return false;
        std::optional<FieldReference> cleared = fieldThatDeleteClearsInFreshObject(walker, written.object, store.key());
        if (!cleared)
            return false;
        WalkState& state = walker.state();
        const Operation& made = walker.code().at(written.object.id());
        std::optional<uint32_t> orderWord = state.orderWordOf(written.object);
        std::optional<PlacedAllocation> placed = orderWord ? walker.plan().allocation(walker.program(), made.layout(), made.fields()) : std::nullopt;
        bool isAsMade = placed && *orderWord == placed->orderWord && state.element(written.object, keyOfPropertiesAsListed()) == written.object;
        std::optional<uint32_t> removed = isAsMade ? std::optional<uint32_t>(0) : orderWord ? std::nullopt : fieldsRemovedFromFreshRecord(walker, written.object);
        size_t place = std::ranges::find(made.fields(), cleared->field) - made.fields().begin();
        Reference removedWithThis;
        if (removed && place < std::min(made.fields().size(), maxFieldsFollowedThroughRemovals)) {
            Draft places(Opcode::Integer);
            places.setInteger(static_cast<int64_t>(*removed | 1u << place));
            removedWithThis = walker.constant(WTF::move(places));
        }
        state.noteElement(written.object, keyOfPropertiesAsListed(), removedWithThis);
        state.noteSlot(written.object, *cleared, walker.constant(Draft(Opcode::Absent)));
        state.noteOrderWord(written.object, std::nullopt);
        state.invalidateCellFacts(written.object, CellFact::BearsNoMark);
        return true;
    }
    if (fillsEmptySlotByDefinition(store, written)) {
        TypeArena& types = walker.types();
        WalkState& state = walker.state();
        TypeID type = walker.typeOf(written.object);
        LayoutID layout = type ? singleLayoutOf(types, types.at(type)) : LayoutID();
        if (!layout)
            return false;
        StringID text = singleStringLiteralOf(types.at(walker.typeOf(store.computedKeyOperand())));
        std::optional<PropertyKeyID> key = text ? walker.program().types.find(PropertyKey { .kind = PropertyKeyKind::Text, .text = text }) : std::nullopt;
        std::optional<FieldReference> field = key ? findField(walker.program(), layout, *key) : std::nullopt;
        if (!field)
            return false;
        state.noteSlot(written.object, *field, Reference());
        state.noteOrderWord(written.object, store.orderWordAfter()->value());
        state.noteElement(written.object, keyOfPropertiesAsListed(), Reference());
        state.invalidateCellFacts(written.object, CellFact::BearsNoMark);
        return true;
    }
    bool storesIntoEnvironment = opcode == Opcode::PutEnvironmentField;
    bool storesIntoSlot = accessClassOf(opcode) == AccessClass::Slot && accessOf(opcode) == Access::Store;
    if (!storesIntoEnvironment && !storesIntoSlot)
        return false;

    Reference stored;
    for (uint32_t operandIndex = 0; operandIndex < store.numberOfNamedOperands(); ++operandIndex) {
        const OperandInfo& info = operandInfoOf(opcode, operandIndex);
        if (info.uses.contains(OperandUse::Retains) && info.retainedIn == RetainedIn::Operand && info.retainingOperand && *info.retainingOperand == written.operandIndex)
            stored = store.operand(operandIndex);
    }
    if (!stored || !stored.isRecord())
        return false;

    WalkState& state = walker.state();
    Reference value = valueHeldByFreshObject(walker.code(), stored.id());
    if (storesIntoEnvironment) {
        walker.noteEnvironmentField(written.object, FieldReference { store.layout(), store.field() }, value);
        return true;
    }

    TypeID type = walker.typeOf(written.object);
    if (!type)
        return false;
    TypeArena& types = walker.types();
    LayoutID layout = singleLayoutOf(types, types.at(type));
    if (!layout)
        return false;
    std::optional<FieldReference> field = findField(walker.program(), layout, store.key());
    if (!field)
        return false;
    state.noteSlot(written.object, *field, value);
    if (walker.code().at(written.object.id()).opcode == Opcode::NewObject && walker.runsInIterations())
        walker.noteStoreIntoUnmadeRecord();
    if (opcode == Opcode::PutSlotOrAdd) {
        state.noteOrderWord(written.object, store.orderWordAfter() ? std::optional<uint32_t>(store.orderWordAfter()->value()) : std::nullopt);
        if (fieldsRemovedFromFreshRecord(walker, written.object))
            state.noteElement(written.object, keyOfPropertiesAsListed(), Reference());
    }
    return true;
}

bool nothingButOwnFieldsAnswersFor(const Program& program, const Operation& made)
{
    if (made.opcode != Opcode::NewObject || made.prototypeOperand())
        return false;
    const Layout& layout = program.at(made.layout());
    return layout.kind == LayoutKind::Record && !layout.constructor && !layout.has(LayoutFlags::IsConstructorFunction) && !layout.has(LayoutFlags::IsOfCreatedObject) && !objectPrototypeMayGainName(program);
}

static bool calleeOnlyLooksAtFreshCell(Walker& walker, const Draft& call, const FreshOperandOfEscapeAnalysis& operand)
{
    uint32_t numberOfNamedOperands = call.numberOfNamedOperands();
    if (call.opcode != Opcode::CallDirect || operand.isHeldByClosure || operand.operandIndex < numberOfNamedOperands || !returnsResultOfFunction(call.role()) || call.numberOfBoundArguments())
        return false;
    const Operation& made = walker.code().at(operand.object.id());
    if (!linkTablesForEscapeAnalysis(walker).onlyLooksAtWhatArrivesAt(call.function(), operand.operandIndex - numberOfNamedOperands) || !nothingButOwnFieldsAnswersFor(walker.program(), made))
        return false;
    return std::ranges::none_of(walker.plan().layout(made.layout()).slots, &PlacedSlot::holdsAccessor);
}

static bool laysNullAboveFreshObject(Walker& walker, const Draft& draft, const FreshOperandOfEscapeAnalysis& operand)
{
    if (draft.opcode != Opcode::SetLiteralPrototype || operand.isHeldByClosure || operand.operandIndex != OperandIndex::SetLiteralPrototype::object)
        return false;
    return walker.typeOf(draft.prototypeOperand()) == TypeTable::null;
}

void markEscapingOperands(Walker& walker, const Draft& draft, const Effects* foundByCaller)
{
    Opcode opcode = draft.opcode;
    if (!walker.state().holdsFreshObjects() || !draft.numberOfOperands() || cellPreservingOpcodes.contains(opcode))
        return;

    bool closuresHoldScopes = walker.closuresHoldScopes();
    static constexpr OpcodeSet appendsToLists { Opcode::AppendElement, Opcode::AppendHole, Opcode::AppendElements, Opcode::AppendMembers };
    bool shouldSkipFreshArrays = walker.shouldIgnoreFreshArrayEscapes() && !appendsToLists.contains(opcode);
    Vector<FreshOperandOfEscapeAnalysis, 4> freshOperands;
    draft.forEachOperand([&](Reference operand, uint32_t operandIndex) {
        if (Reference object = freshObjectNamedBy(walker, operand); object && !(shouldSkipFreshArrays && isFreshPristineArray(walker, operand)))
            freshOperands.append({ object, operandIndex });
        if (!closuresHoldScopes || !operand || !operand.isValue())
            return;
        const Code& code = walker.code();
        const Operation& named = code.at(underlyingCellOf(code, operand.id()));
        if (named.opcode != Opcode::NewClosure)
            return;
        for (ValueID capture : named.capturesOperands()) {
            if (Reference scope = capture && !code.isConstant(capture) ? freshObjectNamedBy(walker, Reference::value(capture)) : Reference())
                freshOperands.append({ scope, operandIndex, true });
        }
    });
    if (freshOperands.isEmpty())
        return;

    WalkState& state = walker.state();
    bool doesGenericOperation = testsItsOwnGuess(draft);
    Effects effects = effectsOfDraftForEscapeAnalysis(walker.program(), draft, doesGenericOperation);
    if (foundByCaller && !doesGenericOperation)
        effects.intersect(*foundByCaller);
    walker.applyUnderstatedEffects(draft, effects);
    bool runsOtherCode = effects.mayRunOtherCode();

    if (opcode == Opcode::CallDirect && returnsResultOfFunction(draft.role()) && !draft.numberOfBoundArguments()) {
        const LinkedFunction& callee = linkTablesForEscapeAnalysis(walker).function(draft.function());
        effects = callee.effectsOnReturn();
        effects.merge(callee.effectsOnThrow());
        walker.applyUnderstatedEffects(draft, effects);
    }

    uint32_t numberOfNamedOperands = draft.numberOfNamedOperands();
    bool someObjectHasLeft = false;
    for (const FreshOperandOfEscapeAnalysis& operand : freshOperands) {
        if (opcode == Opcode::CallDirect && operand.operandIndex >= numberOfNamedOperands && walker.shouldAssumeCalleesRetainNothing())
            continue;
        if (calleeOnlyLooksAtFreshCell(walker, draft, operand) || laysNullAboveFreshObject(walker, draft, operand) || fillsEmptySlotByDefinition(draft, operand))
            continue;
        if (opcode == Opcode::CallBuiltin && operand.operandIndex == OperandIndex::CallBuiltin::receiver && !operand.isHeldByClosure && writesReceiverArrayAlone(walker, draft, effects))
            continue;
        if (walker.unitHasMadeScopes() && opcodesThatMayBorrowScopesInEscapeAnalysis.contains(opcode) && walker.operationOnlyBorrowsScope(draft, operand.object, operand.operandIndex, operand.isHeldByClosure))
            continue;
        bool handsOutWhatClosureHolds = operand.isHeldByClosure && opcode == Opcode::GetCapture;
        if (!doesGenericOperation && !handsOutWhatClosureHolds && !useLetsFreshObjectLeave(operandInfoOf(opcode, std::min(operand.operandIndex, numberOfNamedOperands)), runsOtherCode))
            continue;
        if (walker.unitHasMadeScopes())
            walker.noteThatWalkLetsScopeLeave(operand.object);
        state.markEscaped(operand.object);
        someObjectHasLeft = true;
    }
    if (!effects.mayRunOtherCode() && effects.writes.containsOnly(unobservableWriteHeaps))
        return;

    Vector<Reference, 4> lent;
    for (const FreshOperandOfEscapeAnalysis& operand : freshOperands) {
        if (!state.isFresh(operand.object) || (!operand.isHeldByClosure && followStoreIntoFreshObject(walker, draft, operand)))
            continue;
        state.markEscaped(operand.object);
        lent.append(operand.object);
    }
    if (someObjectHasLeft || !lent.isEmpty()) {
        if (effects.writes.contains(AbstractHeap::MemberGuards) && !effects.mayRunOtherCode() && writerEndsNoGuard(walker, draft))
            effects.writes.remove(AbstractHeapSet { AbstractHeap::MemberGuards });
        std::optional<MemoryLocation> writtenAlone = storeMayLeaveWhatLiesBeside(state, draft) ? locationThatStoreNames(walker.program(), draft, effects) : std::nullopt;
        auto findRoot = [&](Reference holder) {
            const Code& code = walker.code();
            ValueID cell = holder.isValue() ? underlyingCellOf(code, holder.id()) : ValueID();
            return cell && !code.isConstant(cell) ? Reference::value(cell) : Reference();
        };
        auto isLent = [&](Reference holder) {
            Reference root = findRoot(holder);
            return root && lent.contains(root);
        };
        auto mayEndGuard = [](LayoutID, PropertyKeyID) {
            return true;
        };
        if (someObjectHasLeft)
            state.invalidate(effects, writtenAlone ? &*writtenAlone : nullptr);
        else {
            auto rootOf = scopedLambda<Reference(Reference)>(findRoot);
            WalkState::FreshCellWriter writer { lent.span(), rootOf };
            state.invalidate(effects, isLent, mayEndGuard, writtenAlone ? &*writtenAlone : nullptr, nullptr, &writer);
        }
    }
    for (Reference object : lent)
        state.noteFresh(object);
}

} } } // namespace JSC::AOT::Typed

#endif // ENABLE(AOT)
