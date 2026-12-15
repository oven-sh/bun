/*
 * Copyright (C) 2026 Oven, Inc. All rights reserved.
 * SPDX-License-Identifier: BSD-2-Clause
 */

#include "config.h"
#include "AOTWalk.h"
#include "AOTWalkNumberGuesses.h"

#if ENABLE(AOT)

#include "AOTBuiltinTypes.h"
#include "AOTIRProgram.h"
#include "AOTOpcodeSets.h"
#include "AOTOperatorForms.h"
#include "AOTTypeArena.h"
#include "AOTTypeRelations.h"
#include "AOTTypeTable.h"
#include "AOTWalkKnown.h"
#include "JSGlobalObjectFunctions.h"
#include <cmath>
#include <optional>

namespace JSC { namespace AOT { namespace Typed {

bool buildOperatorOnNumbers(Walker&, const BodyValue&, const InputsOfTypedOperation&);
bool isTakenAsItIsByFormNumbers(const Type&);
bool takesBitsOfBoxedPrimitive(Walker&, Opcode, Reference operand);
Reference boxNumberIfNeeded(Walker&, Reference, Origin);

static constexpr OpcodeSet arithmeticAmongTypedOperators = operatorsOfKinds({ OperatorKind::Additive, OperatorKind::Multiplicative, OperatorKind::Bitwise });
static constexpr OpcodeSet conversionsAmongTypedOperators { Opcode::ToNumber, Opcode::ToNumeric, Opcode::ToString, Opcode::ToBoolean };
static constexpr OpcodeSet opcodesOfTypedOperators = arithmeticAmongTypedOperators | allEqualities | allRelations | conversionsAmongTypedOperators;
static_assert(opcodesOfTypedOperators == opcodesThatBuildTypedOperatorTakes);

static_assert(!OperandIndex::Eq::left && !OperandIndex::TypeTest::value && !OperandIndex::TypeOf::value);

namespace {

struct TypeAskedByTypeOfOperator {
    NamedBuiltinName answer;
    TypeID tested;
};

} // anonymous namespace

static constexpr TypeAskedByTypeOfOperator typesAskedByTypeOfOperator[] {
    { BuiltinNames::undefined, TypeTable::undefined },
    { BuiltinNames::bigint, TypeTable::bigInt },
    { BuiltinNames::boolean, TypeTable::boolean },
    { BuiltinNames::number, TypeTable::number },
    { BuiltinNames::string, TypeTable::string },
    { BuiltinNames::symbol, TypeTable::symbol },
    { BuiltinNames::function, TypeTable::function },
};

OperatorForm operatorFormFor(Walker& walker, const Draft& draft)
{
    OperatorTypes operands { walker.typeOf(draft.operand(0)), { } };
    if (draft.numberOfNamedOperands() == 2)
        operands.right = walker.typeOf(draft.operand(1));
    OperatorForm form = chooseFormOfOperator(walker.program(), walker.types(), draft.opcode, operands);
    auto isTakenAsItIs = [&](TypeID type, Reference operand) {
        return isTakenAsItIsByFormNumbers(walker.types().at(type)) || takesBitsOfBoxedPrimitive(walker, draft.opcode, operand);
    };
    if (form == OperatorForm::Numbers && (!isTakenAsItIs(operands.left, draft.operand(0)) || (operands.right && !isTakenAsItIs(operands.right, draft.operand(1)))))
        return OperatorForm::Generic;
    constexpr OpcodeSet madeOnDoublesAsWell { Opcode::Add, Opcode::Sub, Opcode::Mul, Opcode::Increment, Opcode::Decrement, Opcode::Negate };
    if (form == OperatorForm::CheckedIntegers && madeOnDoublesAsWell.contains(draft.opcode)) {
        for (uint32_t operandIndex = 0; operandIndex < draft.numberOfNamedOperands(); ++operandIndex) {
            Reference operand = draft.operand(operandIndex);
            if (operand.isValue() && walker.representationOf(operand) == Representation::Double)
                return OperatorForm::Numbers;
        }
    }
    return form;
}

OperatorForm operatorFormFor(Walker& walker, Opcode opcode, const BodyValue& value, const InputsOfTypedOperation& inputs)
{
    if (!hasOperatorForm(opcode))
        return OperatorForm::Generic;
    OperatorTypes operands { inputs.typeOf(value.operand(0)), { } };
    if (numberOfNamedOperandsOf(opcode) == 2)
        operands.right = inputs.typeOf(value.operand(1));
    return chooseFormOfOperator(walker.program(), walker.types(), opcode, operands);
}

static bool hoistBoundCheck(Walker&, Draft& relation);

static ALWAYS_INLINE bool buildInFormOfTypedOperator(Walker& walker, Draft&& draft, OperatorForm form, ValueID input)
{
    walker.chooseConservativeFields(draft);
    OperatorForm unguardedForm = form;
    if (form == OperatorForm::NumberAndValue && (tryGuardCounterBound(walker, draft, input) || tryGuardNumericOperand(walker, draft, input)))
        form = operatorFormFor(walker, draft);
    else if (Walker::NumberAskedBesideNumber asked = form == OperatorForm::NumberAndValue ? walker.askValueBesideNumberForNumber(walker.currentBodyIndex().value(input)) : Walker::NumberAskedBesideNumber()) {
        draft.setOperand(asked.operandIndex, asked.proven);
        form = operatorFormFor(walker, draft);
    }
    if (form != unguardedForm && form == OperatorForm::Numbers && allRelations.contains(draft.opcode)) {
        if (hoistBoundCheck(walker, draft))
            form = OperatorForm::Integers;
        if (walker.hasFailed())
            return true;
    }
    if (form == OperatorForm::NumberAndValue && draft.opcode == Opcode::Sub && keepsDifferenceBoxed(walker, walker.currentBodyIndex().value(input), draft)) [[unlikely]]
        form = OperatorForm::Generic;
    draft.setForm(form);
    if (form != unguardedForm && sumStaysBoxed(walker, walker.currentBodyIndex().value(input), draft))
        draft.representation = Representation::JSValue;
    Origin origin = draft.origin();
    walker.bind(input, boxNumberIfNeeded(walker, walker.build(WTF::move(draft)), origin));
    return true;
}

static std::optional<uint32_t> operandsNarrowedBehindTypedOperator(const Walker& walker, ValueID test)
{
    const BodyIndex& index = walker.currentBodyIndex();
    if (index.isUnused(test))
        return 0;
    std::optional<BodyUser> user = index.onlyUser(test);
    if (!user)
        return std::nullopt;
    if (user->kind != BodyUseKind::TerminatorOperand)
        return 0;

    uint32_t operands = 0;
    for (BodyTarget target : index.terminator(user->block).targets()) {
        for (uint32_t operandIndex : target.proofs())
            operands |= 1u << (operandIndex & 31);
    }
    return operands;
}

static StringID onlyTextOfTypedOperator(const Type& type)
{
    return type.hasOnlyPrimitives(Primitive::LiteralString) ? singleStringLiteralOf(type) : StringID();
}

static void bindTypeTestAsTypedOperator(Walker& walker, const BodyValue& value, Reference tested, TypeID testedType)
{
    Draft test = walker.draftOf(value);
    test.become(Opcode::TypeTest);
    test.setValueOperand(tested);
    test.setTestedType(testedType);
    walker.bind(value.id(), walker.build(WTF::move(test)));
}

static TypeID typeAskedByTextOfTypeOfOperator(Walker& walker, StringID text, TypeID source)
{
    TypeArena& types = walker.types();
    for (const TypeAskedByTypeOfOperator& asked : typesAskedByTypeOfOperator) {
        if (types.spellSameText(text, walker.program().stringOf(asked.answer)))
            return asked.tested;
    }
    if (!types.spellSameText(text, walker.program().stringOf(BuiltinNames::object)) || types.at(source).mayBeUnspecified())
        return { };
    if (!types.overlap(source, TypeTable::function))
        return types.withPrimitives(TypeTable::object, Primitive::Null);
    if (types.isSubset(types.withOnlyObjects(source), TypeTable::function))
        return TypeTable::null;
    return { };
}

static bool buildTypeTestInPlaceOfTypeOfOperator(Walker& walker, const BodyValue& value, const InputsOfTypedOperation& inputs)
{
    const BodyIndex& index = walker.currentBodyIndex();
    TypeArena& types = walker.types();
    for (uint32_t side = 0; side < 2; ++side) {
        ValueID answer = value.operand(side);
        if (index.opcodeOf(answer) != Opcode::TypeOf)
            continue;
        StringID text = onlyTextOfTypedOperator(types.at(inputs.typeOf(value.operand(1 - side))));
        if (!text)
            return false;
        ValueID asked = index.value(answer).operand(OperandIndex::TypeOf::value);
        TypeID source = inputs.typeOf(asked);
        if (!source)
            return false;
        TypeID tested = typeAskedByTextOfTypeOfOperator(walker, text, source);
        if (!tested || types.testablePartOf(tested) != tested)
            return false;
        if (inputs.areOnlyTypes())
            return true;
        Reference subject = walker.referenceOf(asked);
        if (!subject)
            return false;
        bindTypeTestAsTypedOperator(walker, value, subject, tested);
        return true;
    }
    return false;
}

static bool equalsTextAloneInTypedOperator(Walker& walker, const Type& text, const Type& other)
{
    StringID literal = onlyTextOfTypedOperator(text);
    if (!literal || other.hasObjects() || !other.isJavaScriptValue() || other.mayBeUnspecified())
        return false;
    Vector<char16_t> buffer;
    return std::isnan(jsToNumber(walker.types().viewOf(literal, buffer)));
}

static ALWAYS_INLINE TypeID typeOfOneTestableBuiltinOfTypedOperator(Walker& walker, const Type& type)
{
    const BuiltinTable& table = walker.program().builtins();
    BuiltinID builtin = type.isObject() ? singleBuiltinOf(walker.types(), type) : BuiltinID();
    if (!builtin || !isTestableBuiltin(table, table.canonicalID(builtin)))
        return { };
    return walker.types().forBuiltin(table.canonicalID(builtin));
}

static bool rowsOfMethodThatGaveValueGiveNumbersAlone(Walker& walker, Reference given)
{
    const Operation& call = walker.code().at(given.id());
    if (call.opcode != Opcode::Call || !call.methodOfReceiverAsMade())
        return false;
    BuiltinOperandTypes passed;
    passed.receiver = TypeTable::anything;
    for (size_t index = 0; index < call.argumentsOperands().size(); ++index)
        passed.arguments.append(TypeTable::anything);
    TypeID byRows = resultTypeOfReachableOverloads(BuiltinTypeContext { walker.program(), walker.types() }, call.methodOfReceiverAsMade(), BuiltinCallMode::Call, passed);
    return byRows && walker.types().at(byRows).isNumber();
}

Reference checkIntegerBeforeLoop(Walker& walker, Reference value, TypeID tested, Origin origin, StatisticID counted)
{
    constexpr Walker::IterationPurity purity = Walker::IterationPurity::KnownEffectsOnly;
    Reference fails;
    {
        Walker::SpecializedPreheaderScope preheaderScope(walker, true, purity);
        fails = walker.drawWhetherGuessFails(origin);
    }
    if (fails)
        walker.tryBranchInPreheader(fails, false, purity);
    Reference test;
    {
        Walker::SpecializedPreheaderScope preheaderScope(walker, true, purity);
        Draft question(Opcode::TypeTest, origin);
        question.setValueOperand(value);
        question.setTestedType(tested);
        test = walker.build(WTF::move(question));
    }
    if (walker.hasFailed() || !test || !walker.tryBranchInPreheader(test, true, purity))
        return { };
    walker.recordSpeculation();
    walker.count(counted);
    Walker::SpecializedPreheaderScope preheaderScope(walker, true, purity);
    Draft proof(Opcode::Narrowed, origin);
    proof.setValueOperand(value);
    proof.setTestOperand(test);
    proof.setOperandIndex(OperandIndex::TypeTest::value);
    proof.setIsOnTakenEdge(true);
    return walker.build(WTF::move(proof));
}

static bool buildEqualityAsTypedOperator(Walker& walker, const BodyValue& value, const InputsOfTypedOperation& inputs)
{
    std::optional<uint32_t> narrowed = operandsNarrowedBehindTypedOperator(walker, value.id());
    if (narrowed && !*narrowed && buildTypeTestInPlaceOfTypeOfOperator(walker, value, inputs))
        return true;

    static_assert(!OperandIndex::StrictEq::left && OperandIndex::Eq::right == 1 && OperandIndex::StrictEq::right == 1);
    OperatorTypes typesOfOperands { inputs.typeOf(value.operand(0)), inputs.typeOf(value.operand(1)) };
    Type leftType = walker.types().at(typesOfOperands.left);
    Type rightType = walker.types().at(typesOfOperands.right);
    if (leftType.isNever() || rightType.isNever())
        return false;

    Opcode opcode = value.opcode();
    if (opcode == Opcode::StrictEq) {
        if (TypeID tested = typeOfOneTestableBuiltinOfTypedOperator(walker, rightType); tested && leftType.isJavaScriptValue() && narrowed && !(*narrowed & ~1u)) {
            if (!inputs.areOnlyTypes())
                bindTypeTestAsTypedOperator(walker, value, walker.referenceOf(value.operand(0)), tested);
            return true;
        }
        if (TypeID tested = typeOfOneTestableBuiltinOfTypedOperator(walker, leftType); tested && rightType.isJavaScriptValue() && narrowed && !*narrowed) {
            if (!inputs.areOnlyTypes())
                bindTypeTestAsTypedOperator(walker, value, walker.referenceOf(value.operand(1)), tested);
            return true;
        }
    }
    if (opcode == Opcode::Eq) {
        if (rightType.isUndefinedOrNull() && leftType.isJavaScriptValue() && narrowed && !(*narrowed & ~1u)) {
            if (!inputs.areOnlyTypes())
                bindTypeTestAsTypedOperator(walker, value, walker.referenceOf(value.operand(0)), TypeTable::nullish);
            return true;
        }
        if (leftType.isUndefinedOrNull() && rightType.isJavaScriptValue() && narrowed && !*narrowed) {
            if (!inputs.areOnlyTypes())
                bindTypeTestAsTypedOperator(walker, value, walker.referenceOf(value.operand(1)), TypeTable::nullish);
            return true;
        }
        constexpr uint16_t numberOrUndefined = Primitive::Number | Primitive::Undefined;
        bool convertsNothing = leftType.hasOnlyPrimitives(numberOrUndefined) && rightType.hasOnlyPrimitives(numberOrUndefined);
        if (convertsNothing || equalsTextAloneInTypedOperator(walker, leftType, rightType) || equalsTextAloneInTypedOperator(walker, rightType, leftType))
            opcode = Opcode::StrictEq;
    }
    OperatorForm form = hasOperatorForm(opcode) ? chooseFormOfOperator(walker.program(), walker.types(), opcode, typesOfOperands) : OperatorForm::Generic;
    if (form == OperatorForm::Generic || inputs.areOnlyTypes())
        return form != OperatorForm::Generic;

    Draft draft = walker.draftOf(value);
    if (opcode != draft.opcode) {
        Reference left = draft.leftOperand();
        Reference right = draft.rightOperand();
        draft.become(opcode);
        draft.setLeftOperand(left);
        draft.setRightOperand(right);
    }
    if (opcode == Opcode::StrictEq)
        draft.setExpectsLiteral(expectsComparedLiteral(walker, value));
    bool leftIsInt32 = leftType.isInt32();
    if (opcode == Opcode::StrictEq && form == OperatorForm::Numbers && leftIsInt32 != rightType.isInt32()) {
        Reference other = leftIsInt32 ? draft.rightOperand() : draft.leftOperand();
        const Type& typeOfOther = leftIsInt32 ? rightType : leftType;
        bool otherIsWholeOrNothing = (typeOfOther.primitives & Primitive::Integer) && typeOfOther.hasOnlyPrimitives(Primitive::Integer | Primitive::UndefinedOrNull | Primitive::Absent);
        if (other && other.isValue() && walker.representationOf(other) == Representation::JSValue && otherIsWholeOrNothing)
            form = OperatorForm::Int32AndValue;
    }
    if (opcode == Opcode::StrictEq && form == OperatorForm::NumberAndValue && narrowed && !*narrowed && walker.has(Mechanism::UnboxedNumbers)) {
        Draft readAsNumber(Opcode::NumberOrNaN, draft.origin());
        readAsNumber.setValueOperand(leftType.isNumber() ? draft.rightOperand() : draft.leftOperand());
        Reference number = walker.build(WTF::move(readAsNumber));
        if (leftType.isNumber())
            draft.setRightOperand(number);
        else
            draft.setLeftOperand(number);
        form = OperatorForm::Numbers;
    }
    if (opcode == Opcode::StrictEq && form == OperatorForm::Int32AndValue && walker.has(Mechanism::Guesses) && walker.opensGuesses()) {
        constexpr Walker::IterationPurity purity = Walker::IterationPurity::KnownEffectsOnly;
        Reference boxed = leftIsInt32 ? draft.rightOperand() : draft.leftOperand();
        if (walker.isInvariantInSpecializedVersion(boxed, purity) && walker.types().isUninformative(walker.typeOf(boxed)) && rowsOfMethodThatGaveValueGiveNumbersAlone(walker, boxed)) {
            Reference integer = checkIntegerBeforeLoop(walker, boxed, TypeTable::int32, draft.origin(), StatisticID::Int32GuardsHoistedForComparisons);
            if (walker.hasFailed())
                return true;
            if (integer) {
                if (leftIsInt32)
                    draft.setRightOperand(integer);
                else
                    draft.setLeftOperand(integer);
                form = OperatorForm::Integers;
            }
        }
    }
    return buildInFormOfTypedOperator(walker, WTF::move(draft), form, value.id());
}

Reference roundBoundBeforeLoop(Walker& walker, Opcode relation, Origin origin, Reference bound, bool boundIsOnLeft)
{
    if (walker.representationOf(bound) == Representation::Double && !walker.has(Mechanism::UnboxedNumbers))
        return { };
    Reference rounded;
    {
        Walker::SpecializedPreheaderScope preheaderScope(walker, true, Walker::IterationPurity::KnownEffectsOnly);
        Draft rounding(Opcode::IntegerBound, origin);
        walker.chooseConservativeFields(rounding);
        rounding.setNumberOperand(bound);
        rounding.setComparison(!walker.shouldMisroundLoopBounds() ? relation : relation == Opcode::Less ? Opcode::LessEq : Opcode::Less);
        rounding.setNumberIsOnLeft(boundIsOnLeft);
        rounded = walker.build(WTF::move(rounding));
    }
    return rounded && rounded.isValue() ? checkIntegerBeforeLoop(walker, rounded, TypeTable::int32, origin, StatisticID::IntegerBoundGuardsHoisted) : Reference();
}

static bool hoistBoundCheck(Walker& walker, Draft& relation)
{
    if (!walker.has(Mechanism::Guesses) || !walker.opensGuesses())
        return false;
    TypeArena& types = walker.types();
    for (uint32_t side : { 0u, 1u }) {
        Reference bound = side ? relation.rightOperand() : relation.leftOperand();
        Reference counter = side ? relation.leftOperand() : relation.rightOperand();
        if (!bound || !counter || !bound.isValue() || !types.at(walker.typeOf(counter)).isInteger())
            continue;
        Type type = types.at(walker.typeOf(bound));
        Representation held = walker.representationOf(bound);
        bool isNumber = type.isNumber() && type.primitives & Primitive::Integer && (held == Representation::JSValue || held == Representation::Double);
        constexpr uint16_t missing = Primitive::UndefinedOrNull | Primitive::Absent;
        if (!isNumber && (!(type.primitives & Primitive::Integer) || !type.hasOnlyPrimitives(Primitive::Number | missing)))
            continue;
        if (type.isInteger())
            continue;
        if (!walker.isInvariantInSpecializedVersion(bound, Walker::IterationPurity::KnownEffectsOnly))
            return false;
        bool needsRounding = type.primitives & Primitive::Double;
        if (!isNumber && needsRounding) {
            bound = checkIntegerBeforeLoop(walker, bound, TypeTable::number, relation.origin(), StatisticID::IntegerBoundGuardsHoisted);
            if (!bound)
                return false;
        }
        Reference integer = isNumber || needsRounding ? roundBoundBeforeLoop(walker, relation.opcode, relation.origin(), bound, !side) : checkIntegerBeforeLoop(walker, bound, types.integer(type.integers), relation.origin(), StatisticID::IntegerBoundGuardsHoisted);
        if (!integer)
            return false;
        if (side)
            relation.setRightOperand(integer);
        else
            relation.setLeftOperand(integer);
        return true;
    }
    return false;
}

static bool buildRelationAsTypedOperator(Walker& walker, const BodyValue& value, const InputsOfTypedOperation& inputs)
{
    OperatorForm form = operatorFormFor(walker, value.opcode(), value, inputs);
    if (form == OperatorForm::Numbers) {
        bool isEachTakenAsItIs = true;
        value.forEachOperand([&](ValueID operand, uint32_t) {
            isEachTakenAsItIs &= isTakenAsItIsByFormNumbers(walker.types().at(inputs.typeOf(operand)));
        });
        if (!isEachTakenAsItIs)
            return false;
    }
    if (form == OperatorForm::Generic || inputs.areOnlyTypes())
        return form != OperatorForm::Generic;
    Draft draft = walker.draftOf(value);
    if (form == OperatorForm::Numbers && hoistBoundCheck(walker, draft))
        form = OperatorForm::Integers;
    if (walker.hasFailed())
        return true;
    return buildInFormOfTypedOperator(walker, WTF::move(draft), form, value.id());
}

bool buildTypedOperator(Walker& walker, const BodyValue& value, const InputsOfTypedOperation& inputs)
{
    Opcode opcode = value.opcode();
    if (!opcodesOfTypedOperators.contains(opcode))
        return false;

    if (arithmeticAmongTypedOperators.contains(opcode))
        return buildOperatorOnNumbers(walker, value, inputs);
    if (allEqualities.contains(opcode))
        return buildEqualityAsTypedOperator(walker, value, inputs);
    if (allRelations.contains(opcode))
        return buildRelationAsTypedOperator(walker, value, inputs);

    if (!inputs.areOnlyTypes() && (opcode == Opcode::ToNumber || opcode == Opcode::ToNumeric)) {
        Reference text = walker.referenceOf(value.operand(0));
        while (Reference checked = text && text.isValue() ? walker.state().checkedNameOf(text) : Reference())
            text = checked;
        if (std::optional<uint64_t> number = text && text.isValue() ? findKnown(walker, KnownNote::NumberOfText, text) : std::nullopt) {
            walker.bind(value.id(), Reference::fromBits(static_cast<uint32_t>(*number)));
            return true;
        }
    }
    OperatorForm form = operatorFormFor(walker, opcode, value, inputs);
    if (form == OperatorForm::Generic || inputs.areOnlyTypes())
        return form != OperatorForm::Generic;
    return buildInFormOfTypedOperator(walker, walker.draftOf(value), form, value.id());
}

bool buildTypedOperator(Walker& walker, const BodyValue& value)
{
    return buildTypedOperator(walker, value, InputsOfTypedOperation(walker, nullptr));
}

} } } // namespace JSC::AOT::Typed

#endif // ENABLE(AOT)
