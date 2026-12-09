"use on demand";
"use among threads";
import { zeros } from "../../../rust/buf.ts";
import { type Bytes, bytesNear, cut } from "../../../rust/bytes.ts";
import { Ref, orderOf, unreachable } from "../../../rust/core.ts";
import { Formatter, formatted } from "../../../rust/formatting.ts";
import { asUtf8 } from "../../../rust/highway.ts";
import { boxed } from "../../../rust/pointers.ts";
import { Records, recordsMade, recordsOver } from "../../../rust/records.ts";
import { Vec, pinned, vecOf } from "../../../rust/vec.ts";
import { bitsOf, ch, floatOf, int, letters, u64 } from "dough";
import type { CallKind, EString, UnaryFlags } from "../../ast/e.ts";
import { type Expr, Tag, dataTag } from "../../ast/expr.ts";
import { type AstRef, dataStoreDupeStr, refIsValid } from "../../ast/index.ts";
import { storeStrEq_267 } from "../../ast/nodes.ts";
import { double } from "../../bun-core/fmt.ts";
import { atomEq, boxU8sHash, partsHashOne, u32Hash, u64Hash } from "../../common/answers.ts";
import { Rc } from "../../model/alloc/rcs/rc.ts";
import type { FxHasher } from "../../model/rustc-hash.ts";
import type { CompilerDiagnostic, SourceLocation } from "../diagnostics/index.ts";
import { type IdMap, idMapDuplicate_BlockIdBasicBlock, idMapDuplicate_BlockIdHirPlace } from "./id-map.ts";
import {
  BUILT_IN_ARRAY_ID,
  BUILT_IN_JSX_ID,
  BUILT_IN_OBJECT_ID,
  BUILT_IN_PROPS_ID,
  BUILT_IN_REF_VALUE_ID,
  BUILT_IN_SET_STATE_ID,
  BUILT_IN_START_TRANSITION_ID,
  BUILT_IN_USE_EFFECT_EVENT_ID,
  BUILT_IN_USE_EFFECT_HOOK_ID,
  BUILT_IN_USE_INSERTION_EFFECT_HOOK_ID,
  BUILT_IN_USE_LAYOUT_EFFECT_HOOK_ID,
  BUILT_IN_USE_OPERATOR_ID,
  BUILT_IN_USE_REF_ID,
  type FunctionSignature,
  REANIMATED_SHARED_VALUE_ID,
} from "./object-shape.ts";
import type { ValueKind, ValueReason } from "./type-config.ts";
import { indexSetClone } from "../index.ts";
import type { SemaAtom } from "../../sema/atom.ts";
import "../../sema/table.ts";
import "../../sema/types.ts";

const FMT_TABLE_11: Inline<Lasting<usize[]>, 8> = [0, 6, 10, 19, 25, 38, 49, 65];

export function cloneAliasingEffect(aliasingEffect: AliasingEffect): AliasingEffect {
  switch (aliasingEffect.kind) {
    case AliasingEffectKind.Freeze:
      return { kind: AliasingEffectKind.Freeze, value: pinned(aliasingEffect.value.clone()), reason: aliasingEffect.reason };
    case AliasingEffectKind.Mutate:
      return { kind: AliasingEffectKind.Mutate, value: pinned(aliasingEffect.value.clone()), reason: aliasingEffect.reason };
    case AliasingEffectKind.MutateConditionally:
      return { kind: AliasingEffectKind.MutateConditionally, value: pinned(aliasingEffect.value.clone()) };
    case AliasingEffectKind.MutateTransitive:
      return { kind: AliasingEffectKind.MutateTransitive, value: pinned(aliasingEffect.value.clone()) };
    case AliasingEffectKind.MutateTransitiveConditionally:
      return { kind: AliasingEffectKind.MutateTransitiveConditionally, value: pinned(aliasingEffect.value.clone()) };
    case AliasingEffectKind.Capture:
      return { kind: AliasingEffectKind.Capture, from: pinned(aliasingEffect.from.clone()), into: pinned(aliasingEffect.into.clone()) };
    case AliasingEffectKind.Alias:
      return { kind: AliasingEffectKind.Alias, from: pinned(aliasingEffect.from.clone()), into: pinned(aliasingEffect.into.clone()) };
    case AliasingEffectKind.MaybeAlias:
      return { kind: AliasingEffectKind.MaybeAlias, from: pinned(aliasingEffect.from.clone()), into: pinned(aliasingEffect.into.clone()) };
    case AliasingEffectKind.Assign:
      return { kind: AliasingEffectKind.Assign, from: pinned(aliasingEffect.from.clone()), into: pinned(aliasingEffect.into.clone()) };
    case AliasingEffectKind.Create:
      return {
        kind: AliasingEffectKind.Create,
        into: pinned(aliasingEffect.into.clone()),
        value: aliasingEffect.value,
        reason: aliasingEffect.reason,
      };
    case AliasingEffectKind.CreateFrom:
      return { kind: AliasingEffectKind.CreateFrom, from: pinned(aliasingEffect.from.clone()), into: pinned(aliasingEffect.into.clone()) };
    case AliasingEffectKind.ImmutableCapture:
      return {
        kind: AliasingEffectKind.ImmutableCapture,
        from: pinned(aliasingEffect.from.clone()),
        into: pinned(aliasingEffect.into.clone()),
      };
    case AliasingEffectKind.Apply:
      return { kind: AliasingEffectKind.Apply, value: Rc.another(aliasingEffect.value.it) };
    case AliasingEffectKind.CreateFunction:
      return {
        kind: AliasingEffectKind.CreateFunction,
        captures: pinned(recordsOver(recordsMade(aliasingEffect.captures.length, i => pinned(aliasingEffect.captures.room[i].clone())))),
        functionId: aliasingEffect.functionId,
        into: pinned(aliasingEffect.into.clone()),
      };
    case AliasingEffectKind.MutateFrozen:
      return {
        kind: AliasingEffectKind.MutateFrozen,
        place: pinned(aliasingEffect.place.clone()),
        error: Rc.another(aliasingEffect.error.it),
      };
    case AliasingEffectKind.MutateGlobal:
      return {
        kind: AliasingEffectKind.MutateGlobal,
        place: pinned(aliasingEffect.place.clone()),
        error: Rc.another(aliasingEffect.error.it),
      };
    case AliasingEffectKind.Impure:
      return { kind: AliasingEffectKind.Impure, place: pinned(aliasingEffect.place.clone()), error: Rc.another(aliasingEffect.error.it) };
    case AliasingEffectKind.Render:
      return { kind: AliasingEffectKind.Render, place: pinned(aliasingEffect.place.clone()) };
  }
}

function cloneArrayElement(arrayElement: ArrayElement): ArrayElement {
  switch (arrayElement.kind) {
    case ArrayElementKind.Place:
      return { kind: ArrayElementKind.Place, value: pinned(arrayElement.value.clone()) };
    case ArrayElementKind.Spread:
      return { kind: ArrayElementKind.Spread, value: pinned(arrayElement.value.clone()) };
    case ArrayElementKind.Hole:
      return { kind: ArrayElementKind.Hole };
  }
}

function cloneArrayPatternElement(arrayPatternElement: ArrayPatternElement): ArrayPatternElement {
  switch (arrayPatternElement.kind) {
    case ArrayPatternElementKind.Place:
      return { kind: ArrayPatternElementKind.Place, value: pinned(arrayPatternElement.value.clone()) };
    case ArrayPatternElementKind.Spread:
      return { kind: ArrayPatternElementKind.Spread, value: pinned(arrayPatternElement.value.clone()) };
    case ArrayPatternElementKind.Hole:
      return { kind: ArrayPatternElementKind.Hole };
  }
}

function clonePattern(pattern: Pattern): Pattern {
  switch (pattern.kind) {
    case PatternKind.Array:
      return { kind: PatternKind.Array, value: pinned(pattern.value.clone()) };
    case PatternKind.Object:
      return { kind: PatternKind.Object, value: pinned(pattern.value.clone()) };
  }
}

export function cloneInstructionValue(instructionValue: InstructionValue): InstructionValue {
  switch (instructionValue.kind) {
    case InstructionValueKind.LoadLocal:
      return { kind: InstructionValueKind.LoadLocal, place: pinned(instructionValue.place.clone()), loc: instructionValue.loc };
    case InstructionValueKind.LoadContext:
      return { kind: InstructionValueKind.LoadContext, place: pinned(instructionValue.place.clone()), loc: instructionValue.loc };
    case InstructionValueKind.DeclareLocal:
      return { kind: InstructionValueKind.DeclareLocal, lvalue: pinned(instructionValue.lvalue.clone()), loc: instructionValue.loc };
    case InstructionValueKind.DeclareContext:
      return { kind: InstructionValueKind.DeclareContext, lvalue: pinned(instructionValue.lvalue.clone()), loc: instructionValue.loc };
    case InstructionValueKind.StoreLocal:
      return {
        kind: InstructionValueKind.StoreLocal,
        lvalue: pinned(instructionValue.lvalue.clone()),
        value: pinned(instructionValue.value.clone()),
        typeAnnotation: instructionValue.typeAnnotation,
        loc: instructionValue.loc,
      };
    case InstructionValueKind.StoreContext:
      return {
        kind: InstructionValueKind.StoreContext,
        lvalue: pinned(instructionValue.lvalue.clone()),
        value: pinned(instructionValue.value.clone()),
        loc: instructionValue.loc,
      };
    case InstructionValueKind.Destructure:
      return {
        kind: InstructionValueKind.Destructure,
        lvalue: instructionValue.lvalue.clone(),
        value: pinned(instructionValue.value.clone()),
        loc: instructionValue.loc,
      };
    case InstructionValueKind.Primitive:
      return { kind: InstructionValueKind.Primitive, value: instructionValue.value, loc: instructionValue.loc };
    case InstructionValueKind.JSXText:
      return { kind: InstructionValueKind.JSXText, value: instructionValue.value, loc: instructionValue.loc };
    case InstructionValueKind.BinaryExpression:
      return {
        kind: InstructionValueKind.BinaryExpression,
        operator: instructionValue.operator,
        left: pinned(instructionValue.left.clone()),
        right: pinned(instructionValue.right.clone()),
        loc: instructionValue.loc,
      };
    case InstructionValueKind.NewExpression:
      return {
        kind: InstructionValueKind.NewExpression,
        callee: pinned(instructionValue.callee.clone()),
        args: pinned(vecOf(instructionValue.args.all().map(x => clonePlaceOrSpread(x)))),
        loc: instructionValue.loc,
      };
    case InstructionValueKind.CallExpression:
      return {
        kind: InstructionValueKind.CallExpression,
        callee: pinned(instructionValue.callee.clone()),
        args: pinned(vecOf(instructionValue.args.all().map(x => clonePlaceOrSpread(x)))),
        bunKind: instructionValue.bunKind,
        loc: instructionValue.loc,
      };
    case InstructionValueKind.MethodCall:
      return {
        kind: InstructionValueKind.MethodCall,
        receiver: pinned(instructionValue.receiver.clone()),
        property: pinned(instructionValue.property.clone()),
        args: pinned(vecOf(instructionValue.args.all().map(x => clonePlaceOrSpread(x)))),
        loc: instructionValue.loc,
      };
    case InstructionValueKind.UnaryExpression:
      return {
        kind: InstructionValueKind.UnaryExpression,
        operator: instructionValue.operator,
        value: pinned(instructionValue.value.clone()),
        bunFlags: instructionValue.bunFlags,
        loc: instructionValue.loc,
      };
    case InstructionValueKind.TypeCastExpression:
      return { kind: InstructionValueKind.TypeCastExpression, value: pinned(instructionValue.value.clone()), loc: instructionValue.loc };
    case InstructionValueKind.JsxExpression: {
      const children = instructionValue.children;
      return {
        kind: InstructionValueKind.JsxExpression,
        tag: cloneJsxTag(instructionValue.tag),
        props: pinned(vecOf(instructionValue.props.all().map(x => cloneJsxAttribute(x)))),
        children: children !== null ? pinned(recordsOver(recordsMade(children.length, i => pinned(children.room[i].clone())))) : null,
        loc: instructionValue.loc,
        openingLoc: instructionValue.openingLoc,
        closingLoc: instructionValue.closingLoc,
      };
    }
    case InstructionValueKind.ObjectExpression:
      return {
        kind: InstructionValueKind.ObjectExpression,
        properties: pinned(vecOf(instructionValue.properties.all().map(x => cloneObjectPropertyOrSpread(x)))),
        loc: instructionValue.loc,
      };
    case InstructionValueKind.ObjectMethod:
      return { kind: InstructionValueKind.ObjectMethod, loc: instructionValue.loc, loweredFunc: instructionValue.loweredFunc };
    case InstructionValueKind.ArrayExpression:
      return {
        kind: InstructionValueKind.ArrayExpression,
        elements: pinned(vecOf(instructionValue.elements.all().map(x => cloneArrayElement(x)))),
        loc: instructionValue.loc,
      };
    case InstructionValueKind.JsxFragment:
      return {
        kind: InstructionValueKind.JsxFragment,
        children: pinned(
          recordsOver(recordsMade(instructionValue.children.length, i => pinned(instructionValue.children.room[i].clone()))),
        ),
        loc: instructionValue.loc,
      };
    case InstructionValueKind.RegExpLiteral:
      return {
        kind: InstructionValueKind.RegExpLiteral,
        pattern: instructionValue.pattern,
        flags: instructionValue.flags,
        loc: instructionValue.loc,
      };
    case InstructionValueKind.MetaProperty:
      return {
        kind: InstructionValueKind.MetaProperty,
        meta: instructionValue.meta,
        property: instructionValue.property,
        loc: instructionValue.loc,
      };
    case InstructionValueKind.PropertyStore:
      return {
        kind: InstructionValueKind.PropertyStore,
        object: pinned(instructionValue.object.clone()),
        property: instructionValue.property,
        value: pinned(instructionValue.value.clone()),
        loc: instructionValue.loc,
      };
    case InstructionValueKind.PropertyLoad:
      return {
        kind: InstructionValueKind.PropertyLoad,
        object: pinned(instructionValue.object.clone()),
        property: instructionValue.property,
        loc: instructionValue.loc,
      };
    case InstructionValueKind.PropertyDelete:
      return {
        kind: InstructionValueKind.PropertyDelete,
        object: pinned(instructionValue.object.clone()),
        property: instructionValue.property,
        loc: instructionValue.loc,
      };
    case InstructionValueKind.ComputedStore:
      return {
        kind: InstructionValueKind.ComputedStore,
        object: pinned(instructionValue.object.clone()),
        property: pinned(instructionValue.property.clone()),
        value: pinned(instructionValue.value.clone()),
        loc: instructionValue.loc,
      };
    case InstructionValueKind.ComputedLoad:
      return {
        kind: InstructionValueKind.ComputedLoad,
        object: pinned(instructionValue.object.clone()),
        property: pinned(instructionValue.property.clone()),
        loc: instructionValue.loc,
      };
    case InstructionValueKind.ComputedDelete:
      return {
        kind: InstructionValueKind.ComputedDelete,
        object: pinned(instructionValue.object.clone()),
        property: pinned(instructionValue.property.clone()),
        loc: instructionValue.loc,
      };
    case InstructionValueKind.LoadGlobal:
      return { kind: InstructionValueKind.LoadGlobal, binding: instructionValue.binding, loc: instructionValue.loc };
    case InstructionValueKind.StoreGlobal:
      return {
        kind: InstructionValueKind.StoreGlobal,
        name: instructionValue.name,
        ref_: instructionValue.ref_,
        value: pinned(instructionValue.value.clone()),
        loc: instructionValue.loc,
      };
    case InstructionValueKind.FunctionExpression:
      return {
        kind: InstructionValueKind.FunctionExpression,
        name: instructionValue.name,
        nameHint: instructionValue.nameHint,
        loweredFunc: instructionValue.loweredFunc,
        exprType: instructionValue.exprType,
        loc: instructionValue.loc,
      };
    case InstructionValueKind.TaggedTemplateExpression:
      return {
        kind: InstructionValueKind.TaggedTemplateExpression,
        tag: pinned(instructionValue.tag.clone()),
        value: instructionValue.value,
        bunKind: instructionValue.bunKind,
        loc: instructionValue.loc,
      };
    case InstructionValueKind.TemplateLiteral:
      return {
        kind: InstructionValueKind.TemplateLiteral,
        subexprs: pinned(
          recordsOver(recordsMade(instructionValue.subexprs.length, i => pinned(instructionValue.subexprs.room[i].clone()))),
        ),
        quasis: pinned(instructionValue.quasis.clone()),
        loc: instructionValue.loc,
      };
    case InstructionValueKind.Await:
      return { kind: InstructionValueKind.Await, value: pinned(instructionValue.value.clone()), loc: instructionValue.loc };
    case InstructionValueKind.GetIterator:
      return { kind: InstructionValueKind.GetIterator, collection: pinned(instructionValue.collection.clone()), loc: instructionValue.loc };
    case InstructionValueKind.IteratorNext:
      return {
        kind: InstructionValueKind.IteratorNext,
        iterator: pinned(instructionValue.iterator.clone()),
        collection: pinned(instructionValue.collection.clone()),
        loc: instructionValue.loc,
      };
    case InstructionValueKind.NextPropertyOf:
      return { kind: InstructionValueKind.NextPropertyOf, value: pinned(instructionValue.value.clone()), loc: instructionValue.loc };
    case InstructionValueKind.PrefixUpdate:
      return {
        kind: InstructionValueKind.PrefixUpdate,
        lvalue: pinned(instructionValue.lvalue.clone()),
        operation: instructionValue.operation,
        value: pinned(instructionValue.value.clone()),
        loc: instructionValue.loc,
      };
    case InstructionValueKind.PostfixUpdate:
      return {
        kind: InstructionValueKind.PostfixUpdate,
        lvalue: pinned(instructionValue.lvalue.clone()),
        operation: instructionValue.operation,
        value: pinned(instructionValue.value.clone()),
        loc: instructionValue.loc,
      };
    case InstructionValueKind.Debugger:
      return { kind: InstructionValueKind.Debugger, loc: instructionValue.loc };
    case InstructionValueKind.StartMemoize: {
      const deps = instructionValue.deps;
      return {
        kind: InstructionValueKind.StartMemoize,
        manualMemoId: instructionValue.manualMemoId,
        deps: deps !== null ? pinned(recordsOver(recordsMade(deps.length, i => pinned(deps.room[i].clone())))) : null,
        depsLoc: instructionValue.depsLoc,
        hasInvalidDeps: instructionValue.hasInvalidDeps,
        loc: instructionValue.loc,
      };
    }
    case InstructionValueKind.FinishMemoize:
      return {
        kind: InstructionValueKind.FinishMemoize,
        manualMemoId: instructionValue.manualMemoId,
        decl: pinned(instructionValue.decl.clone()),
        pruned: instructionValue.pruned,
        loc: instructionValue.loc,
      };
    case InstructionValueKind.UnsupportedNode:
      return { kind: InstructionValueKind.UnsupportedNode, nodeType: instructionValue.nodeType, loc: instructionValue.loc };
  }
}

function cloneJsxAttribute(jsxAttribute: JsxAttribute): JsxAttribute {
  switch (jsxAttribute.kind) {
    case JsxAttributeKind.SpreadAttribute:
      return { kind: JsxAttributeKind.SpreadAttribute, argument: pinned(jsxAttribute.argument.clone()) };
    case JsxAttributeKind.Attribute:
      return { kind: JsxAttributeKind.Attribute, name: jsxAttribute.name, place: pinned(jsxAttribute.place.clone()) };
  }
}

function cloneJsxTag(jsxTag: JsxTag): JsxTag {
  switch (jsxTag.kind) {
    case JsxTagKind.Place:
      return { kind: JsxTagKind.Place, value: pinned(jsxTag.value.clone()) };
    case JsxTagKind.Builtin:
      return { kind: JsxTagKind.Builtin, value: jsxTag.value };
  }
}

export function cloneManualMemoDependencyRoot(manualMemoDependencyRoot: ManualMemoDependencyRoot): ManualMemoDependencyRoot {
  switch (manualMemoDependencyRoot.kind) {
    case ManualMemoDependencyRootKind.NamedLocal:
      return {
        kind: ManualMemoDependencyRootKind.NamedLocal,
        value: pinned(manualMemoDependencyRoot.value.clone()),
        constant: manualMemoDependencyRoot.constant,
      };
    case ManualMemoDependencyRootKind.Global:
      return { kind: ManualMemoDependencyRootKind.Global, identifierName: manualMemoDependencyRoot.identifierName };
  }
}

function cloneObjectPropertyKey(objectPropertyKey: ObjectPropertyKey): ObjectPropertyKey {
  switch (objectPropertyKey.kind) {
    case ObjectPropertyKeyKind.String:
      return { kind: ObjectPropertyKeyKind.String, name: objectPropertyKey.name };
    case ObjectPropertyKeyKind.Identifier:
      return { kind: ObjectPropertyKeyKind.Identifier, name: objectPropertyKey.name };
    case ObjectPropertyKeyKind.Computed:
      return { kind: ObjectPropertyKeyKind.Computed, name: pinned(objectPropertyKey.name.clone()) };
    case ObjectPropertyKeyKind.Number:
      return { kind: ObjectPropertyKeyKind.Number, name: objectPropertyKey.name };
  }
}

export function cloneObjectPropertyOrSpread(objectPropertyOrSpread: ObjectPropertyOrSpread): ObjectPropertyOrSpread {
  switch (objectPropertyOrSpread.kind) {
    case ObjectPropertyOrSpreadKind.Property:
      return { kind: ObjectPropertyOrSpreadKind.Property, value: pinned(objectPropertyOrSpread.value.clone()) };
    case ObjectPropertyOrSpreadKind.Spread:
      return { kind: ObjectPropertyOrSpreadKind.Spread, value: pinned(objectPropertyOrSpread.value.clone()) };
  }
}

export function cloneParamPattern(paramPattern: ParamPattern): ParamPattern {
  switch (paramPattern.kind) {
    case ParamPatternKind.Place:
      return { kind: ParamPatternKind.Place, value: pinned(paramPattern.value.clone()) };
    case ParamPatternKind.Spread:
      return { kind: ParamPatternKind.Spread, value: pinned(paramPattern.value.clone()) };
  }
}

function clonePlaceOrSpread(placeOrSpread: PlaceOrSpread): PlaceOrSpread {
  switch (placeOrSpread.kind) {
    case PlaceOrSpreadKind.Place:
      return { kind: PlaceOrSpreadKind.Place, value: pinned(placeOrSpread.value.clone()) };
    case PlaceOrSpreadKind.Spread:
      return { kind: PlaceOrSpreadKind.Spread, value: pinned(placeOrSpread.value.clone()) };
  }
}

export function clonePropertyNameKind(propertyNameKind: PropertyNameKind): PropertyNameKind {
  switch (propertyNameKind.kind) {
    case PropertyNameKindTag.Literal:
      return { kind: PropertyNameKindTag.Literal, value: propertyNameKind.value };
    case PropertyNameKindTag.Computed:
      return { kind: PropertyNameKindTag.Computed };
  }
}

export function cloneTerminal(terminal: Terminal): Terminal {
  switch (terminal.kind) {
    case TerminalKind.Unsupported:
      return { kind: TerminalKind.Unsupported, id: terminal.id, loc: terminal.loc };
    case TerminalKind.Unreachable:
      return { kind: TerminalKind.Unreachable, id: terminal.id, loc: terminal.loc };
    case TerminalKind.Throw:
      return { kind: TerminalKind.Throw, value: pinned(terminal.value.clone()), id: terminal.id, loc: terminal.loc };
    case TerminalKind.Return: {
      const effects = terminal.effects;
      return {
        kind: TerminalKind.Return,
        value: pinned(terminal.value.clone()),
        returnVariant: terminal.returnVariant,
        id: terminal.id,
        loc: terminal.loc,
        effects: effects !== null ? pinned(vecOf(effects.all().map(x => cloneAliasingEffect(x)))) : null,
      };
    }
    case TerminalKind.Goto:
      return { kind: TerminalKind.Goto, block: terminal.block, variant: terminal.variant, id: terminal.id, loc: terminal.loc };
    case TerminalKind.If:
      return {
        kind: TerminalKind.If,
        test: pinned(terminal.test.clone()),
        consequent: terminal.consequent,
        alternate: terminal.alternate,
        fallthrough: terminal.fallthrough,
        id: terminal.id,
        loc: terminal.loc,
      };
    case TerminalKind.Branch:
      return {
        kind: TerminalKind.Branch,
        test: pinned(terminal.test.clone()),
        consequent: terminal.consequent,
        alternate: terminal.alternate,
        fallthrough: terminal.fallthrough,
        id: terminal.id,
        loc: terminal.loc,
      };
    case TerminalKind.Switch:
      return {
        kind: TerminalKind.Switch,
        test: pinned(terminal.test.clone()),
        cases: pinned(recordsOver(recordsMade(terminal.cases.length, i => pinned(terminal.cases.room[i].clone())))),
        fallthrough: terminal.fallthrough,
        id: terminal.id,
        loc: terminal.loc,
      };
    case TerminalKind.DoWhile:
      return {
        kind: TerminalKind.DoWhile,
        loopBlock: terminal.loopBlock,
        test: terminal.test,
        fallthrough: terminal.fallthrough,
        id: terminal.id,
        loc: terminal.loc,
      };
    case TerminalKind.While:
      return {
        kind: TerminalKind.While,
        test: terminal.test,
        loopBlock: terminal.loopBlock,
        fallthrough: terminal.fallthrough,
        id: terminal.id,
        loc: terminal.loc,
      };
    case TerminalKind.For:
      return {
        kind: TerminalKind.For,
        init: terminal.init,
        test: terminal.test,
        update: terminal.update,
        loopBlock: terminal.loopBlock,
        fallthrough: terminal.fallthrough,
        id: terminal.id,
        loc: terminal.loc,
      };
    case TerminalKind.ForOf:
      return {
        kind: TerminalKind.ForOf,
        init: terminal.init,
        test: terminal.test,
        loopBlock: terminal.loopBlock,
        fallthrough: terminal.fallthrough,
        id: terminal.id,
        loc: terminal.loc,
      };
    case TerminalKind.ForIn:
      return {
        kind: TerminalKind.ForIn,
        init: terminal.init,
        loopBlock: terminal.loopBlock,
        fallthrough: terminal.fallthrough,
        id: terminal.id,
        loc: terminal.loc,
      };
    case TerminalKind.Logical:
      return {
        kind: TerminalKind.Logical,
        operator: terminal.operator,
        test: terminal.test,
        fallthrough: terminal.fallthrough,
        id: terminal.id,
        loc: terminal.loc,
      };
    case TerminalKind.Ternary:
      return { kind: TerminalKind.Ternary, test: terminal.test, fallthrough: terminal.fallthrough, id: terminal.id, loc: terminal.loc };
    case TerminalKind.Optional:
      return {
        kind: TerminalKind.Optional,
        optional: terminal.optional,
        test: terminal.test,
        fallthrough: terminal.fallthrough,
        id: terminal.id,
        loc: terminal.loc,
      };
    case TerminalKind.Label:
      return { kind: TerminalKind.Label, block: terminal.block, fallthrough: terminal.fallthrough, id: terminal.id, loc: terminal.loc };
    case TerminalKind.Sequence:
      return { kind: TerminalKind.Sequence, block: terminal.block, fallthrough: terminal.fallthrough, id: terminal.id, loc: terminal.loc };
    case TerminalKind.MaybeThrow: {
      const effects = terminal.effects;
      return {
        kind: TerminalKind.MaybeThrow,
        continuation: terminal.continuation,
        handler: terminal.handler,
        id: terminal.id,
        loc: terminal.loc,
        effects: effects !== null ? pinned(vecOf(effects.all().map(x => cloneAliasingEffect(x)))) : null,
      };
    }
    case TerminalKind.Try: {
      const handlerBinding = terminal.handlerBinding;
      return {
        kind: TerminalKind.Try,
        block: terminal.block,
        handlerBinding: handlerBinding !== null ? pinned(handlerBinding.clone()) : null,
        handler: terminal.handler,
        handlerLoc: terminal.handlerLoc,
        handlerBodyLoc: terminal.handlerBodyLoc,
        fallthrough: terminal.fallthrough,
        id: terminal.id,
        loc: terminal.loc,
      };
    }
    case TerminalKind.Scope:
      return {
        kind: TerminalKind.Scope,
        fallthrough: terminal.fallthrough,
        block: terminal.block,
        scope: terminal.scope,
        id: terminal.id,
        loc: terminal.loc,
      };
    case TerminalKind.PrunedScope:
      return {
        kind: TerminalKind.PrunedScope,
        fallthrough: terminal.fallthrough,
        block: terminal.block,
        scope: terminal.scope,
        id: terminal.id,
        loc: terminal.loc,
      };
  }
}

export function cloneType(type2: Type): Type {
  switch (type2.kind) {
    case TypeCase.Primitive:
      return { kind: TypeCase.Primitive };
    case TypeCase.Function:
      return {
        kind: TypeCase.Function,
        shapeId: type2.shapeId,
        returnType: boxed<Type>(cloneType(type2.returnType.value)),
        isConstructor: type2.isConstructor,
      };
    case TypeCase.Object:
      return { kind: TypeCase.Object, shapeId: type2.shapeId };
    case TypeCase.TypeVar:
      return { kind: TypeCase.TypeVar, id: type2.id };
    case TypeCase.Poly:
      return { kind: TypeCase.Poly };
    case TypeCase.Phi:
      return { kind: TypeCase.Phi, operands: type2.operands };
    case TypeCase.Property:
      return {
        kind: TypeCase.Property,
        objectType: boxed<Type>(cloneType(type2.objectType.value)),
        objectName: type2.objectName,
        propertyName: clonePropertyNameKind(type2.propertyName),
      };
    case TypeCase.ObjectMethod:
      return { kind: TypeCase.ObjectMethod };
  }
}

export function equalsPropertyLiteral(propertyLiteral: PropertyLiteral, propertyLiteral2: PropertyLiteral): boolean {
  switch (propertyLiteral.kind) {
    case PropertyLiteralKind.String:
      return propertyLiteral2.kind === PropertyLiteralKind.String && storeStrEq_267(propertyLiteral.value, propertyLiteral2.value);
    case PropertyLiteralKind.Number:
      return propertyLiteral2.kind === PropertyLiteralKind.Number && floatValueEq(propertyLiteral.value, propertyLiteral2.value);
  }
}

export function getChildrenOfInstructionValue(instructionValues: InstructionValue): Pinned<Records<Place>> | null {
  switch (instructionValues.kind) {
    case InstructionValueKind.JsxExpression:
      return instructionValues.children;
    default:
      unreachable();
  }
}

export function getChildrenOfInstructionValue_2(instructionValues: InstructionValue): Pinned<Records<Place>> {
  switch (instructionValues.kind) {
    case InstructionValueKind.JsxFragment:
      return instructionValues.children;
    default:
      unreachable();
  }
}

export function getEffectsOfTerminal(terminals: Terminal): Pinned<Vec<AliasingEffect>> | null {
  switch (terminals.kind) {
    case TerminalKind.Return:
    case TerminalKind.MaybeThrow:
      return terminals.effects;
    default:
      unreachable();
  }
}

export function getHandlerOfTerminal(terminal: Terminal): u32 | null {
  switch (terminal.kind) {
    case TerminalKind.MaybeThrow:
      return terminal.handler;
    default:
      unreachable();
  }
}

export function getLoweredFuncOfInstructionValue(instructionValue: InstructionValue): LoweredFunction {
  switch (instructionValue.kind) {
    case InstructionValueKind.ObjectMethod:
    case InstructionValueKind.FunctionExpression:
      return instructionValue.loweredFunc;
    default:
      unreachable();
  }
}

export function propertyLiteralEqPartialEq(self: PropertyLiteral, other: PropertyLiteral): boolean {
  return equalsPropertyLiteral(self, other);
}

export function withAlternateOfTerminal(terminal: Terminal, value: u32): Terminal {
  switch (terminal.kind) {
    case TerminalKind.If:
      return {
        kind: TerminalKind.If,
        test: terminal.test,
        consequent: terminal.consequent,
        alternate: value,
        fallthrough: terminal.fallthrough,
        id: terminal.id,
        loc: terminal.loc,
      };
    case TerminalKind.Branch:
      return {
        kind: TerminalKind.Branch,
        test: terminal.test,
        consequent: terminal.consequent,
        alternate: value,
        fallthrough: terminal.fallthrough,
        id: terminal.id,
        loc: terminal.loc,
      };
    default:
      unreachable();
  }
}

export function withBlockOfTerminal(terminal: Terminal, value: u32): Terminal {
  switch (terminal.kind) {
    case TerminalKind.Goto:
      return { kind: TerminalKind.Goto, block: value, variant: terminal.variant, id: terminal.id, loc: terminal.loc };
    case TerminalKind.Label:
      return { kind: TerminalKind.Label, block: value, fallthrough: terminal.fallthrough, id: terminal.id, loc: terminal.loc };
    case TerminalKind.Sequence:
      return { kind: TerminalKind.Sequence, block: value, fallthrough: terminal.fallthrough, id: terminal.id, loc: terminal.loc };
    case TerminalKind.Try:
      return {
        kind: TerminalKind.Try,
        block: value,
        handlerBinding: terminal.handlerBinding,
        handler: terminal.handler,
        handlerLoc: terminal.handlerLoc,
        handlerBodyLoc: terminal.handlerBodyLoc,
        fallthrough: terminal.fallthrough,
        id: terminal.id,
        loc: terminal.loc,
      };
    case TerminalKind.Scope:
      return {
        kind: TerminalKind.Scope,
        fallthrough: terminal.fallthrough,
        block: value,
        scope: terminal.scope,
        id: terminal.id,
        loc: terminal.loc,
      };
    case TerminalKind.PrunedScope:
      return {
        kind: TerminalKind.PrunedScope,
        fallthrough: terminal.fallthrough,
        block: value,
        scope: terminal.scope,
        id: terminal.id,
        loc: terminal.loc,
      };
    default:
      unreachable();
  }
}

export function withConsequentOfTerminal(terminal: Terminal, value: u32): Terminal {
  switch (terminal.kind) {
    case TerminalKind.If:
      return {
        kind: TerminalKind.If,
        test: terminal.test,
        consequent: value,
        alternate: terminal.alternate,
        fallthrough: terminal.fallthrough,
        id: terminal.id,
        loc: terminal.loc,
      };
    case TerminalKind.Branch:
      return {
        kind: TerminalKind.Branch,
        test: terminal.test,
        consequent: value,
        alternate: terminal.alternate,
        fallthrough: terminal.fallthrough,
        id: terminal.id,
        loc: terminal.loc,
      };
    default:
      unreachable();
  }
}

export function withConstantOfManualMemoDependencyRoot(
  manualMemoDependencyRoot: ManualMemoDependencyRoot,
  value: boolean,
): ManualMemoDependencyRoot {
  switch (manualMemoDependencyRoot.kind) {
    case ManualMemoDependencyRootKind.NamedLocal:
      return { kind: ManualMemoDependencyRootKind.NamedLocal, value: manualMemoDependencyRoot.value, constant: value };
    default:
      unreachable();
  }
}

export function withContinuationOfTerminal(terminal: Terminal, value: u32): Terminal {
  switch (terminal.kind) {
    case TerminalKind.MaybeThrow:
      return {
        kind: TerminalKind.MaybeThrow,
        continuation: value,
        handler: terminal.handler,
        id: terminal.id,
        loc: terminal.loc,
        effects: terminal.effects,
      };
    default:
      unreachable();
  }
}

export function withEffectsOfTerminal(terminals: Terminal, value: Pinned<Vec<AliasingEffect>> | null): Terminal {
  switch (terminals.kind) {
    case TerminalKind.Return:
      return {
        kind: TerminalKind.Return,
        value: terminals.value,
        returnVariant: terminals.returnVariant,
        id: terminals.id,
        loc: terminals.loc,
        effects: value,
      };
    case TerminalKind.MaybeThrow:
      return {
        kind: TerminalKind.MaybeThrow,
        continuation: terminals.continuation,
        handler: terminals.handler,
        id: terminals.id,
        loc: terminals.loc,
        effects: value,
      };
    default:
      unreachable();
  }
}

export function withFallthroughOfTerminal(terminal: Terminal, value: u32): Terminal {
  switch (terminal.kind) {
    case TerminalKind.If:
      return {
        kind: TerminalKind.If,
        test: terminal.test,
        consequent: terminal.consequent,
        alternate: terminal.alternate,
        fallthrough: value,
        id: terminal.id,
        loc: terminal.loc,
      };
    case TerminalKind.Branch:
      return {
        kind: TerminalKind.Branch,
        test: terminal.test,
        consequent: terminal.consequent,
        alternate: terminal.alternate,
        fallthrough: value,
        id: terminal.id,
        loc: terminal.loc,
      };
    case TerminalKind.Switch:
      return {
        kind: TerminalKind.Switch,
        test: terminal.test,
        cases: terminal.cases,
        fallthrough: value,
        id: terminal.id,
        loc: terminal.loc,
      };
    case TerminalKind.DoWhile:
      return {
        kind: TerminalKind.DoWhile,
        loopBlock: terminal.loopBlock,
        test: terminal.test,
        fallthrough: value,
        id: terminal.id,
        loc: terminal.loc,
      };
    case TerminalKind.While:
      return {
        kind: TerminalKind.While,
        test: terminal.test,
        loopBlock: terminal.loopBlock,
        fallthrough: value,
        id: terminal.id,
        loc: terminal.loc,
      };
    case TerminalKind.For:
      return {
        kind: TerminalKind.For,
        init: terminal.init,
        test: terminal.test,
        update: terminal.update,
        loopBlock: terminal.loopBlock,
        fallthrough: value,
        id: terminal.id,
        loc: terminal.loc,
      };
    case TerminalKind.ForOf:
      return {
        kind: TerminalKind.ForOf,
        init: terminal.init,
        test: terminal.test,
        loopBlock: terminal.loopBlock,
        fallthrough: value,
        id: terminal.id,
        loc: terminal.loc,
      };
    case TerminalKind.ForIn:
      return {
        kind: TerminalKind.ForIn,
        init: terminal.init,
        loopBlock: terminal.loopBlock,
        fallthrough: value,
        id: terminal.id,
        loc: terminal.loc,
      };
    case TerminalKind.Logical:
      return {
        kind: TerminalKind.Logical,
        operator: terminal.operator,
        test: terminal.test,
        fallthrough: value,
        id: terminal.id,
        loc: terminal.loc,
      };
    case TerminalKind.Ternary:
      return { kind: TerminalKind.Ternary, test: terminal.test, fallthrough: value, id: terminal.id, loc: terminal.loc };
    case TerminalKind.Optional:
      return {
        kind: TerminalKind.Optional,
        optional: terminal.optional,
        test: terminal.test,
        fallthrough: value,
        id: terminal.id,
        loc: terminal.loc,
      };
    case TerminalKind.Label:
      return { kind: TerminalKind.Label, block: terminal.block, fallthrough: value, id: terminal.id, loc: terminal.loc };
    case TerminalKind.Sequence:
      return { kind: TerminalKind.Sequence, block: terminal.block, fallthrough: value, id: terminal.id, loc: terminal.loc };
    case TerminalKind.Try:
      return {
        kind: TerminalKind.Try,
        block: terminal.block,
        handlerBinding: terminal.handlerBinding,
        handler: terminal.handler,
        handlerLoc: terminal.handlerLoc,
        handlerBodyLoc: terminal.handlerBodyLoc,
        fallthrough: value,
        id: terminal.id,
        loc: terminal.loc,
      };
    case TerminalKind.Scope:
      return {
        kind: TerminalKind.Scope,
        fallthrough: value,
        block: terminal.block,
        scope: terminal.scope,
        id: terminal.id,
        loc: terminal.loc,
      };
    case TerminalKind.PrunedScope:
      return {
        kind: TerminalKind.PrunedScope,
        fallthrough: value,
        block: terminal.block,
        scope: terminal.scope,
        id: terminal.id,
        loc: terminal.loc,
      };
    default:
      unreachable();
  }
}

export function withHandlerOfTerminal(terminal: Terminal, value: u32 | null): Terminal {
  switch (terminal.kind) {
    case TerminalKind.MaybeThrow:
      return {
        kind: TerminalKind.MaybeThrow,
        continuation: terminal.continuation,
        handler: value,
        id: terminal.id,
        loc: terminal.loc,
        effects: terminal.effects,
      };
    default:
      unreachable();
  }
}

export function withHandlerOfTerminal_2(terminal: Terminal, value: u32): Terminal {
  switch (terminal.kind) {
    case TerminalKind.Try:
      return {
        kind: TerminalKind.Try,
        block: terminal.block,
        handlerBinding: terminal.handlerBinding,
        handler: value,
        handlerLoc: terminal.handlerLoc,
        handlerBodyLoc: terminal.handlerBodyLoc,
        fallthrough: terminal.fallthrough,
        id: terminal.id,
        loc: terminal.loc,
      };
    default:
      unreachable();
  }
}

export function withHasInvalidDepsOfInstructionValue(instructionValue: InstructionValue, value: boolean): InstructionValue {
  switch (instructionValue.kind) {
    case InstructionValueKind.StartMemoize:
      return {
        kind: InstructionValueKind.StartMemoize,
        manualMemoId: instructionValue.manualMemoId,
        deps: instructionValue.deps,
        depsLoc: instructionValue.depsLoc,
        hasInvalidDeps: value,
        loc: instructionValue.loc,
      };
    default:
      unreachable();
  }
}

function withIdOfTerminal(terminal: Terminal, value: u32): Terminal {
  switch (terminal.kind) {
    case TerminalKind.Unsupported:
      return { kind: TerminalKind.Unsupported, id: value, loc: terminal.loc };
    case TerminalKind.Unreachable:
      return { kind: TerminalKind.Unreachable, id: value, loc: terminal.loc };
    case TerminalKind.Throw:
      return { kind: TerminalKind.Throw, value: terminal.value, id: value, loc: terminal.loc };
    case TerminalKind.Return:
      return {
        kind: TerminalKind.Return,
        value: terminal.value,
        returnVariant: terminal.returnVariant,
        id: value,
        loc: terminal.loc,
        effects: terminal.effects,
      };
    case TerminalKind.Goto:
      return { kind: TerminalKind.Goto, block: terminal.block, variant: terminal.variant, id: value, loc: terminal.loc };
    case TerminalKind.If:
      return {
        kind: TerminalKind.If,
        test: terminal.test,
        consequent: terminal.consequent,
        alternate: terminal.alternate,
        fallthrough: terminal.fallthrough,
        id: value,
        loc: terminal.loc,
      };
    case TerminalKind.Branch:
      return {
        kind: TerminalKind.Branch,
        test: terminal.test,
        consequent: terminal.consequent,
        alternate: terminal.alternate,
        fallthrough: terminal.fallthrough,
        id: value,
        loc: terminal.loc,
      };
    case TerminalKind.Switch:
      return {
        kind: TerminalKind.Switch,
        test: terminal.test,
        cases: terminal.cases,
        fallthrough: terminal.fallthrough,
        id: value,
        loc: terminal.loc,
      };
    case TerminalKind.DoWhile:
      return {
        kind: TerminalKind.DoWhile,
        loopBlock: terminal.loopBlock,
        test: terminal.test,
        fallthrough: terminal.fallthrough,
        id: value,
        loc: terminal.loc,
      };
    case TerminalKind.While:
      return {
        kind: TerminalKind.While,
        test: terminal.test,
        loopBlock: terminal.loopBlock,
        fallthrough: terminal.fallthrough,
        id: value,
        loc: terminal.loc,
      };
    case TerminalKind.For:
      return {
        kind: TerminalKind.For,
        init: terminal.init,
        test: terminal.test,
        update: terminal.update,
        loopBlock: terminal.loopBlock,
        fallthrough: terminal.fallthrough,
        id: value,
        loc: terminal.loc,
      };
    case TerminalKind.ForOf:
      return {
        kind: TerminalKind.ForOf,
        init: terminal.init,
        test: terminal.test,
        loopBlock: terminal.loopBlock,
        fallthrough: terminal.fallthrough,
        id: value,
        loc: terminal.loc,
      };
    case TerminalKind.ForIn:
      return {
        kind: TerminalKind.ForIn,
        init: terminal.init,
        loopBlock: terminal.loopBlock,
        fallthrough: terminal.fallthrough,
        id: value,
        loc: terminal.loc,
      };
    case TerminalKind.Logical:
      return {
        kind: TerminalKind.Logical,
        operator: terminal.operator,
        test: terminal.test,
        fallthrough: terminal.fallthrough,
        id: value,
        loc: terminal.loc,
      };
    case TerminalKind.Ternary:
      return { kind: TerminalKind.Ternary, test: terminal.test, fallthrough: terminal.fallthrough, id: value, loc: terminal.loc };
    case TerminalKind.Optional:
      return {
        kind: TerminalKind.Optional,
        optional: terminal.optional,
        test: terminal.test,
        fallthrough: terminal.fallthrough,
        id: value,
        loc: terminal.loc,
      };
    case TerminalKind.Label:
      return { kind: TerminalKind.Label, block: terminal.block, fallthrough: terminal.fallthrough, id: value, loc: terminal.loc };
    case TerminalKind.Sequence:
      return { kind: TerminalKind.Sequence, block: terminal.block, fallthrough: terminal.fallthrough, id: value, loc: terminal.loc };
    case TerminalKind.MaybeThrow:
      return {
        kind: TerminalKind.MaybeThrow,
        continuation: terminal.continuation,
        handler: terminal.handler,
        id: value,
        loc: terminal.loc,
        effects: terminal.effects,
      };
    case TerminalKind.Try:
      return {
        kind: TerminalKind.Try,
        block: terminal.block,
        handlerBinding: terminal.handlerBinding,
        handler: terminal.handler,
        handlerLoc: terminal.handlerLoc,
        handlerBodyLoc: terminal.handlerBodyLoc,
        fallthrough: terminal.fallthrough,
        id: value,
        loc: terminal.loc,
      };
    case TerminalKind.Scope:
      return {
        kind: TerminalKind.Scope,
        fallthrough: terminal.fallthrough,
        block: terminal.block,
        scope: terminal.scope,
        id: value,
        loc: terminal.loc,
      };
    case TerminalKind.PrunedScope:
      return {
        kind: TerminalKind.PrunedScope,
        fallthrough: terminal.fallthrough,
        block: terminal.block,
        scope: terminal.scope,
        id: value,
        loc: terminal.loc,
      };
  }
}

export function withInitOfTerminal(terminal: Terminal, value: u32): Terminal {
  switch (terminal.kind) {
    case TerminalKind.For:
      return {
        kind: TerminalKind.For,
        init: value,
        test: terminal.test,
        update: terminal.update,
        loopBlock: terminal.loopBlock,
        fallthrough: terminal.fallthrough,
        id: terminal.id,
        loc: terminal.loc,
      };
    case TerminalKind.ForOf:
      return {
        kind: TerminalKind.ForOf,
        init: value,
        test: terminal.test,
        loopBlock: terminal.loopBlock,
        fallthrough: terminal.fallthrough,
        id: terminal.id,
        loc: terminal.loc,
      };
    case TerminalKind.ForIn:
      return {
        kind: TerminalKind.ForIn,
        init: value,
        loopBlock: terminal.loopBlock,
        fallthrough: terminal.fallthrough,
        id: terminal.id,
        loc: terminal.loc,
      };
    default:
      unreachable();
  }
}

export function withLoopBlockOfTerminal(terminal: Terminal, value: u32): Terminal {
  switch (terminal.kind) {
    case TerminalKind.DoWhile:
      return {
        kind: TerminalKind.DoWhile,
        loopBlock: value,
        test: terminal.test,
        fallthrough: terminal.fallthrough,
        id: terminal.id,
        loc: terminal.loc,
      };
    case TerminalKind.While:
      return {
        kind: TerminalKind.While,
        test: terminal.test,
        loopBlock: value,
        fallthrough: terminal.fallthrough,
        id: terminal.id,
        loc: terminal.loc,
      };
    case TerminalKind.For:
      return {
        kind: TerminalKind.For,
        init: terminal.init,
        test: terminal.test,
        update: terminal.update,
        loopBlock: value,
        fallthrough: terminal.fallthrough,
        id: terminal.id,
        loc: terminal.loc,
      };
    case TerminalKind.ForOf:
      return {
        kind: TerminalKind.ForOf,
        init: terminal.init,
        test: terminal.test,
        loopBlock: value,
        fallthrough: terminal.fallthrough,
        id: terminal.id,
        loc: terminal.loc,
      };
    case TerminalKind.ForIn:
      return {
        kind: TerminalKind.ForIn,
        init: terminal.init,
        loopBlock: value,
        fallthrough: terminal.fallthrough,
        id: terminal.id,
        loc: terminal.loc,
      };
    default:
      unreachable();
  }
}

export function withLvalueOfInstructionValue(instructionValue: InstructionValue, value: LValuePattern): InstructionValue {
  switch (instructionValue.kind) {
    case InstructionValueKind.Destructure:
      return { kind: InstructionValueKind.Destructure, lvalue: value, value: instructionValue.value, loc: instructionValue.loc };
    default:
      unreachable();
  }
}

export function withPrunedOfInstructionValue(instructionValue: InstructionValue, value: boolean): InstructionValue {
  switch (instructionValue.kind) {
    case InstructionValueKind.FinishMemoize:
      return {
        kind: InstructionValueKind.FinishMemoize,
        manualMemoId: instructionValue.manualMemoId,
        decl: instructionValue.decl,
        pruned: value,
        loc: instructionValue.loc,
      };
    default:
      unreachable();
  }
}

export function withTestOfTerminal(terminal: Terminal, value: u32): Terminal {
  switch (terminal.kind) {
    case TerminalKind.DoWhile:
      return {
        kind: TerminalKind.DoWhile,
        loopBlock: terminal.loopBlock,
        test: value,
        fallthrough: terminal.fallthrough,
        id: terminal.id,
        loc: terminal.loc,
      };
    case TerminalKind.While:
      return {
        kind: TerminalKind.While,
        test: value,
        loopBlock: terminal.loopBlock,
        fallthrough: terminal.fallthrough,
        id: terminal.id,
        loc: terminal.loc,
      };
    case TerminalKind.For:
      return {
        kind: TerminalKind.For,
        init: terminal.init,
        test: value,
        update: terminal.update,
        loopBlock: terminal.loopBlock,
        fallthrough: terminal.fallthrough,
        id: terminal.id,
        loc: terminal.loc,
      };
    case TerminalKind.ForOf:
      return {
        kind: TerminalKind.ForOf,
        init: terminal.init,
        test: value,
        loopBlock: terminal.loopBlock,
        fallthrough: terminal.fallthrough,
        id: terminal.id,
        loc: terminal.loc,
      };
    case TerminalKind.Logical:
      return {
        kind: TerminalKind.Logical,
        operator: terminal.operator,
        test: value,
        fallthrough: terminal.fallthrough,
        id: terminal.id,
        loc: terminal.loc,
      };
    case TerminalKind.Ternary:
      return { kind: TerminalKind.Ternary, test: value, fallthrough: terminal.fallthrough, id: terminal.id, loc: terminal.loc };
    case TerminalKind.Optional:
      return {
        kind: TerminalKind.Optional,
        optional: terminal.optional,
        test: value,
        fallthrough: terminal.fallthrough,
        id: terminal.id,
        loc: terminal.loc,
      };
    default:
      unreachable();
  }
}

export function withUpdateOfTerminal(terminal: Terminal, value: u32 | null): Terminal {
  switch (terminal.kind) {
    case TerminalKind.For:
      return {
        kind: TerminalKind.For,
        init: terminal.init,
        test: terminal.test,
        update: value,
        loopBlock: terminal.loopBlock,
        fallthrough: terminal.fallthrough,
        id: terminal.id,
        loc: terminal.loc,
      };
    default:
      unreachable();
  }
}

export function blockIdCmp(self: BlockId, other: BlockId): int {
  return orderOf(self, other);
}

export function blockIdFmt(self: BlockId, f: Formatter): true | null {
  "use inline";
  f.add(`BlockId(${String(self)})`);
  return true;
}

export type BlockId = u32;

export function identifierIdCmp(self: IdentifierId, other: IdentifierId): int {
  return orderOf(self, other);
}

export function identifierIdHash(self: IdentifierId, state: Pinned<FxHasher>): void {
  state.writeU32(self);
}

export type IdentifierId = u32;

/** Index into the flat instruction table on HirFunction. */
export type InstructionId = u32;

export function evaluationOrderCmp(self: EvaluationOrder, other: EvaluationOrder): int {
  return orderOf(self, other);
}

export function evaluationOrderFmt(self: EvaluationOrder, f: Formatter): true | null {
  "use inline";
  f.add(`EvaluationOrder(${String(self)})`);
  return true;
}

/**
 * Evaluation order assigned to instructions and terminals during numbering.
 * This was previously called InstructionId in the TypeScript compiler.
 */
export type EvaluationOrder = u32;

export type DeclarationId = u32;

export function scopeIdFmt(self: ScopeId, f: Formatter): true | null {
  "use inline";
  f.add(`ScopeId(${String(self)})`);
  return true;
}

export type ScopeId = u32;

export type TypeId = u32;

export type FunctionId = u32;

export type MutableRangeId = u32;

/**
 * Wrapper around f64 that stores raw bytes for deterministic equality and hashing.
 * This allows use in HashMap keys and ensures NaN == NaN (bitwise comparison).
 */
export type FloatValue = u64;

export function newFloatValue(value: number): FloatValue {
  return bitsOf(value);
}

export function floatValueValue(self: FloatValue): number {
  return floatOf(self);
}

function floatValueEq(self: FloatValue, other: FloatValue): boolean {
  return self === other;
}

export function floatValueFmt(self: FloatValue, f: Formatter): true | null {
  // `String(n)`
  return double(floatValueValue(self)).fmt(f);
}

/** A function lowered to HIR form */
export class HirFunction implements Value {
  constructor(
    readonly loc: SourceLocation | null,
    public id: Bytes | null,
    readonly nameHint: Bytes | null,
    readonly fnType: ReactFunctionType,
    readonly params: Inline<Pinned<Vec<ParamPattern>>>,
    readonly returns: Inline<Pinned<Place>>,
    readonly context: Inline<Pinned<Records<Place>>>,
    readonly body: Inline<Pinned<HIR>>,
    readonly instructions: Inline<Pinned<Vec<Pinned<Instruction>>>>,
    readonly generator: boolean,
    readonly isAsync: boolean,
    readonly directives: Inline<Pinned<Vec<Bytes>>>,
    public aliasingEffects: Pinned<Vec<AliasingEffect>> | null,
  ) {}

  moved(): HirFunction {
    return new HirFunction(
      this.loc,
      this.id,
      this.nameHint,
      this.fnType,
      this.params.moved(),
      this.returns.moved(),
      this.context.moved(),
      this.body.moved(),
      this.instructions.moved(),
      this.generator,
      this.isAsync,
      this.directives.moved(),
      this.aliasingEffects,
    );
  }

  clone(this: Pinned<HirFunction>): HirFunction {
    const aliasingEffects = this.aliasingEffects;
    return new HirFunction(
      this.loc,
      this.id,
      this.nameHint,
      this.fnType,
      vecOf(this.params.all().map(x => cloneParamPattern(x))),
      this.returns.clone(),
      recordsOver(recordsMade(this.context.length, i => pinned(this.context.room[i].clone()))),
      this.body.clone(),
      vecOf(this.instructions.all().map(x => pinned(x.clone()))),
      this.generator,
      this.isAsync,
      this.directives.clone(),
      aliasingEffects !== null ? vecOf(aliasingEffects.all().map(x => cloneAliasingEffect(x))) : null,
    );
  }
}

export const enum ReactFunctionType {
  Component,
  Hook,
  Other,
}

export const enum ParamPatternKind {
  Place,
  Spread,
}
export type ParamPattern =
  | { readonly kind: ParamPatternKind.Place; readonly value: Pinned<Place> }
  | { readonly kind: ParamPatternKind.Spread; readonly value: Pinned<SpreadPattern> };

/** The parameter's binding, whether or not it is a rest parameter. */
export function paramPatternPlace(self: ParamPattern): Pinned<Place> {
  "use inline";
  if (self.kind === ParamPatternKind.Place) return self.value;
  return self.value.place;
}

export function paramPatternPlaceMut(self: Ref<ParamPattern>): Pinned<Place> {
  "use inline";
  const x = self.value;
  if (x.kind === ParamPatternKind.Place) return x.value;
  return x.value.place;
}

/** The HIR control-flow graph */
export class HIR implements Value {
  constructor(
    readonly entry: BlockId,
    readonly blocks: Inline<Pinned<IdMap<BlockId, Pinned<BasicBlock>>>>,
  ) {}

  moved(): HIR {
    return new HIR(this.entry, this.blocks.moved());
  }

  clone(this: Pinned<HIR>): HIR {
    return new HIR(this.entry, idMapDuplicate_BlockIdBasicBlock(this.blocks));
  }
}

/** Block kinds */
export const enum BlockKind {
  Block,
  Value,
  Loop,
  Sequence,
  Catch,
}

/** A basic block in the CFG */
export class BasicBlock implements Value {
  constructor(
    public kind: BlockKind,
    public id: BlockId,
    readonly instructions: Inline<Pinned<Vec<InstructionId>>>,
    public terminal: Terminal,
    readonly preds: Inline<Pinned<IdMap<BlockId, true>>>,
    readonly phis: Inline<Pinned<Records<Phi>>>,
  ) {}

  swapWith(this: Pinned<BasicBlock>, other: Pinned<BasicBlock>): void {
    const old = this.moved();
    this.become(other);
    other.become(old);
  }

  moved(): BasicBlock {
    return new BasicBlock(this.kind, this.id, this.instructions.moved(), this.terminal, this.preds.moved(), this.phis.moved());
  }

  become(this: Pinned<BasicBlock>, other: BasicBlock): void {
    this.kind = other.kind;
    this.id = other.id;
    this.instructions.become(other.instructions);
    this.terminal = other.terminal;
    this.preds.become(other.preds);
    this.phis.become(other.phis);
  }

  clone(this: Pinned<BasicBlock>): BasicBlock {
    return new BasicBlock(
      this.kind,
      this.id,
      this.instructions.clone(),
      cloneTerminal(this.terminal),
      indexSetClone(this.preds),
      recordsOver(recordsMade(this.phis.length, i => pinned(this.phis.room[i].clone()))),
    );
  }
}

/** Phi node for SSA */
export class Phi implements Value {
  constructor(
    readonly place: Inline<Pinned<Place>>,
    readonly operands: Inline<Pinned<IdMap<BlockId, Pinned<Place>, Records<Place>>>>,
  ) {}

  moved(): Phi {
    return new Phi(this.place.moved(), this.operands.moved());
  }

  become(this: Pinned<Phi>, other: Phi): void {
    this.place.become(other.place);
    this.operands.become(other.operands);
  }

  clone(this: Pinned<Phi>): Phi {
    return new Phi(this.place.clone(), idMapDuplicate_BlockIdHirPlace(this.operands));
  }
}

export const enum TerminalKind {
  Unsupported,
  Unreachable,
  Throw,
  Return,
  Goto,
  If,
  Branch,
  Switch,
  DoWhile,
  While,
  For,
  ForOf,
  ForIn,
  Logical,
  Ternary,
  Optional,
  Label,
  Sequence,
  MaybeThrow,
  Try,
  Scope,
  PrunedScope,
}
export type Terminal =
  | { readonly kind: TerminalKind.Unsupported; readonly id: EvaluationOrder; readonly loc: SourceLocation | null }
  | { readonly kind: TerminalKind.Unreachable; readonly id: EvaluationOrder; readonly loc: SourceLocation | null }
  | { readonly kind: TerminalKind.Throw; readonly value: Pinned<Place>; readonly id: EvaluationOrder; readonly loc: SourceLocation | null }
  | {
      readonly kind: TerminalKind.Return;
      readonly value: Pinned<Place>;
      readonly returnVariant: ReturnVariant;
      readonly id: EvaluationOrder;
      readonly loc: SourceLocation | null;
      readonly effects: Pinned<Vec<AliasingEffect>> | null;
    }
  | {
      readonly kind: TerminalKind.Goto;
      readonly block: BlockId;
      readonly variant: GotoVariant;
      readonly id: EvaluationOrder;
      readonly loc: SourceLocation | null;
    }
  | {
      readonly kind: TerminalKind.If;
      readonly test: Pinned<Place>;
      readonly consequent: BlockId;
      readonly alternate: BlockId;
      readonly fallthrough: BlockId;
      readonly id: EvaluationOrder;
      readonly loc: SourceLocation | null;
    }
  | {
      readonly kind: TerminalKind.Branch;
      readonly test: Pinned<Place>;
      readonly consequent: BlockId;
      readonly alternate: BlockId;
      readonly fallthrough: BlockId;
      readonly id: EvaluationOrder;
      readonly loc: SourceLocation | null;
    }
  | {
      readonly kind: TerminalKind.Switch;
      readonly test: Pinned<Place>;
      readonly cases: Pinned<Records<Case>>;
      readonly fallthrough: BlockId;
      readonly id: EvaluationOrder;
      readonly loc: SourceLocation | null;
    }
  | {
      readonly kind: TerminalKind.DoWhile;
      readonly loopBlock: BlockId;
      readonly test: BlockId;
      readonly fallthrough: BlockId;
      readonly id: EvaluationOrder;
      readonly loc: SourceLocation | null;
    }
  | {
      readonly kind: TerminalKind.While;
      readonly test: BlockId;
      readonly loopBlock: BlockId;
      readonly fallthrough: BlockId;
      readonly id: EvaluationOrder;
      readonly loc: SourceLocation | null;
    }
  | {
      readonly kind: TerminalKind.For;
      readonly init: BlockId;
      readonly test: BlockId;
      readonly update: BlockId | null;
      readonly loopBlock: BlockId;
      readonly fallthrough: BlockId;
      readonly id: EvaluationOrder;
      readonly loc: SourceLocation | null;
    }
  | {
      readonly kind: TerminalKind.ForOf;
      readonly init: BlockId;
      readonly test: BlockId;
      readonly loopBlock: BlockId;
      readonly fallthrough: BlockId;
      readonly id: EvaluationOrder;
      readonly loc: SourceLocation | null;
    }
  | {
      readonly kind: TerminalKind.ForIn;
      readonly init: BlockId;
      readonly loopBlock: BlockId;
      readonly fallthrough: BlockId;
      readonly id: EvaluationOrder;
      readonly loc: SourceLocation | null;
    }
  | {
      readonly kind: TerminalKind.Logical;
      readonly operator: LogicalOperator;
      readonly test: BlockId;
      readonly fallthrough: BlockId;
      readonly id: EvaluationOrder;
      readonly loc: SourceLocation | null;
    }
  | {
      readonly kind: TerminalKind.Ternary;
      readonly test: BlockId;
      readonly fallthrough: BlockId;
      readonly id: EvaluationOrder;
      readonly loc: SourceLocation | null;
    }
  | {
      readonly kind: TerminalKind.Optional;
      readonly optional: boolean;
      readonly test: BlockId;
      readonly fallthrough: BlockId;
      readonly id: EvaluationOrder;
      readonly loc: SourceLocation | null;
    }
  | {
      readonly kind: TerminalKind.Label;
      readonly block: BlockId;
      readonly fallthrough: BlockId;
      readonly id: EvaluationOrder;
      readonly loc: SourceLocation | null;
    }
  | {
      readonly kind: TerminalKind.Sequence;
      readonly block: BlockId;
      readonly fallthrough: BlockId;
      readonly id: EvaluationOrder;
      readonly loc: SourceLocation | null;
    }
  | {
      readonly kind: TerminalKind.MaybeThrow;
      readonly continuation: BlockId;
      readonly handler: BlockId | null;
      readonly id: EvaluationOrder;
      readonly loc: SourceLocation | null;
      readonly effects: Pinned<Vec<AliasingEffect>> | null;
    }
  | {
      readonly kind: TerminalKind.Try;
      readonly block: BlockId;
      readonly handlerBinding: Pinned<Place> | null;
      readonly handler: BlockId;
      readonly handlerLoc: SourceLocation | null;
      readonly handlerBodyLoc: SourceLocation | null;
      readonly fallthrough: BlockId;
      readonly id: EvaluationOrder;
      readonly loc: SourceLocation | null;
    }
  | {
      readonly kind: TerminalKind.Scope;
      readonly fallthrough: BlockId;
      readonly block: BlockId;
      readonly scope: ScopeId;
      readonly id: EvaluationOrder;
      readonly loc: SourceLocation | null;
    }
  | {
      readonly kind: TerminalKind.PrunedScope;
      readonly fallthrough: BlockId;
      readonly block: BlockId;
      readonly scope: ScopeId;
      readonly id: EvaluationOrder;
      readonly loc: SourceLocation | null;
    };

/** Get the evaluation order of this terminal */
export function terminalEvaluationOrder(self: Terminal): EvaluationOrder {
  switch (self.kind) {
    case TerminalKind.Unsupported:
      return self.id;
    case TerminalKind.Unreachable:
      return self.id;
    case TerminalKind.Throw:
      return self.id;
    case TerminalKind.Return:
      return self.id;
    case TerminalKind.Goto:
      return self.id;
    case TerminalKind.If:
      return self.id;
    case TerminalKind.Branch:
      return self.id;
    case TerminalKind.Switch:
      return self.id;
    case TerminalKind.DoWhile:
      return self.id;
    case TerminalKind.While:
      return self.id;
    case TerminalKind.For:
      return self.id;
    case TerminalKind.ForOf:
      return self.id;
    case TerminalKind.ForIn:
      return self.id;
    case TerminalKind.Logical:
      return self.id;
    case TerminalKind.Ternary:
      return self.id;
    case TerminalKind.Optional:
      return self.id;
    case TerminalKind.Label:
      return self.id;
    case TerminalKind.Sequence:
      return self.id;
    case TerminalKind.MaybeThrow:
      return self.id;
    case TerminalKind.Try:
      return self.id;
    case TerminalKind.Scope:
      return self.id;
    case TerminalKind.PrunedScope:
      return self.id;
  }
}

/** Get the source location of this terminal */
export function terminalLoc(self: Terminal): SourceLocation | null {
  switch (self.kind) {
    case TerminalKind.Unsupported:
      return self.loc;
    case TerminalKind.Unreachable:
      return self.loc;
    case TerminalKind.Throw:
      return self.loc;
    case TerminalKind.Return:
      return self.loc;
    case TerminalKind.Goto:
      return self.loc;
    case TerminalKind.If:
      return self.loc;
    case TerminalKind.Branch:
      return self.loc;
    case TerminalKind.Switch:
      return self.loc;
    case TerminalKind.DoWhile:
      return self.loc;
    case TerminalKind.While:
      return self.loc;
    case TerminalKind.For:
      return self.loc;
    case TerminalKind.ForOf:
      return self.loc;
    case TerminalKind.ForIn:
      return self.loc;
    case TerminalKind.Logical:
      return self.loc;
    case TerminalKind.Ternary:
      return self.loc;
    case TerminalKind.Optional:
      return self.loc;
    case TerminalKind.Label:
      return self.loc;
    case TerminalKind.Sequence:
      return self.loc;
    case TerminalKind.MaybeThrow:
      return self.loc;
    case TerminalKind.Try:
      return self.loc;
    case TerminalKind.Scope:
      return self.loc;
    case TerminalKind.PrunedScope:
      return self.loc;
  }
}

/** Set the evaluation order of this terminal */
export function terminalSetEvaluationOrder(self: Ref<Terminal>, newId: EvaluationOrder): void {
  const x = self.value;
  switch (x.kind) {
    case TerminalKind.Unsupported: {
      let id: u32 = x.id;
      id = newId;
      self.value = withIdOfTerminal(self.value, id);
      return;
    }
    case TerminalKind.Unreachable: {
      let id: u32 = x.id;
      id = newId;
      self.value = withIdOfTerminal(self.value, id);
      return;
    }
    case TerminalKind.Throw: {
      let id: u32 = x.id;
      id = newId;
      self.value = withIdOfTerminal(self.value, id);
      return;
    }
    case TerminalKind.Return: {
      let id: u32 = x.id;
      id = newId;
      self.value = withIdOfTerminal(self.value, id);
      return;
    }
    case TerminalKind.Goto: {
      let id: u32 = x.id;
      id = newId;
      self.value = withIdOfTerminal(self.value, id);
      return;
    }
    case TerminalKind.If: {
      let id: u32 = x.id;
      id = newId;
      self.value = withIdOfTerminal(self.value, id);
      return;
    }
    case TerminalKind.Branch: {
      let id: u32 = x.id;
      id = newId;
      self.value = withIdOfTerminal(self.value, id);
      return;
    }
    case TerminalKind.Switch: {
      let id: u32 = x.id;
      id = newId;
      self.value = withIdOfTerminal(self.value, id);
      return;
    }
    case TerminalKind.DoWhile: {
      let id: u32 = x.id;
      id = newId;
      self.value = withIdOfTerminal(self.value, id);
      return;
    }
    case TerminalKind.While: {
      let id: u32 = x.id;
      id = newId;
      self.value = withIdOfTerminal(self.value, id);
      return;
    }
    case TerminalKind.For: {
      let id: u32 = x.id;
      id = newId;
      self.value = withIdOfTerminal(self.value, id);
      return;
    }
    case TerminalKind.ForOf: {
      let id: u32 = x.id;
      id = newId;
      self.value = withIdOfTerminal(self.value, id);
      return;
    }
    case TerminalKind.ForIn: {
      let id: u32 = x.id;
      id = newId;
      self.value = withIdOfTerminal(self.value, id);
      return;
    }
    case TerminalKind.Logical: {
      let id: u32 = x.id;
      id = newId;
      self.value = withIdOfTerminal(self.value, id);
      return;
    }
    case TerminalKind.Ternary: {
      let id: u32 = x.id;
      id = newId;
      self.value = withIdOfTerminal(self.value, id);
      return;
    }
    case TerminalKind.Optional: {
      let id: u32 = x.id;
      id = newId;
      self.value = withIdOfTerminal(self.value, id);
      return;
    }
    case TerminalKind.Label: {
      let id: u32 = x.id;
      id = newId;
      self.value = withIdOfTerminal(self.value, id);
      return;
    }
    case TerminalKind.Sequence: {
      let id: u32 = x.id;
      id = newId;
      self.value = withIdOfTerminal(self.value, id);
      return;
    }
    case TerminalKind.MaybeThrow: {
      let id: u32 = x.id;
      id = newId;
      self.value = withIdOfTerminal(self.value, id);
      return;
    }
    case TerminalKind.Try: {
      let id: u32 = x.id;
      id = newId;
      self.value = withIdOfTerminal(self.value, id);
      return;
    }
    case TerminalKind.Scope: {
      let id: u32 = x.id;
      id = newId;
      self.value = withIdOfTerminal(self.value, id);
      return;
    }
    case TerminalKind.PrunedScope: {
      let id: u32 = x.id;
      id = newId;
      self.value = withIdOfTerminal(self.value, id);
      return;
    }
  }
}

export const enum ReturnVariant {
  Void,
  Implicit,
  Explicit,
}

export const enum GotoVariant {
  Break,
  Continue,
  Try,
}

export class Case implements Value {
  constructor(
    public test: Pinned<Place> | null,
    public block: BlockId,
    public loc: SourceLocation | null,
  ) {}

  moved(): Case {
    return new Case(this.test, this.block, this.loc);
  }

  become(this: Pinned<Case>, other: Case): void {
    this.test = other.test;
    this.block = other.block;
    this.loc = other.loc;
  }

  clone(this: Pinned<Case>): Case {
    const test = this.test;
    return new Case(test !== null ? test.clone() : null, this.block, this.loc);
  }
}

export const enum LogicalOperator {
  And,
  Or,
  NullishCoalescing,
}

export class Instruction implements Value {
  constructor(
    public id: EvaluationOrder,
    readonly lvalue: Inline<Pinned<Place>>,
    public value: InstructionValue,
    public loc: SourceLocation | null,
    public effects: Pinned<Vec<AliasingEffect>> | null,
  ) {}

  clone(this: Pinned<Instruction>): Instruction {
    const effects = this.effects;
    return new Instruction(
      this.id,
      this.lvalue.clone(),
      cloneInstructionValue(this.value),
      this.loc,
      effects !== null ? vecOf(effects.all().map(x => cloneAliasingEffect(x))) : null,
    );
  }
}

export function instructionKindFmt(self: InstructionKind, f: Formatter): true | null {
  "use inline";
  f.add("Const Let Reassign Catch HoistedConst HoistedLet HoistedFunction Function".slice(FMT_TABLE_11[self]).split(" ")[0]);
  return true;
}

export const enum InstructionKind {
  Const,
  Let,
  Reassign,
  Catch,
  HoistedConst,
  HoistedLet,
  HoistedFunction,
  Function,
}

/** Corresponds to TS `convertHoistedLValueKind` — returns None for non-hoisted kinds. */
export function instructionKindUnhoisted(self: InstructionKind): InstructionKind | null {
  "use inline";
  switch (self) {
    case InstructionKind.HoistedLet:
      return InstructionKind.Let;
    case InstructionKind.HoistedConst:
      return InstructionKind.Const;
    case InstructionKind.HoistedFunction:
      return InstructionKind.Function;
    default:
      return null;
  }
}

export class LValue implements Value {
  constructor(
    readonly place: Inline<Pinned<Place>>,
    public kind: InstructionKind,
  ) {}

  clone(this: Pinned<LValue>): LValue {
    return new LValue(this.place.clone(), this.kind);
  }
}

export class LValuePattern implements Value {
  constructor(
    readonly pattern: Pattern,
    readonly kind: InstructionKind,
  ) {}

  withKind(value: InstructionKind): LValuePattern {
    "use inline";
    return new LValuePattern(this.pattern, value);
  }

  withPattern(value: Pattern): LValuePattern {
    "use inline";
    return new LValuePattern(value, this.kind);
  }

  clone(): LValuePattern {
    return new LValuePattern(clonePattern(this.pattern), this.kind);
  }
}

export const enum PatternKind {
  Array,
  Object,
}
export type Pattern =
  | { readonly kind: PatternKind.Array; readonly value: Pinned<ArrayPattern> }
  | { readonly kind: PatternKind.Object; readonly value: Pinned<ObjectPattern> };

export const enum InstructionValueKind {
  LoadLocal,
  LoadContext,
  DeclareLocal,
  DeclareContext,
  StoreLocal,
  StoreContext,
  Destructure,
  Primitive,
  JSXText,
  BinaryExpression,
  NewExpression,
  CallExpression,
  MethodCall,
  UnaryExpression,
  TypeCastExpression,
  JsxExpression,
  ObjectExpression,
  ObjectMethod,
  ArrayExpression,
  JsxFragment,
  RegExpLiteral,
  MetaProperty,
  PropertyStore,
  PropertyLoad,
  PropertyDelete,
  ComputedStore,
  ComputedLoad,
  ComputedDelete,
  LoadGlobal,
  StoreGlobal,
  FunctionExpression,
  TaggedTemplateExpression,
  TemplateLiteral,
  Await,
  GetIterator,
  IteratorNext,
  NextPropertyOf,
  PrefixUpdate,
  PostfixUpdate,
  Debugger,
  StartMemoize,
  FinishMemoize,
  UnsupportedNode,
}
export type InstructionValue =
  | { readonly kind: InstructionValueKind.LoadLocal; readonly place: Pinned<Place>; readonly loc: SourceLocation | null }
  | { readonly kind: InstructionValueKind.LoadContext; readonly place: Pinned<Place>; readonly loc: SourceLocation | null }
  | { readonly kind: InstructionValueKind.DeclareLocal; readonly lvalue: Pinned<LValue>; readonly loc: SourceLocation | null }
  | { readonly kind: InstructionValueKind.DeclareContext; readonly lvalue: Pinned<LValue>; readonly loc: SourceLocation | null }
  | {
      readonly kind: InstructionValueKind.StoreLocal;
      readonly lvalue: Pinned<LValue>;
      readonly value: Pinned<Place>;
      readonly typeAnnotation: Bytes | null;
      readonly loc: SourceLocation | null;
    }
  | {
      readonly kind: InstructionValueKind.StoreContext;
      readonly lvalue: Pinned<LValue>;
      readonly value: Pinned<Place>;
      readonly loc: SourceLocation | null;
    }
  | {
      readonly kind: InstructionValueKind.Destructure;
      readonly lvalue: LValuePattern;
      readonly value: Pinned<Place>;
      readonly loc: SourceLocation | null;
    }
  | { readonly kind: InstructionValueKind.Primitive; readonly value: PrimitiveValue; readonly loc: SourceLocation | null }
  | { readonly kind: InstructionValueKind.JSXText; readonly value: Bytes; readonly loc: SourceLocation | null }
  | {
      readonly kind: InstructionValueKind.BinaryExpression;
      readonly operator: BinaryOperator;
      readonly left: Pinned<Place>;
      readonly right: Pinned<Place>;
      readonly loc: SourceLocation | null;
    }
  | {
      readonly kind: InstructionValueKind.NewExpression;
      readonly callee: Pinned<Place>;
      readonly args: Pinned<Vec<PlaceOrSpread>>;
      readonly loc: SourceLocation | null;
    }
  | {
      readonly kind: InstructionValueKind.CallExpression;
      readonly callee: Pinned<Place>;
      readonly args: Pinned<Vec<PlaceOrSpread>>;
      readonly bunKind: CallKind;
      readonly loc: SourceLocation | null;
    }
  | {
      readonly kind: InstructionValueKind.MethodCall;
      readonly receiver: Pinned<Place>;
      readonly property: Pinned<Place>;
      readonly args: Pinned<Vec<PlaceOrSpread>>;
      readonly loc: SourceLocation | null;
    }
  | {
      readonly kind: InstructionValueKind.UnaryExpression;
      readonly operator: UnaryOperator;
      readonly value: Pinned<Place>;
      readonly bunFlags: UnaryFlags;
      readonly loc: SourceLocation | null;
    }
  | { readonly kind: InstructionValueKind.TypeCastExpression; readonly value: Pinned<Place>; readonly loc: SourceLocation | null }
  | {
      readonly kind: InstructionValueKind.JsxExpression;
      readonly tag: JsxTag;
      readonly props: Pinned<Vec<JsxAttribute>>;
      readonly children: Pinned<Records<Place>> | null;
      readonly loc: SourceLocation | null;
      readonly openingLoc: SourceLocation | null;
      readonly closingLoc: SourceLocation | null;
    }
  | {
      readonly kind: InstructionValueKind.ObjectExpression;
      readonly properties: Pinned<Vec<ObjectPropertyOrSpread>>;
      readonly loc: SourceLocation | null;
    }
  | { readonly kind: InstructionValueKind.ObjectMethod; readonly loc: SourceLocation | null; readonly loweredFunc: LoweredFunction }
  | {
      readonly kind: InstructionValueKind.ArrayExpression;
      readonly elements: Pinned<Vec<ArrayElement>>;
      readonly loc: SourceLocation | null;
    }
  | { readonly kind: InstructionValueKind.JsxFragment; readonly children: Pinned<Records<Place>>; readonly loc: SourceLocation | null }
  | {
      readonly kind: InstructionValueKind.RegExpLiteral;
      readonly pattern: Bytes;
      readonly flags: Bytes;
      readonly loc: SourceLocation | null;
    }
  | {
      readonly kind: InstructionValueKind.MetaProperty;
      readonly meta: string;
      readonly property: string;
      readonly loc: SourceLocation | null;
    }
  | {
      readonly kind: InstructionValueKind.PropertyStore;
      readonly object: Pinned<Place>;
      readonly property: PropertyLiteral;
      readonly value: Pinned<Place>;
      readonly loc: SourceLocation | null;
    }
  | {
      readonly kind: InstructionValueKind.PropertyLoad;
      readonly object: Pinned<Place>;
      readonly property: PropertyLiteral;
      readonly loc: SourceLocation | null;
    }
  | {
      readonly kind: InstructionValueKind.PropertyDelete;
      readonly object: Pinned<Place>;
      readonly property: PropertyLiteral;
      readonly loc: SourceLocation | null;
    }
  | {
      readonly kind: InstructionValueKind.ComputedStore;
      readonly object: Pinned<Place>;
      readonly property: Pinned<Place>;
      readonly value: Pinned<Place>;
      readonly loc: SourceLocation | null;
    }
  | {
      readonly kind: InstructionValueKind.ComputedLoad;
      readonly object: Pinned<Place>;
      readonly property: Pinned<Place>;
      readonly loc: SourceLocation | null;
    }
  | {
      readonly kind: InstructionValueKind.ComputedDelete;
      readonly object: Pinned<Place>;
      readonly property: Pinned<Place>;
      readonly loc: SourceLocation | null;
    }
  | { readonly kind: InstructionValueKind.LoadGlobal; readonly binding: NonLocalBinding; readonly loc: SourceLocation | null }
  | {
      readonly kind: InstructionValueKind.StoreGlobal;
      readonly name: Bytes;
      readonly ref_: AstRef;
      readonly value: Pinned<Place>;
      readonly loc: SourceLocation | null;
    }
  | {
      readonly kind: InstructionValueKind.FunctionExpression;
      readonly name: Bytes | null;
      readonly nameHint: Bytes | null;
      readonly loweredFunc: LoweredFunction;
      readonly exprType: FunctionExpressionType;
      readonly loc: SourceLocation | null;
    }
  | {
      readonly kind: InstructionValueKind.TaggedTemplateExpression;
      readonly tag: Pinned<Place>;
      readonly value: TemplateQuasi;
      readonly bunKind: CallKind;
      readonly loc: SourceLocation | null;
    }
  | {
      readonly kind: InstructionValueKind.TemplateLiteral;
      readonly subexprs: Pinned<Records<Place>>;
      readonly quasis: Pinned<Vec<TemplateQuasi>>;
      readonly loc: SourceLocation | null;
    }
  | { readonly kind: InstructionValueKind.Await; readonly value: Pinned<Place>; readonly loc: SourceLocation | null }
  | { readonly kind: InstructionValueKind.GetIterator; readonly collection: Pinned<Place>; readonly loc: SourceLocation | null }
  | {
      readonly kind: InstructionValueKind.IteratorNext;
      readonly iterator: Pinned<Place>;
      readonly collection: Pinned<Place>;
      readonly loc: SourceLocation | null;
    }
  | { readonly kind: InstructionValueKind.NextPropertyOf; readonly value: Pinned<Place>; readonly loc: SourceLocation | null }
  | {
      readonly kind: InstructionValueKind.PrefixUpdate;
      readonly lvalue: Pinned<Place>;
      readonly operation: UpdateOperator;
      readonly value: Pinned<Place>;
      readonly loc: SourceLocation | null;
    }
  | {
      readonly kind: InstructionValueKind.PostfixUpdate;
      readonly lvalue: Pinned<Place>;
      readonly operation: UpdateOperator;
      readonly value: Pinned<Place>;
      readonly loc: SourceLocation | null;
    }
  | { readonly kind: InstructionValueKind.Debugger; readonly loc: SourceLocation | null }
  | {
      readonly kind: InstructionValueKind.StartMemoize;
      readonly manualMemoId: u32;
      readonly deps: Pinned<Records<ManualMemoDependency>> | null;
      readonly depsLoc: SourceLocation | null | undefined;
      readonly hasInvalidDeps: boolean;
      readonly loc: SourceLocation | null;
    }
  | {
      readonly kind: InstructionValueKind.FinishMemoize;
      readonly manualMemoId: u32;
      readonly decl: Pinned<Place>;
      readonly pruned: boolean;
      readonly loc: SourceLocation | null;
    }
  | { readonly kind: InstructionValueKind.UnsupportedNode; readonly nodeType: string | null; readonly loc: SourceLocation | null };

export function instructionValueLoc(self: InstructionValue): SourceLocation | null {
  switch (self.kind) {
    case InstructionValueKind.LoadLocal:
      return self.loc;
    case InstructionValueKind.LoadContext:
      return self.loc;
    case InstructionValueKind.DeclareLocal:
      return self.loc;
    case InstructionValueKind.DeclareContext:
      return self.loc;
    case InstructionValueKind.StoreLocal:
      return self.loc;
    case InstructionValueKind.StoreContext:
      return self.loc;
    case InstructionValueKind.Destructure:
      return self.loc;
    case InstructionValueKind.Primitive:
      return self.loc;
    case InstructionValueKind.JSXText:
      return self.loc;
    case InstructionValueKind.BinaryExpression:
      return self.loc;
    case InstructionValueKind.NewExpression:
      return self.loc;
    case InstructionValueKind.CallExpression:
      return self.loc;
    case InstructionValueKind.MethodCall:
      return self.loc;
    case InstructionValueKind.UnaryExpression:
      return self.loc;
    case InstructionValueKind.TypeCastExpression:
      return self.loc;
    case InstructionValueKind.JsxExpression:
      return self.loc;
    case InstructionValueKind.ObjectExpression:
      return self.loc;
    case InstructionValueKind.ObjectMethod:
      return self.loc;
    case InstructionValueKind.ArrayExpression:
      return self.loc;
    case InstructionValueKind.JsxFragment:
      return self.loc;
    case InstructionValueKind.RegExpLiteral:
      return self.loc;
    case InstructionValueKind.MetaProperty:
      return self.loc;
    case InstructionValueKind.PropertyStore:
      return self.loc;
    case InstructionValueKind.PropertyLoad:
      return self.loc;
    case InstructionValueKind.PropertyDelete:
      return self.loc;
    case InstructionValueKind.ComputedStore:
      return self.loc;
    case InstructionValueKind.ComputedLoad:
      return self.loc;
    case InstructionValueKind.ComputedDelete:
      return self.loc;
    case InstructionValueKind.LoadGlobal:
      return self.loc;
    case InstructionValueKind.StoreGlobal:
      return self.loc;
    case InstructionValueKind.FunctionExpression:
      return self.loc;
    case InstructionValueKind.TaggedTemplateExpression:
      return self.loc;
    case InstructionValueKind.TemplateLiteral:
      return self.loc;
    case InstructionValueKind.Await:
      return self.loc;
    case InstructionValueKind.GetIterator:
      return self.loc;
    case InstructionValueKind.IteratorNext:
      return self.loc;
    case InstructionValueKind.NextPropertyOf:
      return self.loc;
    case InstructionValueKind.PrefixUpdate:
      return self.loc;
    case InstructionValueKind.PostfixUpdate:
      return self.loc;
    case InstructionValueKind.Debugger:
      return self.loc;
    case InstructionValueKind.StartMemoize:
      return self.loc;
    case InstructionValueKind.FinishMemoize:
      return self.loc;
    case InstructionValueKind.UnsupportedNode:
      return self.loc;
  }
}

export const enum PrimitiveValueKind {
  Null,
  Undefined,
  Boolean,
  Number,
  String,
}
export type PrimitiveValue =
  | { readonly kind: PrimitiveValueKind.Null }
  | { readonly kind: PrimitiveValueKind.Undefined }
  | { readonly kind: PrimitiveValueKind.Boolean; readonly value: boolean }
  | { readonly kind: PrimitiveValueKind.Number; readonly value: FloatValue }
  | { readonly kind: PrimitiveValueKind.String; readonly value: Pinned<EString> };

export const enum BinaryOperator {
  Equal,
  NotEqual,
  StrictEqual,
  StrictNotEqual,
  LessThan,
  LessEqual,
  GreaterThan,
  GreaterEqual,
  ShiftLeft,
  ShiftRight,
  UnsignedShiftRight,
  Add,
  Subtract,
  Multiply,
  Divide,
  Modulo,
  Exponent,
  BitwiseOr,
  BitwiseXor,
  BitwiseAnd,
  In,
  InstanceOf,
}

export const enum UnaryOperator {
  Minus,
  Plus,
  Not,
  BitwiseNot,
  TypeOf,
  Void,
}

export const enum UpdateOperator {
  Increment,
  Decrement,
}

export const enum FunctionExpressionType {
  ArrowFunctionExpression,
  FunctionExpression,
  FunctionDeclaration,
}

export class TemplateQuasi implements Value {
  constructor(
    readonly raw: Bytes,
    readonly cooked: Bytes | null,
  ) {}
}

export class ManualMemoDependency implements Value {
  constructor(
    public root: ManualMemoDependencyRoot,
    readonly path: Inline<Pinned<Records<DependencyPathEntry>>>,
    public loc: SourceLocation | null,
  ) {}

  moved(): ManualMemoDependency {
    return new ManualMemoDependency(this.root, this.path.moved(), this.loc);
  }

  become(this: Pinned<ManualMemoDependency>, other: ManualMemoDependency): void {
    this.root = other.root;
    this.path.become(other.path);
    this.loc = other.loc;
  }

  swapWith(this: Pinned<ManualMemoDependency>, other: Pinned<ManualMemoDependency>): void {
    const old = this.moved();
    this.become(other);
    other.become(old);
  }

  clone(this: Pinned<ManualMemoDependency>): ManualMemoDependency {
    return new ManualMemoDependency(
      cloneManualMemoDependencyRoot(this.root),
      recordsOver(recordsMade(this.path.length, i => pinned(this.path.room[i].clone()))),
      this.loc,
    );
  }
}

export const enum ManualMemoDependencyRootKind {
  NamedLocal,
  Global,
}
export type ManualMemoDependencyRoot =
  | { readonly kind: ManualMemoDependencyRootKind.NamedLocal; readonly value: Pinned<Place>; readonly constant: boolean }
  | { readonly kind: ManualMemoDependencyRootKind.Global; readonly identifierName: Bytes };

export class DependencyPathEntry implements Value {
  constructor(
    public property: PropertyLiteral,
    public optional: boolean,
    public loc: SourceLocation | null,
  ) {}

  moved(): DependencyPathEntry {
    return new DependencyPathEntry(this.property, this.optional, this.loc);
  }

  become(this: Pinned<DependencyPathEntry>, other: DependencyPathEntry): void {
    this.property = other.property;
    this.optional = other.optional;
    this.loc = other.loc;
  }

  clone(this: Pinned<DependencyPathEntry>): DependencyPathEntry {
    return new DependencyPathEntry(this.property, this.optional, this.loc);
  }

  equals(this: Pinned<DependencyPathEntry>, dependencyPathEntry: Pinned<DependencyPathEntry>): boolean {
    return (
      equalsPropertyLiteral(this.property, dependencyPathEntry.property) &&
      this.optional === dependencyPathEntry.optional &&
      (this.loc === null || dependencyPathEntry.loc === null
        ? this.loc === null && dependencyPathEntry.loc === null
        : this.loc.equals(dependencyPathEntry.loc))
    );
  }
}

export class Place implements Value {
  constructor(
    public identifier: IdentifierId,
    public effect: Effect,
    public reactive: boolean,
    public loc: SourceLocation | null,
  ) {}

  moved(): Place {
    return new Place(this.identifier, this.effect, this.reactive, this.loc);
  }

  become(this: Pinned<Place>, other: Place): void {
    this.identifier = other.identifier;
    this.effect = other.effect;
    this.reactive = other.reactive;
    this.loc = other.loc;
  }

  swapWith(this: Pinned<Place>, other: Pinned<Place>): void {
    const old = this.moved();
    this.become(other);
    other.become(old);
  }

  clone(this: Pinned<Place>): Place {
    return new Place(this.identifier, this.effect, this.reactive, this.loc);
  }
}

export class Identifier implements Value {
  constructor(
    public id: IdentifierId,
    public declarationId: DeclarationId,
    public name: IdentifierName | null,
    readonly mutableRange: Inline<Pinned<MutableRange>>,
    public scope: ScopeId | null,
    public type_: TypeId,
    public loc: SourceLocation | null,
  ) {}

  moved(): Identifier {
    return new Identifier(this.id, this.declarationId, this.name, this.mutableRange.moved(), this.scope, this.type_, this.loc);
  }

  become(this: Pinned<Identifier>, other: Identifier): void {
    this.id = other.id;
    this.declarationId = other.declarationId;
    this.name = other.name;
    this.mutableRange.become(other.mutableRange);
    this.scope = other.scope;
    this.type_ = other.type_;
    this.loc = other.loc;
  }
}

export class MutableRange implements Value {
  constructor(
    /**
     * Unique identity for this logical range. Cloning preserves the ID
     * (same logical range); use `Environment.newMutableRange()` to create
     * a range with a fresh ID.
     */
    public id: MutableRangeId,
    public start: EvaluationOrder,
    public end: EvaluationOrder,
  ) {}

  moved(): MutableRange {
    return new MutableRange(this.id, this.start, this.end);
  }

  become(this: Pinned<MutableRange>, other: MutableRange): void {
    this.id = other.id;
    this.start = other.start;
    this.end = other.end;
  }

  clone(this: Pinned<MutableRange>): MutableRange {
    return new MutableRange(this.id, this.start, this.end);
  }

  /**
   * Returns true if the given evaluation order falls within this mutable range.
   * Corresponds to TS `inRange({id}, range)` / `isMutable(instr, place)`.
   */
  contains(this: Pinned<MutableRange>, evalOrder: EvaluationOrder): boolean {
    "use inline";
    return evaluationOrderCmp(evalOrder, this.start) >= 0 && evaluationOrderCmp(evalOrder, this.end) < 0;
  }

  /**
   * Returns true if this range has the same identity as `other`.
   * In the TS compiler, this corresponds to checking whether two mutableRange
   * references point to the same JS object (=== identity).
   */
  sameRange(this: Pinned<MutableRange>, other: Pinned<MutableRange>): boolean {
    return this.id === other.id;
  }
}

export const enum IdentifierNameKind {
  Named,
  Promoted,
}
export type IdentifierName =
  | { readonly kind: IdentifierNameKind.Named; readonly value: Bytes }
  | { readonly kind: IdentifierNameKind.Promoted; readonly value: Bytes };

export function identifierNameValue(self: IdentifierName): Bytes {
  return self.value;
}

/** `#<kind><n>`, e.g. `#t12` for a promoted temporary. */
export function identifierNamePromoted(kind: u8, n: u32): IdentifierName {
  const digits = bytesNear(String(n));
  const buf = zeros(16);
  buf[0] = ch("#");
  buf[1] = kind;
  buf.set(digits, 2);
  return { kind: IdentifierNameKind.Promoted, value: dataStoreDupeStr(cut(buf, 0, 2 + digits.length)) };
}

export const enum Effect {
  Unknown,
  Freeze,
  Read,
  Capture,
  ConditionallyMutateIterator,
  ConditionallyMutate,
  Mutate,
  Store,
}

/**
 * Returns true if this effect represents a mutable operation.
 * Mutable effects are: Capture, Store, ConditionallyMutate,
 * ConditionallyMutateIterator, and Mutate.
 */
export function effectIsMutable(self: Effect): boolean {
  "use inline";
  switch (self) {
    case Effect.Capture:
    case Effect.Store:
    case Effect.ConditionallyMutate:
    case Effect.ConditionallyMutateIterator:
    case Effect.Mutate:
      return true;
    default:
      return false;
  }
}

export function effectFmt(self: Effect, f: Formatter): true | null {
  switch (self) {
    case Effect.Unknown:
      f.add("<unknown>");
      return true;
    case Effect.Freeze:
      f.add("freeze");
      return true;
    case Effect.Read:
      f.add("read");
      return true;
    case Effect.Capture:
      f.add("capture");
      return true;
    case Effect.ConditionallyMutateIterator:
      f.add("mutate-iterator?");
      return true;
    case Effect.ConditionallyMutate:
      f.add("mutate?");
      return true;
    case Effect.Mutate:
      f.add("mutate");
      return true;
    default:
      f.add("store");
      return true;
  }
}

export class SpreadPattern implements Value {
  constructor(readonly place: Inline<Pinned<Place>>) {}

  clone(this: Pinned<SpreadPattern>): SpreadPattern {
    return new SpreadPattern(this.place.clone());
  }
}

export class ArrayPattern implements Value {
  constructor(
    readonly items: Inline<Pinned<Vec<ArrayPatternElement>>>,
    readonly loc: SourceLocation | null,
  ) {}

  clone(this: Pinned<ArrayPattern>): ArrayPattern {
    return new ArrayPattern(vecOf(this.items.all().map(x => cloneArrayPatternElement(x))), this.loc);
  }
}

export const enum ArrayPatternElementKind {
  Place,
  Spread,
  Hole,
}
export type ArrayPatternElement =
  | { readonly kind: ArrayPatternElementKind.Place; readonly value: Pinned<Place> }
  | { readonly kind: ArrayPatternElementKind.Spread; readonly value: Pinned<SpreadPattern> }
  | { readonly kind: ArrayPatternElementKind.Hole };

/** The element's binding, whether or not it is a rest element. */
export function arrayPatternElementPlace(self: ArrayPatternElement): Pinned<Place> | null {
  "use inline";
  switch (self.kind) {
    case ArrayPatternElementKind.Place:
      return self.value;
    case ArrayPatternElementKind.Spread:
      return self.value.place;
    case ArrayPatternElementKind.Hole:
      return null;
  }
}

export class ObjectPattern implements Value {
  constructor(
    readonly properties: Inline<Pinned<Vec<ObjectPropertyOrSpread>>>,
    readonly loc: SourceLocation | null,
  ) {}

  clone(this: Pinned<ObjectPattern>): ObjectPattern {
    return new ObjectPattern(vecOf(this.properties.all().map(x => cloneObjectPropertyOrSpread(x))), this.loc);
  }
}

export const enum ObjectPropertyOrSpreadKind {
  Property,
  Spread,
}
export type ObjectPropertyOrSpread =
  | { readonly kind: ObjectPropertyOrSpreadKind.Property; readonly value: Pinned<ObjectProperty> }
  | { readonly kind: ObjectPropertyOrSpreadKind.Spread; readonly value: Pinned<SpreadPattern> };

/** The property's value, or what is spread. */
export function objectPropertyOrSpreadPlace(self: ObjectPropertyOrSpread): Pinned<Place> {
  "use inline";
  if (self.kind === ObjectPropertyOrSpreadKind.Property) return self.value.place;
  return self.value.place;
}

export class ObjectProperty implements Value {
  constructor(
    public key: ObjectPropertyKey,
    readonly propertyType: ObjectPropertyType,
    readonly place: Inline<Pinned<Place>>,
  ) {}

  clone(this: Pinned<ObjectProperty>): ObjectProperty {
    return new ObjectProperty(cloneObjectPropertyKey(this.key), this.propertyType, this.place.clone());
  }
}

export const enum ObjectPropertyKeyKind {
  String,
  Identifier,
  Computed,
  Number,
}
export type ObjectPropertyKey =
  | { readonly kind: ObjectPropertyKeyKind.String; readonly name: Bytes }
  | { readonly kind: ObjectPropertyKeyKind.Identifier; readonly name: Bytes }
  | { readonly kind: ObjectPropertyKeyKind.Computed; readonly name: Pinned<Place> }
  | { readonly kind: ObjectPropertyKeyKind.Number; readonly name: FloatValue };

export const enum ObjectPropertyType {
  Property,
  Method,
}

export function propertyLiteralHash_1255(self: PropertyLiteral, state: Pinned<FxHasher>): void {
  state.writeIsize(self.kind);
  if (self.kind === PropertyLiteralKind.String) {
    const self0 = self.value;
    boxU8sHash(self0, state);
    return;
  }
  const self0 = self.value;
  u64Hash(self0, state);
}

export const enum PropertyLiteralKind {
  String,
  Number,
}
export type PropertyLiteral =
  | { readonly kind: PropertyLiteralKind.String; readonly value: Bytes }
  | { readonly kind: PropertyLiteralKind.Number; readonly value: FloatValue };

export function propertyLiteralFmt(self: PropertyLiteral, f: Formatter): true | null {
  if (self.kind === PropertyLiteralKind.String) {
    f.add(asUtf8(self.value));
    return true;
  }
  const n = self.value;
  f.add(formatted(f => floatValueFmt(n, f)));
  return true;
}

export const enum PlaceOrSpreadKind {
  Place,
  Spread,
}
export type PlaceOrSpread =
  | { readonly kind: PlaceOrSpreadKind.Place; readonly value: Pinned<Place> }
  | { readonly kind: PlaceOrSpreadKind.Spread; readonly value: Pinned<SpreadPattern> };

/** The argument's place, whether or not it is spread. */
export function placeOrSpreadPlace(self: PlaceOrSpread): Pinned<Place> {
  "use inline";
  if (self.kind === PlaceOrSpreadKind.Place) return self.value;
  return self.value.place;
}

export function placeOrSpreadPlaceMut(self: Ref<PlaceOrSpread>): Pinned<Place> {
  "use inline";
  const x = self.value;
  if (x.kind === PlaceOrSpreadKind.Place) return x.value;
  return x.value.place;
}

export const enum ArrayElementKind {
  Place,
  Spread,
  Hole,
}
export type ArrayElement =
  | { readonly kind: ArrayElementKind.Place; readonly value: Pinned<Place> }
  | { readonly kind: ArrayElementKind.Spread; readonly value: Pinned<SpreadPattern> }
  | { readonly kind: ArrayElementKind.Hole };

/** The element's place, whether or not it is spread. */
export function arrayElementPlace(self: ArrayElement): Pinned<Place> | null {
  "use inline";
  switch (self.kind) {
    case ArrayElementKind.Place:
      return self.value;
    case ArrayElementKind.Spread:
      return self.value.place;
    case ArrayElementKind.Hole:
      return null;
  }
}

export class LoweredFunction implements Value {
  constructor(readonly func: FunctionId) {}
}

export class BuiltinTag implements Value {
  constructor(
    readonly name: Bytes,
    readonly loc: SourceLocation | null,
  ) {}
}

export const enum JsxTagKind {
  Place,
  Builtin,
}
export type JsxTag =
  { readonly kind: JsxTagKind.Place; readonly value: Pinned<Place> } | { readonly kind: JsxTagKind.Builtin; readonly value: BuiltinTag };

export const enum JsxAttributeKind {
  SpreadAttribute,
  Attribute,
}
export type JsxAttribute =
  | { readonly kind: JsxAttributeKind.SpreadAttribute; readonly argument: Pinned<Place> }
  | { readonly kind: JsxAttributeKind.Attribute; readonly name: Bytes; readonly place: Pinned<Place> };

export const enum BindingKind {
  Var,
  Let,
  Const,
  Param,
  Module,
  Hoisted,
  Local,
  Unknown,
}

export const enum VariableBindingKind {
  Identifier,
  Global,
  ImportDefault,
  ImportSpecifier,
  ImportNamespace,
  ModuleLocal,
}
export type VariableBinding =
  | { readonly kind: VariableBindingKind.Identifier; readonly identifier: IdentifierId; readonly bindingKind: BindingKind }
  | { readonly kind: VariableBindingKind.Global; readonly name: Bytes }
  | { readonly kind: VariableBindingKind.ImportDefault; readonly name: Bytes; readonly module: Bytes }
  | { readonly kind: VariableBindingKind.ImportSpecifier; readonly name: Bytes; readonly module: Bytes; readonly imported: Bytes }
  | { readonly kind: VariableBindingKind.ImportNamespace; readonly name: Bytes; readonly module: Bytes }
  | { readonly kind: VariableBindingKind.ModuleLocal; readonly name: Bytes };

export class NonLocalBinding implements Value {
  constructor(
    /**
     * The original Bun symbol this reference resolves to. `Ref.NONE` for
     * synthetic globals (e.g. `undefined` constructed during lowering with no
     * source identifier).
     */
    readonly ref_: AstRef,
    readonly kind: NonLocalKind,
  ) {}

  /** Returns the `name` field common to all variants. */
  getName(): Bytes {
    const kind = this.kind;
    switch (kind.kind) {
      case NonLocalKindTag.ImportDefault:
        return kind.name;
      case NonLocalKindTag.ImportSpecifier:
        return kind.name;
      case NonLocalKindTag.ImportNamespace:
        return kind.name;
      case NonLocalKindTag.ModuleLocal:
        return kind.name;
      case NonLocalKindTag.Global:
        return kind.name;
      case NonLocalKindTag.BunOpaque:
        switch (dataTag(kind.value.data)) {
          case Tag.ERequireString:
          case Tag.ERequireCallTarget:
            return letters("require");
          case Tag.ERequireResolveString:
          case Tag.ERequireResolveCallTarget:
            return letters("require.resolve");
          case Tag.ERequireMain:
            return letters("require.main");
          case Tag.EImportMetaMain:
            return letters("import.meta.main");
          case Tag.EBranchBoolean:
            return letters("feature()");
          case Tag.ESpecial:
            return letters("module.exports");
          default:
            return letters("<bun-opaque>");
        }
        break;
    }
    unreachable();
  }

  /**
   * Returns the original Bun `Ref` this binding came from, or `null` if it
   * was synthesized during lowering without a source identifier.
   */
  ref(): AstRef | null {
    if (refIsValid(this.ref_)) return this.ref_;
    return null;
  }
}

export const enum NonLocalKindTag {
  ImportDefault,
  ImportSpecifier,
  ImportNamespace,
  ModuleLocal,
  Global,
  /**
   * A Bun-synthetic value expression the compiler treats as an opaque frozen
   * constant. The original `Expr` is carried whole so codegen emits it
   * unchanged and the bundler keeps any `importRecordIndex` / `Ref` /
   * variant tag it holds.
   */
  BunOpaque,
}
export type NonLocalKind =
  | { readonly kind: NonLocalKindTag.ImportDefault; readonly name: Bytes; readonly module: Bytes }
  | { readonly kind: NonLocalKindTag.ImportSpecifier; readonly name: Bytes; readonly module: Bytes; readonly imported: Bytes }
  | { readonly kind: NonLocalKindTag.ImportNamespace; readonly name: Bytes; readonly module: Bytes }
  | { readonly kind: NonLocalKindTag.ModuleLocal; readonly name: Bytes }
  | { readonly kind: NonLocalKindTag.Global; readonly name: Bytes }
  | { readonly kind: NonLocalKindTag.BunOpaque; readonly value: Expr };

/**
 * The recursive `Box<Type>` fields here intentionally use the global
 * allocator, NOT the AST arena: `Type` values are constructed and held by the
 * process-lifetime `ShapeRegistry`,
 * which outlives the per-file AST arena, so an arena-backed box would dangle
 * after `Store.reset()`. The leak hazard described on `HirVec` does not
 * apply because `Type` is stored in `Drop`-running containers (registry
 * `HashMap`s, the unifier's substitution map) rather than bulk-freed arena
 * slabs.
 */
export const enum TypeCase {
  Primitive,
  Function,
  Object,
  TypeVar,
  Poly,
  Phi,
  Property,
  ObjectMethod,
}

export type Type =
  | { readonly kind: TypeCase.Primitive }
  | {
      readonly kind: TypeCase.Function;
      readonly shapeId: string | null;
      readonly returnType: Gc<Ref<Type>>;
      readonly isConstructor: boolean;
    }
  | { readonly kind: TypeCase.Object; readonly shapeId: string | null }
  | { readonly kind: TypeCase.TypeVar; readonly id: TypeId }
  | { readonly kind: TypeCase.Poly }
  | { readonly kind: TypeCase.Phi; readonly operands: Lasting<Type[]> }
  | {
      readonly kind: TypeCase.Property;
      readonly objectType: Gc<Ref<Type>>;
      readonly objectName: Bytes;
      readonly propertyName: PropertyNameKind;
    }
  | { readonly kind: TypeCase.ObjectMethod };

export const enum PropertyNameKindTag {
  Literal,
  Computed,
}
export type PropertyNameKind =
  { readonly kind: PropertyNameKindTag.Literal; readonly value: PropertyLiteral } | { readonly kind: PropertyNameKindTag.Computed };

export class ReactiveScope implements Value {
  constructor(
    public id: ScopeId,
    readonly range: Inline<Pinned<MutableRange>>,
    /** The inputs to this reactive scope (populated by later passes) */
    readonly dependencies: Inline<Pinned<Records<ReactiveScopeDependency>>>,
    /** The set of values produced by this scope (populated by later passes) */
    readonly declarations: Inline<Pinned<Vec<[IdentifierId, ReactiveScopeDeclaration]>>>,
    /** Identifiers which are reassigned by this scope (populated by later passes) */
    readonly reassignments: Inline<Pinned<Vec<IdentifierId>>>,
    /** If the scope contains an early return, this stores info about it (populated by later passes) */
    public earlyReturnValue: ReactiveScopeEarlyReturn | null,
    /** Scopes that were merged into this one (populated by later passes) */
    readonly merged: Inline<Pinned<Vec<ScopeId>>>,
  ) {}

  moved(): ReactiveScope {
    return new ReactiveScope(
      this.id,
      this.range.moved(),
      this.dependencies.moved(),
      this.declarations.moved(),
      this.reassignments.moved(),
      this.earlyReturnValue,
      this.merged.moved(),
    );
  }

  become(this: Pinned<ReactiveScope>, other: ReactiveScope): void {
    this.id = other.id;
    this.range.become(other.range);
    this.dependencies.become(other.dependencies);
    this.declarations.become(other.declarations);
    this.reassignments.become(other.reassignments);
    this.earlyReturnValue = other.earlyReturnValue;
    this.merged.become(other.merged);
  }
}

/** A dependency of a reactive scope. */
export class ReactiveScopeDependency implements Value {
  constructor(
    public identifier: IdentifierId,
    public reactive: boolean,
    readonly path: Inline<Pinned<Records<DependencyPathEntry>>>,
    public loc: SourceLocation | null,
  ) {}

  moved(): ReactiveScopeDependency {
    return new ReactiveScopeDependency(this.identifier, this.reactive, this.path.moved(), this.loc);
  }

  become(this: Pinned<ReactiveScopeDependency>, other: ReactiveScopeDependency): void {
    this.identifier = other.identifier;
    this.reactive = other.reactive;
    this.path.become(other.path);
    this.loc = other.loc;
  }

  swapWith(this: Pinned<ReactiveScopeDependency>, other: Pinned<ReactiveScopeDependency>): void {
    const old = this.moved();
    this.become(other);
    other.become(old);
  }

  clone(this: Pinned<ReactiveScopeDependency>): ReactiveScopeDependency {
    return new ReactiveScopeDependency(
      this.identifier,
      this.reactive,
      recordsOver(recordsMade(this.path.length, i => this.path.room[i].clone())),
      this.loc,
    );
  }
}

/** A declaration produced by a reactive scope. */
export class ReactiveScopeDeclaration implements Value {
  constructor(
    readonly identifier: IdentifierId,
    readonly scope: ScopeId,
  ) {}
}

/** Early return value info for a reactive scope. */
export class ReactiveScopeEarlyReturn implements Value {
  constructor(
    readonly value: IdentifierId,
    readonly loc: SourceLocation | null,
    readonly label: BlockId,
  ) {}

  withLabel(value: BlockId): ReactiveScopeEarlyReturn {
    "use inline";
    return new ReactiveScopeEarlyReturn(this.value, this.loc, value);
  }
}

/**
 * Describes the aliasing/mutation/data-flow effects of an instruction or terminal.
 * Ported from TS `AliasingEffect` in `AliasingEffects.ts`.
 */
export const enum AliasingEffectKind {
  /** Marks the given value and its direct aliases as frozen. */
  Freeze,
  /** Mutate the value and any direct aliases. */
  Mutate,
  /** Mutate the value conditionally (only if mutable). */
  MutateConditionally,
  /** Mutate the value and transitive captures. */
  MutateTransitive,
  /** Mutate the value and transitive captures conditionally. */
  MutateTransitiveConditionally,
  /** Information flow from `from` to `into` (non-aliasing capture). */
  Capture,
  /** Direct aliasing: mutation of `into` implies mutation of `from`. */
  Alias,
  /** Potential aliasing relationship. */
  MaybeAlias,
  /** Direct assignment: `into = from`. */
  Assign,
  /** Creates a value of the given kind at the given place. */
  Create,
  /** Creates a new value with the same kind as the source. */
  CreateFrom,
  /** Immutable data flow (escape analysis only, no mutable range influence). */
  ImmutableCapture,
  /** Function call application. */
  Apply,
  /** Function expression creation with captures. */
  CreateFunction,
  /** Mutation of a value known to be frozen (error). */
  MutateFrozen,
  /** Mutation of a global value (error). */
  MutateGlobal,
  /** Side-effect not safe during render. */
  Impure,
  /** Value is accessed during render. */
  Render,
}
export type AliasingEffect =
  | { readonly kind: AliasingEffectKind.Freeze; readonly value: Pinned<Place>; readonly reason: ValueReason }
  | { readonly kind: AliasingEffectKind.Mutate; readonly value: Pinned<Place>; readonly reason: true | null }
  | { readonly kind: AliasingEffectKind.MutateConditionally; readonly value: Pinned<Place> }
  | { readonly kind: AliasingEffectKind.MutateTransitive; readonly value: Pinned<Place> }
  | { readonly kind: AliasingEffectKind.MutateTransitiveConditionally; readonly value: Pinned<Place> }
  | { readonly kind: AliasingEffectKind.Capture; readonly from: Pinned<Place>; readonly into: Pinned<Place> }
  | { readonly kind: AliasingEffectKind.Alias; readonly from: Pinned<Place>; readonly into: Pinned<Place> }
  | { readonly kind: AliasingEffectKind.MaybeAlias; readonly from: Pinned<Place>; readonly into: Pinned<Place> }
  | { readonly kind: AliasingEffectKind.Assign; readonly from: Pinned<Place>; readonly into: Pinned<Place> }
  | { readonly kind: AliasingEffectKind.Create; readonly into: Pinned<Place>; readonly value: ValueKind; readonly reason: ValueReason }
  | { readonly kind: AliasingEffectKind.CreateFrom; readonly from: Pinned<Place>; readonly into: Pinned<Place> }
  | { readonly kind: AliasingEffectKind.ImmutableCapture; readonly from: Pinned<Place>; readonly into: Pinned<Place> }
  | { readonly kind: AliasingEffectKind.Apply; readonly value: Pinned<Rc<Pinned<ApplyEffect>, Pinned<ApplyEffect>>> }
  | {
      readonly kind: AliasingEffectKind.CreateFunction;
      readonly captures: Pinned<Records<Place>>;
      readonly functionId: FunctionId;
      readonly into: Pinned<Place>;
    }
  | {
      readonly kind: AliasingEffectKind.MutateFrozen;
      readonly place: Pinned<Place>;
      readonly error: Pinned<Rc<Pinned<CompilerDiagnostic>, Pinned<CompilerDiagnostic>>>;
    }
  | {
      readonly kind: AliasingEffectKind.MutateGlobal;
      readonly place: Pinned<Place>;
      readonly error: Pinned<Rc<Pinned<CompilerDiagnostic>, Pinned<CompilerDiagnostic>>>;
    }
  | {
      readonly kind: AliasingEffectKind.Impure;
      readonly place: Pinned<Place>;
      readonly error: Pinned<Rc<Pinned<CompilerDiagnostic>, Pinned<CompilerDiagnostic>>>;
    }
  | { readonly kind: AliasingEffectKind.Render; readonly place: Pinned<Place> };

/** Behind a pointer, like the diagnostics: else every effect had the size of this one, five times two places. */
export class ApplyEffect implements Value {
  constructor(
    readonly receiver: Inline<Pinned<Place>>,
    readonly function_: Inline<Pinned<Place>>,
    readonly mutatesFunction: boolean,
    readonly args: Inline<Pinned<Vec<PlaceOrSpreadOrHole>>>,
    readonly into: Inline<Pinned<Place>>,
    readonly signature: Pinned<FunctionSignature> | null,
    readonly loc: SourceLocation | null,
  ) {}
}

/** Combined Place/Spread/Hole for Apply args. */
export const enum PlaceOrSpreadOrHoleKind {
  Place,
  Spread,
  Hole,
}
export type PlaceOrSpreadOrHole =
  | { readonly kind: PlaceOrSpreadOrHoleKind.Place; readonly value: Pinned<Place> }
  | { readonly kind: PlaceOrSpreadOrHoleKind.Spread; readonly value: Pinned<SpreadPattern> }
  | { readonly kind: PlaceOrSpreadOrHoleKind.Hole };

/**
 * Aliasing signature for function calls.
 * Ported from TS `AliasingSignature` in `AliasingEffects.ts`.
 */
export class AliasingSignature implements Value {
  constructor(
    readonly receiver: IdentifierId,
    readonly params: Pinned<Vec<IdentifierId>>,
    readonly rest: IdentifierId | null,
    readonly returns: IdentifierId,
    readonly effects: Pinned<Vec<AliasingEffect>>,
    readonly temporaries: Pinned<Records<Place>>,
  ) {}
}

/** Returns true if the type (looked up via identifier) is primitive. */
export function isPrimitiveType(ty: Type): boolean {
  "use inline";
  if (ty.kind === TypeCase.Primitive) return true;
  return false;
}

/** Returns true if the type is the props object. */
export function isPropsType(ty: Type): boolean {
  "use inline";
  if (ty.kind === TypeCase.Object && ty.shapeId !== null) {
    if (ty.shapeId === BUILT_IN_PROPS_ID) return true;
  }
  return false;
}

/** Returns true if the type is an array. */
export function isArrayType(ty: Type): boolean {
  "use inline";
  if (ty.kind === TypeCase.Object && ty.shapeId !== null) {
    if (ty.shapeId === BUILT_IN_ARRAY_ID) return true;
  }
  return false;
}

/** Returns true if the type is JSX. */
export function isJsxType(ty: Type): boolean {
  "use inline";
  if (ty.kind === TypeCase.Object && ty.shapeId !== null) {
    if (ty.shapeId === BUILT_IN_JSX_ID) return true;
  }
  return false;
}

/** Returns true if the identifier type is a ref value. */
export function isRefValueType(ty: Type): boolean {
  "use inline";
  if (ty.kind === TypeCase.Object && ty.shapeId !== null) {
    if (ty.shapeId === BUILT_IN_REF_VALUE_ID) return true;
  }
  return false;
}

/** Returns true if the identifier type is useRef. */
export function isUseRefType(ty: Type): boolean {
  "use inline";
  if (ty.kind === TypeCase.Object && ty.shapeId !== null) {
    if (ty.shapeId === BUILT_IN_USE_REF_ID) return true;
  }
  return false;
}

/** Returns true if the type is a ref or ref value. */
export function isRefOrRefValue(ty: Type): boolean {
  return isUseRefType(ty) || isRefValueType(ty);
}

/** Returns true if the type is a setState function (BuiltInSetState). */
export function isSetStateType(ty: Type): boolean {
  "use inline";
  if (ty.kind === TypeCase.Function && ty.shapeId !== null) {
    if (ty.shapeId === BUILT_IN_SET_STATE_ID) return true;
  }
  return false;
}

export function isSetStateIdentifier(identifierId: IdentifierId, identifiers: Lasting<Identifier[]>, types: Lasting<Type[]>): boolean {
  "use inline";
  const ident = identifiers[identifierId];
  return isSetStateType(types[ident.type_]);
}

/** Returns true if the type is a useEffect hook. */
export function isUseEffectHookType(ty: Type): boolean {
  "use inline";
  if (ty.kind === TypeCase.Function && ty.shapeId !== null) {
    if (ty.shapeId === BUILT_IN_USE_EFFECT_HOOK_ID) return true;
  }
  return false;
}

/** Returns true if the type is a useLayoutEffect hook. */
export function isUseLayoutEffectHookType(ty: Type): boolean {
  "use inline";
  if (ty.kind === TypeCase.Function && ty.shapeId !== null) {
    if (ty.shapeId === BUILT_IN_USE_LAYOUT_EFFECT_HOOK_ID) return true;
  }
  return false;
}

/** Returns true if the type is a useInsertionEffect hook. */
export function isUseInsertionEffectHookType(ty: Type): boolean {
  "use inline";
  if (ty.kind === TypeCase.Function && ty.shapeId !== null) {
    if (ty.shapeId === BUILT_IN_USE_INSERTION_EFFECT_HOOK_ID) return true;
  }
  return false;
}

/** Returns true if the type is a useEffectEvent function. */
export function isUseEffectEventType(ty: Type): boolean {
  "use inline";
  if (ty.kind === TypeCase.Function && ty.shapeId !== null) {
    if (ty.shapeId === BUILT_IN_USE_EFFECT_EVENT_ID) return true;
  }
  return false;
}

/** Returns true if the type is a ref or ref-like mutable type (e.g. Reanimated shared values). */
export function isRefOrRefLikeMutableType(ty: Type): boolean {
  "use inline";
  if (ty.kind === TypeCase.Object && ty.shapeId !== null) {
    const id = ty.shapeId;
    if (id === BUILT_IN_USE_REF_ID || id === REANIMATED_SHARED_VALUE_ID) return true;
  }
  return false;
}

/** Returns true if the type is the `use()` operator (React.use). */
export function isUseOperatorType(ty: Type): boolean {
  "use inline";
  if (ty.kind === TypeCase.Function && ty.shapeId !== null) {
    if (ty.shapeId === BUILT_IN_USE_OPERATOR_ID) return true;
  }
  return false;
}

/** Returns true if the type is a plain object (BuiltInObject). */
export function isPlainObjectType(ty: Type): boolean {
  "use inline";
  if (ty.kind === TypeCase.Object && ty.shapeId !== null) {
    if (ty.shapeId === BUILT_IN_OBJECT_ID) return true;
  }
  return false;
}

/** Returns true if the type is a startTransition function (BuiltInStartTransition). */
export function isStartTransitionType(ty: Type): boolean {
  "use inline";
  if (ty.kind === TypeCase.Function && ty.shapeId !== null) {
    if (ty.shapeId === BUILT_IN_START_TRANSITION_ID) return true;
  }
  return false;
}

export class OfBlockId {
  static hashOne(self: BlockId): u64 {
    "use inline";
    return partsHashOne<u32>(self, u32Hash);
  }

  static eq(self: SemaAtom, other: SemaAtom): boolean {
    "use inline";
    return atomEq(self, other);
  }
}

export class OfDeclarationId {
  static hashOne(self: DeclarationId): u64 {
    "use inline";
    return partsHashOne<u32>(self, u32Hash);
  }

  static eq(self: SemaAtom, other: SemaAtom): boolean {
    "use inline";
    return atomEq(self, other);
  }
}

export class OfFunctionId {
  static hashOne(self: FunctionId): u64 {
    "use inline";
    return partsHashOne<u32>(self, u32Hash);
  }

  static eq(self: SemaAtom, other: SemaAtom): boolean {
    "use inline";
    return atomEq(self, other);
  }
}

export class OfIdentifierId {
  static hashOne(self: IdentifierId): u64 {
    "use inline";
    return partsHashOne<u32>(self, u32Hash);
  }

  static eq(self: SemaAtom, other: SemaAtom): boolean {
    "use inline";
    return atomEq(self, other);
  }
}

export class OfPropertyLiteral {
  static hashOne(self: PropertyLiteral): u64 {
    "use inline";
    return partsHashOne<PropertyLiteral>(self, propertyLiteralHash_1255);
  }

  static eq(self: PropertyLiteral, other: PropertyLiteral): boolean {
    "use inline";
    return propertyLiteralEqPartialEq(self, other);
  }
}

export class OfScopeId {
  static hashOne(self: ScopeId): u64 {
    "use inline";
    return partsHashOne<u32>(self, u32Hash);
  }

  static eq(self: SemaAtom, other: SemaAtom): boolean {
    "use inline";
    return atomEq(self, other);
  }
}
