"use on demand";
"use among threads";
import { Buf, utf8Of } from "../../../../rust/buf.ts";
import { type Bytes, NOTHING, isText } from "../../../../rust/bytes.ts";
import { unreachable } from "../../../../rust/core.ts";
import { shownFloat64 } from "../../../../rust/formatting.ts";
import { asUtf8 } from "../../../../rust/highway.ts";
import { Vec, pinned } from "../../../../rust/vec.ts";
import type { Binary, Call, Dot, EArray, EObject, EString, Index, Spread, Template } from "../../../ast/e.ts";
import { DataKind, type Expr } from "../../../ast/expr.ts";
import { PropertyKind } from "../../../ast/g.ts";
import { type AstRef, type Loc, Property, dataStoreDupeStr, refInnerIndex } from "../../../ast/index.ts";
import { OptionalChain, storeRefAsPtr } from "../../../ast/nodes.ts";
import { Code } from "../../../ast/op.ts";
import { astAllocVec, astAllocVecWithCapacity_U8 } from "../../../bun-alloc/index.ts";
import { toUtf8Alloc } from "../../../bun-core/index.ts";
import { slice16 } from "../../../model/ast/e.ts";
import { Write } from "../../../model/core/fmt.ts";
import {
  CompilerDiagnostic,
  CompilerError,
  CompilerErrorDetail,
  ErrorCategory,
  type SourceLocation,
  ThrownCompilerDiagnostic,
  ThrownCompilerError,
  coldTodo,
} from "../../diagnostics/index.ts";
import {
  ArrayPattern,
  type ArrayPatternElement,
  ArrayPatternElementKind,
  BinaryOperator,
  BindingKind,
  type BlockId,
  BlockKind,
  Effect,
  GotoVariant,
  type IdentifierId,
  Instruction,
  InstructionKind,
  type InstructionValue,
  InstructionValueKind,
  LValue,
  LValuePattern,
  NonLocalBinding,
  type NonLocalKind,
  NonLocalKindTag,
  ObjectPattern,
  ObjectProperty,
  type ObjectPropertyKey,
  ObjectPropertyKeyKind,
  type ObjectPropertyOrSpread,
  ObjectPropertyOrSpreadKind,
  ObjectPropertyType,
  PatternKind,
  Place,
  type PlaceOrSpread,
  PlaceOrSpreadKind,
  PrimitiveValueKind,
  type PropertyLiteral,
  PropertyLiteralKind,
  SpreadPattern,
  TerminalKind,
  UnaryOperator,
  type VariableBinding,
  VariableBindingKind,
  instructionValueLoc,
  newFloatValue,
} from "../../hir/index.ts";
import { lowerExpression, lowerReorderableExpression } from "./expr.ts";
import { type HirBuilder, convertLoc } from "../hir-builder.ts";
import { nestedTooDeeply } from "../index.ts";

class WriteBytesAsWrite_2 extends Write {
  constructor(readonly it: Pinned<Buf>) {
    super();
  }

  writeStr(a: string): true | null {
    return writeBytesWriteStr(this.it, a);
  }

  writeChar(a: u32): true | null {
    return writeBytesWriteStr(this.it, utf8Of(a));
  }

  writeFmt(a: string): true | null {
    return writeBytesWriteStr(this.it, a);
  }
}

export function arenaStr(bytes: Bytes): Bytes {
  return dataStoreDupeStr(bytes);
}

export function writeBytesWriteStr(self: Pinned<Buf>, s: string): true | null {
  "use inline";
  self.addText(s);
  return true;
}

export function expressionTypeName(expr: Expr): string {
  const data = expr.data;
  switch (data.kind) {
    case DataKind.EIdentifier:
    case DataKind.EImportIdentifier:
      return "Identifier";
    case DataKind.EPrivateIdentifier:
      return "PrivateName";
    case DataKind.EBoolean:
      return "BooleanLiteral";
    case DataKind.ENumber:
      return "NumericLiteral";
    case DataKind.EString:
      return "StringLiteral";
    case DataKind.EBigInt:
      return "BigIntLiteral";
    case DataKind.ERegExp:
      return "RegExpLiteral";
    case DataKind.ENull:
      return "NullLiteral";
    case DataKind.EUndefined:
      return "Identifier";
    case DataKind.EThis:
      return "ThisExpression";
    case DataKind.ESuper:
      return "Super";
    case DataKind.ENewTarget:
    case DataKind.EImportMeta:
      return "MetaProperty";
    case DataKind.EArray:
      return "ArrayExpression";
    case DataKind.EObject:
      return "ObjectExpression";
    case DataKind.ESpread:
      return "SpreadElement";
    case DataKind.EUnary:
      return "UnaryExpression";
    case DataKind.EBinary:
      return "BinaryExpression";
    case DataKind.EIf:
      return "ConditionalExpression";
    case DataKind.EDot:
      if (storeRefAsPtr<Pinned<Dot>>(data.value)!.optionalChain !== null) return "OptionalMemberExpression";
      return "MemberExpression";
    case DataKind.EIndex:
      if (storeRefAsPtr<Pinned<Index>>(data.value)!.optionalChain !== null) return "OptionalMemberExpression";
      return "MemberExpression";
    case DataKind.ECall:
      if (storeRefAsPtr<Pinned<Call>>(data.value)!.optionalChain !== null) return "OptionalCallExpression";
      return "CallExpression";
    case DataKind.ENew:
      return "NewExpression";
    case DataKind.EImport:
      return "CallExpression";
    case DataKind.EAwait:
      return "AwaitExpression";
    case DataKind.EYield:
      return "YieldExpression";
    case DataKind.ETemplate: {
      const template = data.value;
      if (storeRefAsPtr<Pinned<Template>>(template)!.tag !== null) return "TaggedTemplateExpression";
      return "TemplateLiteral";
    }
    case DataKind.EArrow:
      return "ArrowFunctionExpression";
    case DataKind.EFunction:
      return "FunctionExpression";
    case DataKind.EJsxElement:
      return "JSXElement";
    case DataKind.EClass:
      return "ClassExpression";
    case DataKind.EMissing:
      return "Hole";
    default:
      return "UnsupportedNode";
  }
}

export function convertBinaryOperator(op: Code): BinaryOperator | null {
  switch (op) {
    case Code.BinAdd:
      return BinaryOperator.Add;
    case Code.BinSub:
      return BinaryOperator.Subtract;
    case Code.BinMul:
      return BinaryOperator.Multiply;
    case Code.BinDiv:
      return BinaryOperator.Divide;
    case Code.BinRem:
      return BinaryOperator.Modulo;
    case Code.BinPow:
      return BinaryOperator.Exponent;
    case Code.BinLt:
      return BinaryOperator.LessThan;
    case Code.BinLe:
      return BinaryOperator.LessEqual;
    case Code.BinGt:
      return BinaryOperator.GreaterThan;
    case Code.BinGe:
      return BinaryOperator.GreaterEqual;
    case Code.BinIn:
      return BinaryOperator.In;
    case Code.BinInstanceof:
      return BinaryOperator.InstanceOf;
    case Code.BinShl:
      return BinaryOperator.ShiftLeft;
    case Code.BinShr:
      return BinaryOperator.ShiftRight;
    case Code.BinUShr:
      return BinaryOperator.UnsignedShiftRight;
    case Code.BinLooseEq:
      return BinaryOperator.Equal;
    case Code.BinLooseNe:
      return BinaryOperator.NotEqual;
    case Code.BinStrictEq:
      return BinaryOperator.StrictEqual;
    case Code.BinStrictNe:
      return BinaryOperator.StrictNotEqual;
    case Code.BinBitwiseOr:
      return BinaryOperator.BitwiseOr;
    case Code.BinBitwiseAnd:
      return BinaryOperator.BitwiseAnd;
    case Code.BinBitwiseXor:
      return BinaryOperator.BitwiseXor;
    default:
      return null;
  }
}

export function convertUnaryOperator(op: Code): UnaryOperator | null {
  switch (op) {
    case Code.UnPos:
      return UnaryOperator.Plus;
    case Code.UnNeg:
      return UnaryOperator.Minus;
    case Code.UnCpl:
      return UnaryOperator.BitwiseNot;
    case Code.UnNot:
      return UnaryOperator.Not;
    case Code.UnVoid:
      return UnaryOperator.Void;
    case Code.UnTypeof:
      return UnaryOperator.TypeOf;
    default:
      return null;
  }
}

export function buildTemporaryPlace(builder: Pinned<HirBuilder>, loc: SourceLocation | null): Place {
  "use inline";
  const id = builder.makeTemporary(loc);
  return new Place(/* identifier */ id, Effect.Unknown, /* reactive */ false, loc);
}

export function promoteTemporary(builder: Pinned<HirBuilder>, identifierId: IdentifierId): void {
  builder.env.promoteTemporary(identifierId);
}

export function lowerValueToTemporary(builder: Pinned<HirBuilder>, value: InstructionValue): Place {
  if (value.kind === InstructionValueKind.LoadLocal) {
    const place = value.place;
    const ident = builder.env.identifiers.room[place.identifier];
    if (ident.name === null) return place.clone();
  }
  const loc = instructionValueLoc(value);
  const place = pinned(buildTemporaryPlace(builder, loc));
  builder.push(new Instruction(/* id */ 0, /* lvalue */ place.clone(), value, loc, /* effects */ null));
  return place.moved();
}

export function lowerExpressionToTemporary(builder: Pinned<HirBuilder>, expr: Expr): Place {
  const place = pinned(lowerValueToTemporary(builder, lowerExpression(builder, expr)));
  const cast = builder.typeCastAround(expr.loc);
  if (cast === null) return place.moved();
  return lowerTypeCast(builder, place, cast);
}

/** Not inlined: what calls it calls itself along the source. */
function lowerTypeCast(builder: Pinned<HirBuilder>, value: Pinned<Place>, cast: Loc): Place {
  "use noinline";
  const cast2: InstructionValue = { kind: InstructionValueKind.TypeCastExpression, value, loc: convertLoc(cast) };
  return lowerValueToTemporary(builder, cast2);
}

export function lowerIdentifier(builder: Pinned<HirBuilder>, ref_: AstRef, loc: SourceLocation | null): Place {
  const binding = builder.resolveIdentifier(ref_, loc);
  if (binding.kind === VariableBindingKind.Identifier) return new Place(binding.identifier, Effect.Unknown, /* reactive */ false, loc);
  const variableBinding = binding as VariableBinding;
  if (variableBinding.kind === VariableBindingKind.Global) {
    const name = variableBinding.name;
    if (isText(name, "eval"))
      builder.recordError(
        new CompilerErrorDetail(
          ErrorCategory.UnsupportedSyntax,
          /* reason */ "The 'eval' function is not supported",
          /* description */ "Eval is an anti-pattern in JavaScript, and the code executed cannot be evaluated by React Compiler",
          loc,
          /* suggestions */ null,
        ),
      );
  }
  const variableBinding2 = binding as VariableBinding;
  let kind: NonLocalKind;
  switch (variableBinding2.kind) {
    case VariableBindingKind.Global:
      kind = { kind: NonLocalKindTag.Global, name: variableBinding2.name };
      break;
    case VariableBindingKind.ImportDefault:
      kind = { kind: NonLocalKindTag.ImportDefault, name: variableBinding2.name, module: variableBinding2.module };
      break;
    case VariableBindingKind.ImportSpecifier:
      kind = {
        kind: NonLocalKindTag.ImportSpecifier,
        name: variableBinding2.name,
        module: variableBinding2.module,
        imported: variableBinding2.imported,
      };
      break;
    case VariableBindingKind.ImportNamespace:
      kind = { kind: NonLocalKindTag.ImportNamespace, name: variableBinding2.name, module: variableBinding2.module };
      break;
    case VariableBindingKind.ModuleLocal:
      kind = { kind: NonLocalKindTag.ModuleLocal, name: variableBinding2.name };
      break;
    case VariableBindingKind.Identifier:
      unreachable();
  }
  const nonLocalBinding = new NonLocalBinding(ref_, kind);
  const instrValue: InstructionValue = { kind: InstructionValueKind.LoadGlobal, binding: nonLocalBinding, loc };
  return lowerValueToTemporary(builder, instrValue);
}

export function lowerArguments(builder: Pinned<HirBuilder>, args: Lasting<Expr[]>): Vec<PlaceOrSpread> {
  const result = pinned(astAllocVec<PlaceOrSpread>());
  for (const arg of args) {
    const data = arg.data;
    if (data.kind === DataKind.ESpread) {
      const spread = data.value;
      const place = pinned(lowerExpressionToTemporary(builder, storeRefAsPtr<Pinned<Spread>>(spread)!.value));
      result.push({ kind: PlaceOrSpreadKind.Spread, value: new SpreadPattern(place.moved()) });
    } else {
      const place = pinned(lowerExpressionToTemporary(builder, arg));
      result.push({ kind: PlaceOrSpreadKind.Place, value: place });
    }
  }
  return result.moved();
}

export const enum MemberPropertyKind {
  Literal,
  Computed,
}
export type MemberProperty =
  | { readonly kind: MemberPropertyKind.Literal; readonly value: PropertyLiteral }
  | { readonly kind: MemberPropertyKind.Computed; readonly value: Pinned<Place> };

class LoweredMemberExpression implements Value {
  constructor(
    readonly object: Inline<Pinned<Place>>,
    readonly property: MemberProperty,
    readonly value: InstructionValue,
  ) {}
}

/**
 * `expr` must be `EDot` or `EIndex`. The optional-chain bit is ignored here;
 * the caller decides whether to wrap this in optional-chain CFG.
 */
export function lowerMemberExpression(
  builder: Pinned<HirBuilder>,
  expr: Expr,
  loweredObject: Pinned<Place> | null,
): LoweredMemberExpression {
  const loc = convertLoc(expr.loc);
  const data = expr.data;
  if (data.kind === DataKind.EDot) {
    const d = data.value;
    const object = loweredObject ?? pinned(lowerExpressionToTemporary(builder, storeRefAsPtr<Pinned<Dot>>(d)!.target));
    if (storeRefAsPtr<Pinned<Dot>>(d)!.isImportPropertyUse) builder.env.noteImportPropertyTarget(object);
    const propLiteral: PropertyLiteral = {
      kind: PropertyLiteralKind.String,
      value: storeRefAsPtr<Pinned<Dot>>(d)!.name,
    };
    const value: InstructionValue = {
      kind: InstructionValueKind.PropertyLoad,
      object: pinned(object.clone()),
      property: propLiteral,
      loc,
    };
    return new LoweredMemberExpression(object.moved(), { kind: MemberPropertyKind.Literal, value: propLiteral }, value);
  }
  if (data.kind === DataKind.EIndex) {
    const i = data.value;
    const object = loweredObject ?? pinned(lowerExpressionToTemporary(builder, storeRefAsPtr<Pinned<Index>>(i)!.target));
    if (storeRefAsPtr<Pinned<Index>>(i)!.index.data.kind === DataKind.EPrivateIdentifier) {
      builder.recordError(
        new CompilerErrorDetail(
          ErrorCategory.Todo,
          /* reason */ "(BuildHIR::lowerMemberExpression) Handle PrivateName property",
          /* description */ null,
          loc,
          /* suggestions */ null,
        ),
      );
      return new LoweredMemberExpression(
        object.moved(),
        { kind: MemberPropertyKind.Literal, value: { kind: PropertyLiteralKind.String, value: NOTHING } },
        { kind: InstructionValueKind.UnsupportedNode, nodeType: "MemberExpression", loc },
      );
    }
    const data2 = storeRefAsPtr<Pinned<Index>>(i)!.index.data;
    if (data2.kind === DataKind.ENumber) {
      const lit = data2.value;
      const propLiteral: PropertyLiteral = { kind: PropertyLiteralKind.Number, value: newFloatValue(lit) };
      const value: InstructionValue = {
        kind: InstructionValueKind.PropertyLoad,
        object: pinned(object.clone()),
        property: propLiteral,
        loc,
      };
      return new LoweredMemberExpression(object.moved(), { kind: MemberPropertyKind.Literal, value: propLiteral }, value);
    }
    const property = pinned(lowerExpressionToTemporary(builder, storeRefAsPtr<Pinned<Index>>(i)!.index));
    const value: InstructionValue = {
      kind: InstructionValueKind.ComputedLoad,
      object: pinned(object.clone()),
      property: pinned(property.clone()),
      loc,
    };
    return new LoweredMemberExpression(object.moved(), { kind: MemberPropertyKind.Computed, value: property }, value);
  }
  throw new ThrownCompilerError(coldTodo("lower_member_expression: expected EDot/EIndex", loc));
}

export const enum IdentifierForAssignmentKind {
  Place,
  Global,
}
export type IdentifierForAssignment =
  | { readonly kind: IdentifierForAssignmentKind.Place; readonly value: Pinned<Place> }
  | { readonly kind: IdentifierForAssignmentKind.Global; readonly name: Bytes; readonly ref_: AstRef };

export const enum AssignmentStyle {
  Assignment,
  Destructure,
}

export function lowerIdentifierForAssignment(
  builder: Pinned<HirBuilder>,
  loc: SourceLocation | null,
  identLoc: SourceLocation | null,
  kind: InstructionKind,
  ref_: AstRef,
): IdentifierForAssignment | null {
  const binding = builder.resolveIdentifier(ref_, identLoc);
  if (binding.kind === VariableBindingKind.Identifier) {
    const { identifier, bindingKind } = binding;
    if (kind !== InstructionKind.Reassign) builder.setIdentifierDeclarationLoc(identifier, identLoc);
    if (bindingKind === BindingKind.Const && kind === InstructionKind.Reassign) {
      const name = builder.getHost().refName(ref_);
      builder.recordError(
        new CompilerErrorDetail(
          ErrorCategory.Syntax,
          /* reason */ "Cannot reassign a `const` variable",
          /* description */ `\`${asUtf8(name)}\` is declared as const`,
          loc,
          /* suggestions */ null,
        ),
      );
      return null;
    }
    return { kind: IdentifierForAssignmentKind.Place, value: new Place(identifier, Effect.Unknown, /* reactive */ false, loc) };
  }
  if (binding.kind === VariableBindingKind.Global) {
    const gname = binding.name;
    if (kind === InstructionKind.Reassign) return { kind: IdentifierForAssignmentKind.Global, name: gname, ref_ };
    builder.recordError(
      new CompilerErrorDetail(
        ErrorCategory.Invariant,
        /* reason */ "Could not find binding for declaration",
        /* description */ null,
        loc,
        /* suggestions */ null,
      ),
    );
    return null;
  }
  if (kind === InstructionKind.Reassign) {
    const name = builder.getHost().refName(ref_);
    return { kind: IdentifierForAssignmentKind.Global, name, ref_ };
  }
  builder.recordError(
    new CompilerErrorDetail(
      ErrorCategory.Invariant,
      /* reason */ "Could not find binding for declaration",
      /* description */ null,
      loc,
      /* suggestions */ null,
    ),
  );
  return null;
}

function assignmentTargetRef(target: Expr): AstRef | null {
  "use inline";
  const data = target.data;
  if (data.kind === DataKind.EIdentifier) return data.value;
  if (data.kind === DataKind.EImportIdentifier) return data.value;
  return null;
}

export function lowerAssignment(
  builder: Pinned<HirBuilder>,
  loc: SourceLocation | null,
  kind: InstructionKind,
  target: Expr,
  value: Pinned<Place>,
  assignmentStyle: AssignmentStyle,
): Pinned<Place> | null {
  if (!builder.env.hasStack()) throw new ThrownCompilerError(CompilerError.from(nestedTooDeeply()));
  const data = target.data;
  switch (data.kind) {
    case DataKind.EIdentifier:
    case DataKind.EImportIdentifier: {
      const ref_ = assignmentTargetRef(target)!;
      const idLoc = convertLoc(target.loc);
      const result = lowerIdentifierForAssignment(builder, loc, idLoc, kind, ref_);
      if (result === null) return null;
      if (result !== null && result.kind === IdentifierForAssignmentKind.Global) {
        const { name, ref_: ref2 } = result;
        const temp = pinned(lowerValueToTemporary(builder, { kind: InstructionValueKind.StoreGlobal, name, ref_: ref2, value, loc }));
        return temp;
      }
      if (!(result !== null && result.kind === IdentifierForAssignmentKind.Place)) unreachable();
      const place = result.value;
      if (builder.isContextIdentifier(ref_)) {
        const isHoisted = builder.env.isHoistedIdentifier(refInnerIndex(ref_));
        if (kind === InstructionKind.Const && !isHoisted)
          builder.recordError(
            new CompilerErrorDetail(
              ErrorCategory.Syntax,
              /* reason */ "Expected `const` declaration not to be reassigned",
              /* description */ null,
              loc,
              /* suggestions */ null,
            ),
          );
        if (
          kind !== InstructionKind.Const &&
          kind !== InstructionKind.Reassign &&
          kind !== InstructionKind.Let &&
          kind !== InstructionKind.Function
        ) {
          builder.recordError(
            new CompilerErrorDetail(
              ErrorCategory.Syntax,
              /* reason */ "Unexpected context variable kind",
              /* description */ null,
              loc,
              /* suggestions */ null,
            ),
          );
          const temp = pinned(lowerValueToTemporary(builder, { kind: InstructionValueKind.UnsupportedNode, nodeType: "Identifier", loc }));
          return temp;
        }
        const temp = pinned(
          lowerValueToTemporary(builder, {
            kind: InstructionValueKind.StoreContext,
            lvalue: new LValue(place.moved(), kind),
            value,
            loc,
          }),
        );
        return temp;
      }
      const temp = pinned(
        lowerValueToTemporary(builder, {
          kind: InstructionValueKind.StoreLocal,
          lvalue: new LValue(place.moved(), kind),
          value,
          typeAnnotation: null,
          loc,
        }),
      );
      return temp;
    }
    case DataKind.EDot:
    case DataKind.EIndex: {
      if (kind !== InstructionKind.Reassign) {
        builder.recordError(
          new CompilerErrorDetail(
            ErrorCategory.Invariant,
            /* reason */ "MemberExpression may only appear in an assignment expression",
            /* description */ null,
            loc,
            /* suggestions */ null,
          ),
        );
        return null;
      }
      const temp = pinned(lowerMemberStore(builder, target, value, loc));
      return temp;
    }
    case DataKind.EArray: {
      const pattern = data.value;
      const items = pinned(astAllocVec<ArrayPatternElement>());
      const followups = pinned(new Vec<[Pinned<Place>, Expr]>());
      let forceTemporaries: boolean;
      if (kind === InstructionKind.Reassign) {
        let found: boolean = false;
        for (const elem of storeRefAsPtr<EArray>(pattern)!.items.all()) {
          const ref_ = assignmentTargetRef(elem);
          if (ref_ !== null) {
            if (builder.isContextIdentifier(ref_)) {
              found = true;
              break;
            }
            if (builder.resolveIdentifier(ref_, convertLoc(elem.loc)).kind !== VariableBindingKind.Identifier) {
              found = true;
              break;
            }
          } else {
            found = true;
            break;
          }
        }
        forceTemporaries = found;
      } else {
        forceTemporaries = false;
      }
      for (const element of storeRefAsPtr<EArray>(pattern)!.items.all()) {
        const data = element.data;
        if (data.kind === DataKind.EMissing) {
          items.push({ kind: ArrayPatternElementKind.Hole });
        } else if (data.kind === DataKind.ESpread) {
          const rest = data.value;
          const restLoc = convertLoc(element.loc);
          const ref_ = assignmentTargetRef(storeRefAsPtr<Pinned<Spread>>(rest)!.value);
          if (ref_ !== null) {
            const isContext = builder.isContextIdentifier(ref_);
            const canUseDirect = !forceTemporaries && (assignmentStyle === AssignmentStyle.Assignment || !isContext);
            if (canUseDirect) {
              const lowerIdentifier = lowerIdentifierForAssignment(
                builder,
                restLoc,
                convertLoc(storeRefAsPtr<Pinned<Spread>>(rest)!.value.loc),
                kind,
                ref_,
              );
              if (lowerIdentifier !== null && lowerIdentifier.kind === IdentifierForAssignmentKind.Place) {
                const place = lowerIdentifier.value;
                items.push({ kind: ArrayPatternElementKind.Spread, value: new SpreadPattern(place.moved()) });
              } else if (lowerIdentifier !== null && lowerIdentifier.kind === IdentifierForAssignmentKind.Global) {
                const temp = pinned(buildTemporaryPlace(builder, restLoc));
                promoteTemporary(builder, temp.identifier);
                items.push({ kind: ArrayPatternElementKind.Spread, value: new SpreadPattern(temp.clone()) });
                followups.push([temp, storeRefAsPtr<Pinned<Spread>>(rest)!.value]);
              }
            } else {
              const temp = pinned(buildTemporaryPlace(builder, restLoc));
              promoteTemporary(builder, temp.identifier);
              items.push({ kind: ArrayPatternElementKind.Spread, value: new SpreadPattern(temp.clone()) });
              followups.push([temp, storeRefAsPtr<Pinned<Spread>>(rest)!.value]);
            }
          } else {
            const temp = pinned(buildTemporaryPlace(builder, restLoc));
            promoteTemporary(builder, temp.identifier);
            items.push({ kind: ArrayPatternElementKind.Spread, value: new SpreadPattern(temp.clone()) });
            followups.push([temp, storeRefAsPtr<Pinned<Spread>>(rest)!.value]);
          }
        } else {
          const ref_ = assignmentTargetRef(element);
          if (ref_ !== null) {
            const idLoc = convertLoc(element.loc);
            const isContext = builder.isContextIdentifier(ref_);
            const canUseDirect = !forceTemporaries && (assignmentStyle === AssignmentStyle.Assignment || !isContext);
            if (canUseDirect) {
              const lowerIdentifier = lowerIdentifierForAssignment(builder, idLoc, idLoc, kind, ref_);
              if (lowerIdentifier !== null && lowerIdentifier.kind === IdentifierForAssignmentKind.Place) {
                const place = lowerIdentifier.value;
                items.push({ kind: ArrayPatternElementKind.Place, value: place });
              } else if (lowerIdentifier !== null && lowerIdentifier.kind === IdentifierForAssignmentKind.Global) {
                const temp = pinned(buildTemporaryPlace(builder, idLoc));
                promoteTemporary(builder, temp.identifier);
                items.push({ kind: ArrayPatternElementKind.Place, value: pinned(temp.clone()) });
                followups.push([temp, element]);
              } else {
                items.push({ kind: ArrayPatternElementKind.Hole });
              }
            } else {
              const temp = pinned(buildTemporaryPlace(builder, idLoc));
              promoteTemporary(builder, temp.identifier);
              items.push({ kind: ArrayPatternElementKind.Place, value: pinned(temp.clone()) });
              followups.push([temp, element]);
            }
          } else {
            const elemLoc = convertLoc(element.loc);
            const temp = pinned(buildTemporaryPlace(builder, elemLoc));
            promoteTemporary(builder, temp.identifier);
            items.push({ kind: ArrayPatternElementKind.Place, value: pinned(temp.clone()) });
            followups.push([temp, element]);
          }
        }
      }
      const temporary = pinned(
        lowerValueToTemporary(builder, {
          kind: InstructionValueKind.Destructure,
          lvalue: new LValuePattern({ kind: PatternKind.Array, value: new ArrayPattern(items.moved(), convertLoc(target.loc)) }, kind),
          value,
          loc,
        }),
      );
      const places = followups.all();
      for (const [place, path] of places) {
        const followupLoc = convertLoc(path.loc) ?? loc;
        lowerAssignment(builder, followupLoc, kind, path, place, assignmentStyle);
      }
      return temporary;
    }
    case DataKind.EObject: {
      const pattern = data.value;
      const properties = pinned(astAllocVec<ObjectPropertyOrSpread>());
      const followups = pinned(new Vec<[Pinned<Place>, Expr, Expr | null]>());
      const withKeys = builder.env.config.capturedTargetsWithKeysForceTemporaries;
      let forceTemporaries: boolean;
      if (kind === InstructionKind.Reassign) {
        let found: boolean = false;
        for (const prop of storeRefAsPtr<EObject>(pattern)!.properties.all()) {
          if (prop.kind === PropertyKind.Spread) {
            found = true;
            break;
          }
          const val = prop.value;
          if (val === null) {
            found = true;
            break;
          }
          const ref_ = assignmentTargetRef(val);
          if (ref_ !== null && withKeys && (prop.flags & (1 << Property.WasShorthand)) === 0 && builder.isContextIdentifier(ref_)) {
            found = true;
            break;
          }
          if (ref_ !== null) {
            if (builder.resolveIdentifier(ref_, convertLoc(val.loc)).kind !== VariableBindingKind.Identifier) {
              found = true;
              break;
            }
          } else {
            found = true;
            break;
          }
        }
        forceTemporaries = found;
      } else {
        forceTemporaries = false;
      }
      for (const prop of storeRefAsPtr<EObject>(pattern)!.properties.all()) {
        if (prop.kind === PropertyKind.Spread) {
          const arg = prop.value;
          if (arg === null) continue;
          const restLoc = convertLoc(arg.loc);
          const ref_ = assignmentTargetRef(arg);
          if (ref_ !== null) {
            const isContext = builder.isContextIdentifier(ref_);
            const canUseDirect = !forceTemporaries && (assignmentStyle === AssignmentStyle.Assignment || !isContext);
            if (canUseDirect) {
              const lowerIdentifier = lowerIdentifierForAssignment(builder, restLoc, restLoc, kind, ref_);
              if (lowerIdentifier !== null && lowerIdentifier.kind === IdentifierForAssignmentKind.Place) {
                const place = lowerIdentifier.value;
                properties.push({ kind: ObjectPropertyOrSpreadKind.Spread, value: new SpreadPattern(place.moved()) });
              } else if (lowerIdentifier !== null && lowerIdentifier.kind === IdentifierForAssignmentKind.Global) {
                builder.recordError(
                  new CompilerErrorDetail(
                    ErrorCategory.Todo,
                    /* reason */ "Expected reassignment of globals to enable forceTemporaries",
                    /* description */ null,
                    restLoc,
                    /* suggestions */ null,
                  ),
                );
              }
            } else {
              const temp = pinned(buildTemporaryPlace(builder, restLoc));
              promoteTemporary(builder, temp.identifier);
              properties.push({ kind: ObjectPropertyOrSpreadKind.Spread, value: new SpreadPattern(temp.clone()) });
              followups.push([temp, arg, null]);
            }
          } else {
            const reason = `(BuildHIR::lowerAssignment) Handle ${expressionTypeName(arg)} rest element in ObjectPattern`;
            builder.recordError(
              new CompilerErrorDetail(ErrorCategory.Todo, reason, /* description */ null, restLoc, /* suggestions */ null),
            );
          }
          continue;
        }
        const computed = (prop.flags & (1 << Property.IsComputed)) !== 0;
        if (computed) {
          const key = prop.key;
          builder.recordError(
            new CompilerErrorDetail(
              ErrorCategory.Todo,
              /* reason */ "(BuildHIR::lowerAssignment) Handle computed properties in ObjectPattern",
              /* description */ null,
              key !== null ? convertLoc(key.loc) : null,
              /* suggestions */ null,
            ),
          );
          continue;
        }
        const keyExpr = prop.key;
        if (keyExpr === null) continue;
        const k = lowerObjectPropertyKey(builder, keyExpr, false);
        if (k === null) continue;
        const val = prop.value;
        if (val === null) continue;
        // `{a = 1} = x` parses as a Property with `initializer`; treat it
        // as `{a: a = 1}` by deferring to a followup AssignmentPattern.
        const hasDefault = prop.initializer !== null;
        const ref_ = assignmentTargetRef(val);
        if (ref_ !== null && !hasDefault) {
          const idLoc = convertLoc(val.loc);
          const isContext = builder.isContextIdentifier(ref_);
          const canUseDirect = !forceTemporaries && (assignmentStyle === AssignmentStyle.Assignment || !isContext);
          if (canUseDirect) {
            const lowerIdentifier = lowerIdentifierForAssignment(builder, idLoc, idLoc, kind, ref_);
            if (lowerIdentifier !== null && lowerIdentifier.kind === IdentifierForAssignmentKind.Place) {
              const place = lowerIdentifier.value;
              properties.push({
                kind: ObjectPropertyOrSpreadKind.Property,
                value: new ObjectProperty(k, ObjectPropertyType.Property, place.moved()),
              });
            } else if (lowerIdentifier !== null && lowerIdentifier.kind === IdentifierForAssignmentKind.Global) {
              builder.recordError(
                new CompilerErrorDetail(
                  ErrorCategory.Todo,
                  /* reason */ "Expected reassignment of globals to enable forceTemporaries",
                  /* description */ null,
                  idLoc,
                  /* suggestions */ null,
                ),
              );
            } else {
              continue;
            }
          } else {
            const temp = pinned(buildTemporaryPlace(builder, idLoc));
            promoteTemporary(builder, temp.identifier);
            properties.push({
              kind: ObjectPropertyOrSpreadKind.Property,
              value: new ObjectProperty(k, ObjectPropertyType.Property, temp.clone()),
            });
            followups.push([temp, val, null]);
          }
        } else {
          const elemLoc = convertLoc(val.loc);
          const temp = pinned(buildTemporaryPlace(builder, elemLoc));
          promoteTemporary(builder, temp.identifier);
          properties.push({
            kind: ObjectPropertyOrSpreadKind.Property,
            value: new ObjectProperty(k, ObjectPropertyType.Property, temp.clone()),
          });
          followups.push([temp, val, prop.initializer]);
        }
      }
      const temporary = pinned(
        lowerValueToTemporary(builder, {
          kind: InstructionValueKind.Destructure,
          lvalue: new LValuePattern(
            { kind: PatternKind.Object, value: new ObjectPattern(properties.moved(), convertLoc(target.loc)) },
            kind,
          ),
          value,
          loc,
        }),
      );
      const places = followups.all();
      for (const [place, path, init] of places) {
        const followupLoc = convertLoc(path.loc) ?? loc;
        const place2 = init !== null ? pinned(lowerAssignmentPatternDefault(builder, followupLoc, place, init)) : place;
        lowerAssignment(builder, followupLoc, kind, path, place2, assignmentStyle);
      }
      return temporary;
    }
    case DataKind.EBinary: {
      const b = data.value;
      if (storeRefAsPtr<Pinned<Binary>>(b)!.op === Code.BinAssign) {
        const patLoc = convertLoc(target.loc);
        const temp = pinned(lowerAssignmentPatternDefault(builder, patLoc, value, storeRefAsPtr<Pinned<Binary>>(b)!.right));
        return lowerAssignment(builder, patLoc, kind, storeRefAsPtr<Pinned<Binary>>(b)!.left, temp, assignmentStyle);
      }
      break;
    }
    case DataKind.ESpread:
      return lowerAssignment(builder, loc, kind, storeRefAsPtr<Pinned<Spread>>(data.value)!.value, value, assignmentStyle);
  }
  builder.recordError(
    new CompilerErrorDetail(
      ErrorCategory.Todo,
      /* reason */ `(BuildHIR::lowerAssignment) Handle ${expressionTypeName(target)} assignment target`,
      /* description */ null,
      loc,
      /* suggestions */ null,
    ),
  );
  return null;
}

/**
 * Port of upstream's `PatternLike::AssignmentPattern` arm: emit the
 * `value === undefined ? default : value` ternary CFG and return the
 * resolved temporary.
 */
export function lowerAssignmentPatternDefault(
  builder: Pinned<HirBuilder>,
  patLoc: SourceLocation | null,
  value: Pinned<Place>,
  default_: Expr,
): Place {
  const temp = pinned(buildTemporaryPlace(builder, patLoc));
  const testBlock = pinned(builder.reserve(BlockKind.Value));
  const continuationBlock = pinned(builder.reserve(builder.current.kind));
  let consequent: BlockId;
  try {
    consequent = builder.tryEnter(BlockKind.Value, (builder2, given) => {
      let place: Pinned<Place>;
      try {
        place = lowerReorderableExpression(builder2, default_);
      } catch (e) {
        if (!(e instanceof ThrownCompilerError)) throw e;
        throw new ThrownCompilerDiagnostic(CompilerDiagnostic.from(e.error));
      }
      let place2: Pinned<Place>;
      try {
        place2 = lowerValueToTemporary(builder2, {
          kind: InstructionValueKind.StoreLocal,
          lvalue: new LValue(temp.clone(), InstructionKind.Const),
          value: place,
          typeAnnotation: null,
          loc: patLoc,
        });
      } catch (e) {
        if (!(e instanceof ThrownCompilerError)) throw e;
        throw new ThrownCompilerDiagnostic(CompilerDiagnostic.from(e.error));
      }
      return { kind: TerminalKind.Goto, block: continuationBlock.id, variant: GotoVariant.Break, id: 0, loc: patLoc };
    });
  } catch (e) {
    if (!(e instanceof ThrownCompilerDiagnostic)) throw e;
    throw new ThrownCompilerError(CompilerError.from(e.error));
  }
  let blockId: BlockId;
  try {
    blockId = builder.tryEnter(BlockKind.Value, (builder2, given) => {
      let place: Pinned<Place>;
      try {
        place = lowerValueToTemporary(builder2, {
          kind: InstructionValueKind.StoreLocal,
          lvalue: new LValue(temp.clone(), InstructionKind.Const),
          value: pinned(value.clone()),
          typeAnnotation: null,
          loc: patLoc,
        });
      } catch (e) {
        if (!(e instanceof ThrownCompilerError)) throw e;
        throw new ThrownCompilerDiagnostic(CompilerDiagnostic.from(e.error));
      }
      return { kind: TerminalKind.Goto, block: continuationBlock.id, variant: GotoVariant.Break, id: 0, loc: patLoc };
    });
  } catch (e) {
    if (!(e instanceof ThrownCompilerDiagnostic)) throw e;
    throw new ThrownCompilerError(CompilerError.from(e.error));
  }
  builder.terminateWithContinuation(
    { kind: TerminalKind.Ternary, test: testBlock.id, fallthrough: continuationBlock.id, id: 0, loc: patLoc },
    testBlock,
  );
  const undef = pinned(
    lowerValueToTemporary(builder, { kind: InstructionValueKind.Primitive, value: { kind: PrimitiveValueKind.Undefined }, loc: patLoc }),
  );
  const test = pinned(
    lowerValueToTemporary(builder, {
      kind: InstructionValueKind.BinaryExpression,
      operator: BinaryOperator.StrictEqual,
      left: value,
      right: undef,
      loc: patLoc,
    }),
  );
  builder.terminateWithContinuation(
    { kind: TerminalKind.Branch, test, consequent, alternate: blockId, fallthrough: continuationBlock.id, id: 0, loc: patLoc },
    continuationBlock,
  );
  return temp.moved();
}

function lowerMemberStore(builder: Pinned<HirBuilder>, target: Expr, value: Pinned<Place>, loc: SourceLocation | null): Place {
  const data = target.data;
  if (data.kind === DataKind.EDot) {
    const d = data.value;
    const object = pinned(lowerExpressionToTemporary(builder, storeRefAsPtr<Pinned<Dot>>(d)!.target));
    return lowerValueToTemporary(builder, {
      kind: InstructionValueKind.PropertyStore,
      object,
      property: { kind: PropertyLiteralKind.String, value: storeRefAsPtr<Pinned<Dot>>(d)!.name },
      value,
      loc,
    });
  }
  if (data.kind === DataKind.EIndex) {
    const i = data.value;
    const object = pinned(lowerExpressionToTemporary(builder, storeRefAsPtr<Pinned<Index>>(i)!.target));
    if (storeRefAsPtr<Pinned<Index>>(i)!.index.data.kind === DataKind.EPrivateIdentifier) {
      const sourceLocation = convertLoc(storeRefAsPtr<Pinned<Index>>(i)!.index.loc);
      builder.recordError(
        new CompilerErrorDetail(
          ErrorCategory.Todo,
          /* reason */ "(BuildHIR::lowerAssignment) Expected private name to appear as a non-computed property",
          /* description */ null,
          sourceLocation,
          /* suggestions */ null,
        ),
      );
      return lowerValueToTemporary(builder, { kind: InstructionValueKind.UnsupportedNode, nodeType: "MemberExpression", loc });
    }
    const data2 = storeRefAsPtr<Pinned<Index>>(i)!.index.data;
    if (data2.kind === DataKind.ENumber) {
      const n = data2.value;
      return lowerValueToTemporary(builder, {
        kind: InstructionValueKind.PropertyStore,
        object,
        property: { kind: PropertyLiteralKind.Number, value: newFloatValue(n) },
        value,
        loc,
      });
    }
    const propertyPlace = pinned(lowerExpressionToTemporary(builder, storeRefAsPtr<Pinned<Index>>(i)!.index));
    return lowerValueToTemporary(builder, { kind: InstructionValueKind.ComputedStore, object, property: propertyPlace, value, loc });
  }
  unreachable();
}

export function lowerObjectPropertyKey(builder: Pinned<HirBuilder>, key: Expr, computed: boolean): ObjectPropertyKey | null {
  const data = key.data;
  if (data.kind === DataKind.EString) {
    const s = data.value;
    if (storeRefAsPtr<Pinned<EString>>(s)!.next === null) {
      // A rope, as in `{ ["a" + "b"]: x }`, is lowered like any other computed key.
      const name = storeRefAsPtr<Pinned<EString>>(s)!.isUtf16
        ? arenaStr(toUtf8Alloc(slice16(storeRefAsPtr<Pinned<EString>>(s)!)).bytes())
        : storeRefAsPtr<Pinned<EString>>(s)!.slice8();
      return { kind: ObjectPropertyKeyKind.String, name };
    }
  }
  if (data.kind === DataKind.ENumber) {
    const n = data.value;
    if (!computed) {
      const buf = pinned(astAllocVecWithCapacity_U8(24));
      new WriteBytesAsWrite_2(buf).writeStr(shownFloat64(n, null));
      return { kind: ObjectPropertyKeyKind.Identifier, name: buf.bytes() };
    }
  }
  if (computed) {
    const place = pinned(lowerExpressionToTemporary(builder, key));
    return { kind: ObjectPropertyKeyKind.Computed, name: place };
  }
  builder.recordError(
    new CompilerErrorDetail(
      ErrorCategory.Todo,
      /* reason */ "Unsupported key type in ObjectExpression",
      /* description */ null,
      convertLoc(key.loc),
      /* suggestions */ null,
    ),
  );
  return null;
}

function memberObject(expr: Expr): Expr {
  const data = expr.data;
  if (data.kind === DataKind.EDot) return storeRefAsPtr<Pinned<Dot>>(data.value)!.target;
  if (data.kind === DataKind.EIndex) return storeRefAsPtr<Pinned<Index>>(data.value)!.target;
  unreachable();
}

function optionalChainOf(expr: Expr): OptionalChain | null {
  const data = expr.data;
  switch (data.kind) {
    case DataKind.EDot:
      return storeRefAsPtr<Pinned<Dot>>(data.value)!.optionalChain;
    case DataKind.EIndex:
      return storeRefAsPtr<Pinned<Index>>(data.value)!.optionalChain;
    case DataKind.ECall:
      return storeRefAsPtr<Pinned<Call>>(data.value)!.optionalChain;
    default:
      return null;
  }
}

export function lowerOptionalMemberExpression(builder: Pinned<HirBuilder>, expr: Expr): InstructionValue {
  "use inline";
  const place = lowerOptionalMemberExpressionImpl(builder, expr, null)[1];
  return { kind: InstructionValueKind.LoadLocal, place, loc: place.loc };
}

/** Returns (object, value_place) pair. */
function lowerOptionalMemberExpressionImpl(
  builder: Pinned<HirBuilder>,
  expr: Expr,
  parentAlternate: BlockId | null,
): [Pinned<Place>, Pinned<Place>] {
  if (!builder.env.hasStack()) throw new ThrownCompilerError(CompilerError.from(nestedTooDeeply()));
  const optionalChain = optionalChainOf(expr);
  const optional = optionalChain !== null && optionalChain === OptionalChain.Start;
  const loc = convertLoc(expr.loc);
  const place = pinned(buildTemporaryPlace(builder, loc));
  const continuationBlock = pinned(builder.reserve(builder.current.kind));
  const continuationId = continuationBlock.id;
  const consequent = pinned(builder.reserve(BlockKind.Value));
  let alternate: BlockId;
  if (parentAlternate !== null) {
    alternate = parentAlternate;
  } else {
    let testBlock: BlockId;
    try {
      testBlock = builder.tryEnter(BlockKind.Value, (builder2, blockId) => {
        let temp: Pinned<Place>;
        try {
          temp = lowerValueToTemporary(builder2, {
            kind: InstructionValueKind.Primitive,
            value: { kind: PrimitiveValueKind.Undefined },
            loc,
          });
        } catch (e) {
          if (!(e instanceof ThrownCompilerError)) throw e;
          throw new ThrownCompilerDiagnostic(CompilerDiagnostic.from(e.error));
        }
        let place3: Pinned<Place>;
        try {
          place3 = lowerValueToTemporary(builder2, {
            kind: InstructionValueKind.StoreLocal,
            lvalue: new LValue(place.clone(), InstructionKind.Const),
            value: temp,
            typeAnnotation: null,
            loc,
          });
        } catch (e) {
          if (!(e instanceof ThrownCompilerError)) throw e;
          throw new ThrownCompilerDiagnostic(CompilerDiagnostic.from(e.error));
        }
        return { kind: TerminalKind.Goto, block: continuationId, variant: GotoVariant.Break, id: 0, loc };
      });
    } catch (e) {
      if (!(e instanceof ThrownCompilerDiagnostic)) throw e;
      throw new ThrownCompilerError(CompilerError.from(e.error));
    }
    alternate = testBlock;
  }
  const alternate2 = alternate;
  let object: Pinned<Place> | null = null as Pinned<Place> | null;
  let testBlock: BlockId;
  try {
    testBlock = builder.tryEnter(BlockKind.Value, (builder2, blockId) => {
      const objExpr = memberObject(expr);
      const data = objExpr.data;
      const optionalChain = optionalChainOf(objExpr);
      if ((data.kind === DataKind.EDot || data.kind === DataKind.EIndex) && optionalChain !== null) {
        let place: [Pinned<Place>, Pinned<Place>];
        try {
          place = lowerOptionalMemberExpressionImpl(builder2, objExpr, alternate2);
        } catch (e) {
          if (!(e instanceof ThrownCompilerError)) throw e;
          throw new ThrownCompilerDiagnostic(CompilerDiagnostic.from(e.error));
        }
        const obj = place[0];
        object = place[1];
      } else if (data.kind === DataKind.ECall && optionalChain !== null) {
        let instructionValue: InstructionValue;
        try {
          instructionValue = lowerOptionalCallExpressionImpl(builder2, objExpr, alternate2);
        } catch (e) {
          if (!(e instanceof ThrownCompilerError)) throw e;
          throw new ThrownCompilerDiagnostic(CompilerDiagnostic.from(e.error));
        }
        let place: Pinned<Place>;
        try {
          place = lowerValueToTemporary(builder2, instructionValue);
        } catch (e) {
          if (!(e instanceof ThrownCompilerError)) throw e;
          throw new ThrownCompilerDiagnostic(CompilerDiagnostic.from(e.error));
        }
        object = place;
      } else {
        let place: Pinned<Place>;
        try {
          place = lowerExpressionToTemporary(builder2, objExpr);
        } catch (e) {
          if (!(e instanceof ThrownCompilerError)) throw e;
          throw new ThrownCompilerDiagnostic(CompilerDiagnostic.from(e.error));
        }
        object = place as Pinned<Place> | null;
      }
      const testPlace = pinned(object!.clone());
      return {
        kind: TerminalKind.Branch,
        test: testPlace,
        consequent: consequent.id,
        alternate: alternate2,
        fallthrough: continuationId,
        id: 0,
        loc,
      };
    });
  } catch (e) {
    if (!(e instanceof ThrownCompilerDiagnostic)) throw e;
    throw new ThrownCompilerError(CompilerError.from(e.error));
  }
  const obj = object!;
  try {
    builder.tryEnterReserved(consequent, builder2 => {
      let loweredMemberExpression: Pinned<LoweredMemberExpression>;
      try {
        loweredMemberExpression = lowerMemberExpression(builder2, expr, obj.clone());
      } catch (e) {
        if (!(e instanceof ThrownCompilerError)) throw e;
        throw new ThrownCompilerDiagnostic(CompilerDiagnostic.from(e.error));
      }
      let temp: Pinned<Place>;
      try {
        temp = lowerValueToTemporary(builder2, loweredMemberExpression.value);
      } catch (e) {
        if (!(e instanceof ThrownCompilerError)) throw e;
        throw new ThrownCompilerDiagnostic(CompilerDiagnostic.from(e.error));
      }
      let place3: Pinned<Place>;
      try {
        place3 = lowerValueToTemporary(builder2, {
          kind: InstructionValueKind.StoreLocal,
          lvalue: new LValue(place.clone(), InstructionKind.Const),
          value: temp,
          typeAnnotation: null,
          loc,
        });
      } catch (e) {
        if (!(e instanceof ThrownCompilerError)) throw e;
        throw new ThrownCompilerDiagnostic(CompilerDiagnostic.from(e.error));
      }
      return { kind: TerminalKind.Goto, block: continuationId, variant: GotoVariant.Break, id: 0, loc };
    });
  } catch (e) {
    if (!(e instanceof ThrownCompilerDiagnostic)) throw e;
    throw new ThrownCompilerError(CompilerError.from(e.error));
  }
  builder.terminateWithContinuation(
    { kind: TerminalKind.Optional, optional, test: testBlock, fallthrough: continuationId, id: 0, loc },
    continuationBlock,
  );
  return [obj, place];
}

export function lowerOptionalCallExpression(builder: Pinned<HirBuilder>, expr: Expr): InstructionValue {
  return lowerOptionalCallExpressionImpl(builder, expr, null);
}

function lowerOptionalCallExpressionImpl(builder: Pinned<HirBuilder>, expr: Expr, parentAlternate: BlockId | null): InstructionValue {
  if (!builder.env.hasStack()) throw new ThrownCompilerError(CompilerError.from(nestedTooDeeply()));
  const data = expr.data;
  if (data.kind !== DataKind.ECall)
    throw new ThrownCompilerError(coldTodo("lower_optional_call_expression: expected ECall", convertLoc(expr.loc)));
  const call = data.value;
  const optionalChain = storeRefAsPtr<Pinned<Call>>(call)!.optionalChain;
  const optional = optionalChain !== null && optionalChain === OptionalChain.Start;
  const loc = convertLoc(expr.loc);
  const place = pinned(buildTemporaryPlace(builder, loc));
  const continuationBlock = pinned(builder.reserve(builder.current.kind));
  const continuationId = continuationBlock.id;
  const consequent = pinned(builder.reserve(BlockKind.Value));
  let alternate: BlockId;
  if (parentAlternate !== null) {
    alternate = parentAlternate;
  } else {
    let testBlock: BlockId;
    try {
      testBlock = builder.tryEnter(BlockKind.Value, (builder2, blockId) => {
        let temp: Pinned<Place>;
        try {
          temp = lowerValueToTemporary(builder2, {
            kind: InstructionValueKind.Primitive,
            value: { kind: PrimitiveValueKind.Undefined },
            loc,
          });
        } catch (e) {
          if (!(e instanceof ThrownCompilerError)) throw e;
          throw new ThrownCompilerDiagnostic(CompilerDiagnostic.from(e.error));
        }
        let place3: Pinned<Place>;
        try {
          place3 = lowerValueToTemporary(builder2, {
            kind: InstructionValueKind.StoreLocal,
            lvalue: new LValue(place.clone(), InstructionKind.Const),
            value: temp,
            typeAnnotation: null,
            loc,
          });
        } catch (e) {
          if (!(e instanceof ThrownCompilerError)) throw e;
          throw new ThrownCompilerDiagnostic(CompilerDiagnostic.from(e.error));
        }
        return { kind: TerminalKind.Goto, block: continuationId, variant: GotoVariant.Break, id: 0, loc };
      });
    } catch (e) {
      if (!(e instanceof ThrownCompilerDiagnostic)) throw e;
      throw new ThrownCompilerError(CompilerError.from(e.error));
    }
    alternate = testBlock;
  }
  const alternate2 = alternate;
  let calleeInfo: CalleeInfo | null = null as CalleeInfo | null;
  let testBlock: BlockId;
  try {
    testBlock = builder.tryEnter(BlockKind.Value, (builder2, blockId) => {
      const callee = storeRefAsPtr<Pinned<Call>>(call)!.target;
      const data = callee.data;
      const optionalChain = optionalChainOf(callee);
      if (data.kind === DataKind.ECall && optionalChain !== null) {
        let instructionValue: InstructionValue;
        try {
          instructionValue = lowerOptionalCallExpressionImpl(builder2, callee, alternate2);
        } catch (e) {
          if (!(e instanceof ThrownCompilerError)) throw e;
          throw new ThrownCompilerDiagnostic(CompilerDiagnostic.from(e.error));
        }
        let place: Pinned<Place>;
        try {
          place = lowerValueToTemporary(builder2, instructionValue);
        } catch (e) {
          if (!(e instanceof ThrownCompilerError)) throw e;
          throw new ThrownCompilerDiagnostic(CompilerDiagnostic.from(e.error));
        }
        calleeInfo = { kind: CalleeInfoKind.CallExpression, callee: place } as CalleeInfo | null;
      } else if ((data.kind === DataKind.EDot || data.kind === DataKind.EIndex) && optionalChain !== null) {
        let place: [Pinned<Place>, Pinned<Place>];
        try {
          place = lowerOptionalMemberExpressionImpl(builder2, callee, alternate2);
        } catch (e) {
          if (!(e instanceof ThrownCompilerError)) throw e;
          throw new ThrownCompilerDiagnostic(CompilerDiagnostic.from(e.error));
        }
        const obj = place[0];
        calleeInfo = { kind: CalleeInfoKind.MethodCall, receiver: obj, property: place[1] } as CalleeInfo | null;
      } else if ((data.kind === DataKind.EDot || data.kind === DataKind.EIndex) && optionalChain === null) {
        let loweredMemberExpression: Pinned<LoweredMemberExpression>;
        try {
          loweredMemberExpression = lowerMemberExpression(builder2, callee, null);
        } catch (e) {
          if (!(e instanceof ThrownCompilerError)) throw e;
          throw new ThrownCompilerDiagnostic(CompilerDiagnostic.from(e.error));
        }
        let place: Pinned<Place>;
        try {
          place = lowerValueToTemporary(builder2, loweredMemberExpression.value);
        } catch (e) {
          if (!(e instanceof ThrownCompilerError)) throw e;
          throw new ThrownCompilerDiagnostic(CompilerDiagnostic.from(e.error));
        }
        calleeInfo = {
          kind: CalleeInfoKind.MethodCall,
          receiver: pinned(loweredMemberExpression.object.moved()),
          property: place,
        } as CalleeInfo | null;
      } else {
        let place: Pinned<Place>;
        try {
          place = lowerExpressionToTemporary(builder2, callee);
        } catch (e) {
          if (!(e instanceof ThrownCompilerError)) throw e;
          throw new ThrownCompilerDiagnostic(CompilerDiagnostic.from(e.error));
        }
        calleeInfo = { kind: CalleeInfoKind.CallExpression, callee: place } as CalleeInfo | null;
      }
      const calleeInfo2 = calleeInfo!;
      const testPlace: Pinned<Place> =
        calleeInfo2.kind === CalleeInfoKind.CallExpression ? calleeInfo2.callee.clone() : calleeInfo2.property.clone();
      return {
        kind: TerminalKind.Branch,
        test: testPlace,
        consequent: consequent.id,
        alternate: alternate2,
        fallthrough: continuationId,
        id: 0,
        loc,
      };
    });
  } catch (e) {
    if (!(e instanceof ThrownCompilerDiagnostic)) throw e;
    throw new ThrownCompilerError(CompilerError.from(e.error));
  }
  try {
    builder.tryEnterReserved(consequent, builder2 => {
      let placeOrSpreads: Pinned<Vec<PlaceOrSpread>>;
      try {
        placeOrSpreads = lowerArguments(builder2, storeRefAsPtr<Pinned<Call>>(call)!.args.all());
      } catch (e) {
        if (!(e instanceof ThrownCompilerError)) throw e;
        throw new ThrownCompilerDiagnostic(CompilerDiagnostic.from(e.error));
      }
      const temp = pinned(buildTemporaryPlace(builder2, loc));
      const calleeInfo2 = calleeInfo!;
      if (calleeInfo2.kind === CalleeInfoKind.CallExpression) {
        const callee = calleeInfo2.callee;
        builder2.push(
          new Instruction(
            /* id */ 0,
            /* lvalue */ temp.clone(),
            {
              kind: InstructionValueKind.CallExpression,
              callee: pinned(callee.clone()),
              args: placeOrSpreads,
              bunKind: storeRefAsPtr<Pinned<Call>>(call)!.kind,
              loc,
            },
            loc,
            /* effects */ null,
          ),
        );
      } else {
        const { receiver, property } = calleeInfo2;
        builder2.push(
          new Instruction(
            /* id */ 0,
            /* lvalue */ temp.clone(),
            {
              kind: InstructionValueKind.MethodCall,
              receiver: pinned(receiver.clone()),
              property: pinned(property.clone()),
              args: placeOrSpreads,
              loc,
            },
            loc,
            /* effects */ null,
          ),
        );
      }
      let calleePlace: Pinned<Place>;
      try {
        calleePlace = lowerValueToTemporary(builder2, {
          kind: InstructionValueKind.StoreLocal,
          lvalue: new LValue(place.clone(), InstructionKind.Const),
          value: temp,
          typeAnnotation: null,
          loc,
        });
      } catch (e) {
        if (!(e instanceof ThrownCompilerError)) throw e;
        throw new ThrownCompilerDiagnostic(CompilerDiagnostic.from(e.error));
      }
      return { kind: TerminalKind.Goto, block: continuationId, variant: GotoVariant.Break, id: 0, loc };
    });
  } catch (e) {
    if (!(e instanceof ThrownCompilerDiagnostic)) throw e;
    throw new ThrownCompilerError(CompilerError.from(e.error));
  }
  builder.terminateWithContinuation(
    { kind: TerminalKind.Optional, optional, test: testBlock, fallthrough: continuationId, id: 0, loc },
    continuationBlock,
  );
  return { kind: InstructionValueKind.LoadLocal, place, loc: place.loc };
}

const enum CalleeInfoKind {
  CallExpression,
  MethodCall,
}
type CalleeInfo =
  | { readonly kind: CalleeInfoKind.CallExpression; readonly callee: Pinned<Place> }
  | { readonly kind: CalleeInfoKind.MethodCall; readonly receiver: Pinned<Place>; readonly property: Pinned<Place> };

// From src/react_compiler/lowering/build_hir/helpers.rs:
// Port of build_hir.rs lines 1–662 and 4362–5509 — see mod.rs.
