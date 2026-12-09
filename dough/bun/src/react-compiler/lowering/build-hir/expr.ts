"use on demand";
"use among threads";
import { zeros } from "../../../../rust/buf.ts";
import { type Bytes, storeWtf8 } from "../../../../rust/bytes.ts";
import { holdsFor, unreachable } from "../../../../rust/core.ts";
import { asUtf8 } from "../../../../rust/highway.ts";
import { pinned } from "../../../../rust/vec.ts";
import { ch, latin1, letters } from "dough";
import {
  type Arrow,
  type Await,
  type Binary,
  type Call,
  CallKind,
  type Dot,
  type EArray,
  type EFunction,
  type EObject,
  type ERegExp,
  type EString,
  type If,
  type Import,
  type Index,
  type InlinedEnum,
  type New,
  SpecialKind,
  type Spread,
  type Template,
  type TemplateContents,
  TemplateContentsKind,
  UNARY_FLAGS_WAS_ORIGINALLY_DELETE_OF_IDENTIFIER_OR_PROPERTY_ACCESS,
  type Unary,
} from "../../../ast/e.ts";
import { DataKind as AstExprDataKind, type Expr } from "../../../ast/expr.ts";
import { PropertyKind } from "../../../ast/g.ts";
import { type AstRef, type Loc, Property, REF_NONE, refInnerIndex } from "../../../ast/index.ts";
import { storeRefAsPtr, storeRefGet } from "../../../ast/nodes.ts";
import { Code } from "../../../ast/op.ts";
import type { Return } from "../../../ast/s.ts";
import { DataKind as AstStmtDataKind } from "../../../ast/stmt.ts";
import { Kind } from "../../../ast/symbol.ts";
import {
  astAllocVec,
  astAllocVecWithCapacity,
  astAllocVecWithCapacity_HirPlace,
  astAllocVecWithCapacity_U8,
} from "../../../bun-alloc/index.ts";
import { containsChar } from "../../../bun-core/string/immutable.ts";
import { ThrownDecodeUtf16Error } from "../../../common/records.ts";
import { vecFromIter_PlaceOrSpreadVecPlaceOrSpreadAstAlloc } from "../../../model/alloc/ast-alloc.ts";
import { len, slice16 } from "../../../model/ast/e.ts";
import { DecodeUtf16 } from "../../../model/core/char/decode.ts";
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
import { jsStringFromWtf8Bytes } from "../../diagnostics/js-string.ts";
import {
  type ArrayElement,
  ArrayElementKind,
  BinaryOperator,
  BindingKind,
  type BlockId,
  BlockKind,
  Effect,
  FunctionExpressionType,
  GotoVariant,
  Instruction,
  InstructionKind,
  type InstructionValue,
  InstructionValueKind,
  LValue,
  LogicalOperator,
  NonLocalBinding,
  NonLocalKindTag,
  ObjectProperty,
  type ObjectPropertyOrSpread,
  ObjectPropertyOrSpreadKind,
  ObjectPropertyType,
  Place,
  type PlaceOrSpread,
  PlaceOrSpreadKind,
  PrimitiveValueKind,
  PropertyLiteralKind,
  SpreadPattern,
  TemplateQuasi,
  TerminalKind,
  UpdateOperator,
  VariableBindingKind,
  newFloatValue,
} from "../../hir/index.ts";
import { lowerFunctionToValue, lowerObjectMethod } from "./function.ts";
import {
  AssignmentStyle,
  MemberPropertyKind,
  buildTemporaryPlace,
  convertBinaryOperator,
  convertUnaryOperator,
  expressionTypeName,
  lowerArguments,
  lowerAssignment,
  lowerExpressionToTemporary,
  lowerIdentifier,
  lowerMemberExpression,
  lowerObjectPropertyKey,
  lowerOptionalCallExpression,
  lowerOptionalMemberExpression,
  lowerValueToTemporary,
} from "./helpers.ts";
import { lowerJsxCall } from "./jsx.ts";
import { FunctionNodeKind, type HirBuilder, convertLoc } from "../hir-builder.ts";
import { nestedTooDeeply } from "../index.ts";

export function lowerExpression(builder: Pinned<HirBuilder>, expr: Expr): InstructionValue {
  if (!builder.env.hasStack()) throw new ThrownCompilerError(CompilerError.from(nestedTooDeeply()));
  const loc = convertLoc(expr.loc);
  const data = expr.data;
  switch (data.kind) {
    case AstExprDataKind.EObjectJSON:
    case AstExprDataKind.EArrayJSON:
      return unsupportedNode("JSONValue", loc);
    case AstExprDataKind.EIdentifier: {
      const ident = data.value;
      return lowerIdentifierReference(builder, ident, loc);
    }
    case AstExprDataKind.EImportIdentifier: {
      const ident = data.value;
      return lowerIdentifierReference(builder, ident, loc);
    }
    case AstExprDataKind.ENull:
      return { kind: InstructionValueKind.Primitive, value: { kind: PrimitiveValueKind.Null }, loc };
    case AstExprDataKind.EBoolean: {
      const lit = data.value;
      return { kind: InstructionValueKind.Primitive, value: { kind: PrimitiveValueKind.Boolean, value: lit }, loc };
    }
    case AstExprDataKind.ENumber: {
      const lit = data.value;
      return { kind: InstructionValueKind.Primitive, value: { kind: PrimitiveValueKind.Number, value: newFloatValue(lit) }, loc };
    }
    case AstExprDataKind.EString: {
      const lit = data.value;
      return { kind: InstructionValueKind.Primitive, value: { kind: PrimitiveValueKind.String, value: convertJsString(lit) }, loc };
    }
    case AstExprDataKind.EUndefined: {
      const place = pinned(
        lowerValueToTemporary(builder, {
          kind: InstructionValueKind.LoadGlobal,
          binding: new NonLocalBinding(REF_NONE, { kind: NonLocalKindTag.Global, name: letters("undefined") }),
          loc,
        }),
      );
      return { kind: InstructionValueKind.LoadLocal, place, loc };
    }
    case AstExprDataKind.EBinary: {
      const bin = data.value;
      return lowerBinary(builder, storeRefAsPtr<Pinned<Binary>>(bin)!, expr.loc);
    }
    case AstExprDataKind.EUnary: {
      const unary = data.value;
      return lowerUnary(builder, storeRefAsPtr<Pinned<Unary>>(unary)!, expr.loc);
    }
    case AstExprDataKind.ECall: {
      const call = data.value;
      if (storeRefAsPtr<Pinned<Call>>(call)!.wasJsxElement) return lowerJsxCall(builder, storeRefAsPtr<Pinned<Call>>(call)!, expr.loc);
      if (storeRefAsPtr<Pinned<Call>>(call)!.optionalChain !== null) return lowerOptionalCallExpression(builder, expr);
      // Check if callee is a MemberExpression => MethodCall
      const data2 = storeRefAsPtr<Pinned<Call>>(call)!.target.data;
      const x = data2.kind === AstExprDataKind.EDot && storeRefAsPtr<Pinned<Dot>>(data2.value)!.optionalChain === null;
      const isMember2 =
        x ||
        holdsFor(
          storeRefAsPtr<Pinned<Call>>(call)!.target.data,
          data => data.kind === AstExprDataKind.EIndex && storeRefAsPtr<Pinned<Index>>(data.value)!.optionalChain === null,
        );
      if (isMember2) {
        const lowered = pinned(lowerMemberExpression(builder, storeRefAsPtr<Pinned<Call>>(call)!.target, null));
        const property = pinned(lowerValueToTemporary(builder, lowered.value));
        const args = pinned(
          vecFromIter_PlaceOrSpreadVecPlaceOrSpreadAstAlloc(lowerArguments(builder, storeRefAsPtr<Pinned<Call>>(call)!.args.all())),
        );
        return { kind: InstructionValueKind.MethodCall, receiver: pinned(lowered.object.moved()), property, args, loc };
      }
      const callee = pinned(lowerExpressionToTemporary(builder, storeRefAsPtr<Pinned<Call>>(call)!.target));
      const args = pinned(
        vecFromIter_PlaceOrSpreadVecPlaceOrSpreadAstAlloc(lowerArguments(builder, storeRefAsPtr<Pinned<Call>>(call)!.args.all())),
      );
      return { kind: InstructionValueKind.CallExpression, callee, args, bunKind: storeRefAsPtr<Pinned<Call>>(call)!.kind, loc };
    }
    case AstExprDataKind.EDot: {
      if (storeRefAsPtr<Pinned<Dot>>(data.value)!.optionalChain !== null) return lowerOptionalMemberExpression(builder, expr);
      const lowered = pinned(lowerMemberExpression(builder, expr, null));
      return lowered.value;
    }
    case AstExprDataKind.EIndex: {
      if (storeRefAsPtr<Pinned<Index>>(data.value)!.optionalChain !== null) return lowerOptionalMemberExpression(builder, expr);
      const lowered = pinned(lowerMemberExpression(builder, expr, null));
      return lowered.value;
    }
    case AstExprDataKind.EIf: {
      const cond = data.value;
      return lowerConditional(builder, storeRefAsPtr<Pinned<If>>(cond)!, loc);
    }
    case AstExprDataKind.EArrow: {
      const a = data.value;
      try {
        return lowerFunctionToValue(
          builder,
          { kind: FunctionNodeKind.Arrow, value: storeRefAsPtr<Pinned<Arrow>>(a)! },
          expr.loc,
          FunctionExpressionType.ArrowFunctionExpression,
        );
      } catch (e) {
        if (!(e instanceof ThrownCompilerDiagnostic)) throw e;
        throw new ThrownCompilerError(CompilerError.from(e.error));
      }
    }
    case AstExprDataKind.EFunction: {
      const f = data.value;
      try {
        return lowerFunctionToValue(
          builder,
          { kind: FunctionNodeKind.Function, value: storeRefAsPtr<Pinned<EFunction>>(f)!.func },
          expr.loc,
          FunctionExpressionType.FunctionExpression,
        );
      } catch (e) {
        if (!(e instanceof ThrownCompilerDiagnostic)) throw e;
        throw new ThrownCompilerError(CompilerError.from(e.error));
      }
    }
    case AstExprDataKind.EObject: {
      const obj = data.value;
      const properties = pinned(astAllocVec<ObjectPropertyOrSpread>());
      for (const prop of storeRefAsPtr<EObject>(obj)!.properties.all()) {
        if (prop.kind === PropertyKind.Spread) {
          const value = prop.value;
          if (value === null) throw new ThrownCompilerError(coldTodo("spread without value", loc));
          const place = pinned(lowerExpressionToTemporary(builder, value));
          properties.push({ kind: ObjectPropertyOrSpreadKind.Spread, value: new SpreadPattern(place.moved()) });
          continue;
        }
        const isMethod =
          (prop.flags & (1 << Property.IsMethod)) !== 0 ||
          holdsFor(prop.kind as PropertyKind, kind => kind === PropertyKind.Get || kind === PropertyKind.Set);
        if (isMethod) {
          const prop2 = lowerObjectMethod(builder, prop);
          if (prop2 !== null) properties.push({ kind: ObjectPropertyOrSpreadKind.Property, value: prop2 });
          continue;
        }
        const keyExpr = prop.key;
        if (keyExpr === null) throw new ThrownCompilerError(coldTodo("object property without key", loc));
        const computed = (prop.flags & (1 << Property.IsComputed)) !== 0;
        const k = lowerObjectPropertyKey(builder, keyExpr, computed);
        if (k === null) continue;
        const valueExpr = prop.value;
        if (valueExpr === null) throw new ThrownCompilerError(coldTodo("object property without value", loc));
        properties.push({
          kind: ObjectPropertyOrSpreadKind.Property,
          value: new ObjectProperty(k, ObjectPropertyType.Property, lowerExpressionToTemporary(builder, valueExpr).moved()),
        });
      }
      return { kind: InstructionValueKind.ObjectExpression, properties, loc };
    }
    case AstExprDataKind.EArray: {
      const arr = data.value;
      const elements = pinned(astAllocVec<ArrayElement>());
      for (const element of storeRefAsPtr<EArray>(arr)!.items.all()) {
        const data = element.data;
        if (data.kind === AstExprDataKind.EMissing) {
          elements.push({ kind: ArrayElementKind.Hole });
        } else if (data.kind === AstExprDataKind.ESpread) {
          const spread = data.value;
          const place = pinned(lowerExpressionToTemporary(builder, storeRefAsPtr<Pinned<Spread>>(spread)!.value));
          elements.push({ kind: ArrayElementKind.Spread, value: new SpreadPattern(place.moved()) });
        } else {
          const place = pinned(lowerExpressionToTemporary(builder, element));
          elements.push({ kind: ArrayElementKind.Place, value: place });
        }
      }
      return { kind: InstructionValueKind.ArrayExpression, elements, loc };
    }
    case AstExprDataKind.ENew: {
      const newExpr = data.value;
      const callee = pinned(lowerExpressionToTemporary(builder, storeRefAsPtr<Pinned<New>>(newExpr)!.target));
      const args = pinned(
        vecFromIter_PlaceOrSpreadVecPlaceOrSpreadAstAlloc(lowerArguments(builder, storeRefAsPtr<Pinned<New>>(newExpr)!.args.all())),
      );
      return { kind: InstructionValueKind.NewExpression, callee, args, loc };
    }
    case AstExprDataKind.ETemplate: {
      const tmpl = data.value;
      return lowerTemplate(builder, storeRefAsPtr<Pinned<Template>>(tmpl)!, loc);
    }
    case AstExprDataKind.EAwait: {
      const awaitExpr = data.value;
      return {
        kind: InstructionValueKind.Await,
        value: lowerExpressionToTemporary(builder, storeRefAsPtr<Pinned<Await>>(awaitExpr)!.value),
        loc,
      };
    }
    case AstExprDataKind.EYield:
      builder.recordError(
        new CompilerErrorDetail(
          ErrorCategory.Todo,
          /* reason */ "(BuildHIR::lowerExpression) Handle YieldExpression expressions",
          /* description */ null,
          loc,
          /* suggestions */ null,
        ),
      );
      return unsupportedNode("YieldExpression", loc);
    case AstExprDataKind.ESpread: {
      const spread = data.value;
      return lowerExpression(builder, storeRefAsPtr<Pinned<Spread>>(spread)!.value);
    }
    case AstExprDataKind.EImportMeta:
      return { kind: InstructionValueKind.MetaProperty, meta: "import", property: "meta", loc };
    case AstExprDataKind.ENewTarget:
      builder.recordError(
        new CompilerErrorDetail(
          ErrorCategory.Todo,
          /* reason */ "(BuildHIR::lowerExpression) Handle MetaProperty expressions other than import.meta",
          /* description */ null,
          loc,
          /* suggestions */ null,
        ),
      );
      return unsupportedNode("MetaProperty", loc);
    case AstExprDataKind.EClass:
      builder.recordError(
        new CompilerErrorDetail(
          ErrorCategory.Todo,
          /* reason */ "(BuildHIR::lowerExpression) Handle ClassExpression expressions",
          /* description */ null,
          loc,
          /* suggestions */ null,
        ),
      );
      return unsupportedNode("ClassExpression", loc);
    case AstExprDataKind.EPrivateIdentifier:
      builder.recordError(
        new CompilerErrorDetail(
          ErrorCategory.Todo,
          /* reason */ "(BuildHIR::lowerExpression) Handle PrivateName expressions",
          /* description */ null,
          loc,
          /* suggestions */ null,
        ),
      );
      return unsupportedNode("PrivateName", loc);
    case AstExprDataKind.ESuper:
      builder.recordError(
        new CompilerErrorDetail(
          ErrorCategory.Todo,
          /* reason */ "(BuildHIR::lowerExpression) Handle Super expressions",
          /* description */ null,
          loc,
          /* suggestions */ null,
        ),
      );
      return unsupportedNode("Super", loc);
    case AstExprDataKind.EImport: {
      const i = data.value;
      const callee = pinned(
        lowerValueToTemporary(builder, {
          kind: InstructionValueKind.LoadGlobal,
          binding: new NonLocalBinding(REF_NONE, { kind: NonLocalKindTag.BunOpaque, value: expr }),
          loc,
        }),
      );
      const args = pinned(astAllocVec<PlaceOrSpread>());
      args.push({
        kind: PlaceOrSpreadKind.Place,
        value: lowerExpressionToTemporary(builder, storeRefAsPtr<Pinned<Import>>(i)!.expr),
      });
      if (storeRefAsPtr<Pinned<Import>>(i)!.options.data.kind !== AstExprDataKind.EMissing) {
        args.push({
          kind: PlaceOrSpreadKind.Place,
          value: lowerExpressionToTemporary(builder, storeRefAsPtr<Pinned<Import>>(i)!.options),
        });
      }
      return { kind: InstructionValueKind.CallExpression, callee, args, bunKind: CallKind.Plain, loc };
    }
    case AstExprDataKind.EThis:
      builder.recordError(
        new CompilerErrorDetail(
          ErrorCategory.Todo,
          /* reason */ "(BuildHIR::lowerExpression) Handle ThisExpression expressions",
          /* description */ null,
          loc,
          /* suggestions */ null,
        ),
      );
      return unsupportedNode("ThisExpression", loc);
    case AstExprDataKind.EJsxElement:
      builder.recordError(
        new CompilerErrorDetail(
          ErrorCategory.Todo,
          /* reason */ "(BuildHIR::lowerExpression) EJsxElement should be lowered before React Compiler",
          /* description */ null,
          loc,
          /* suggestions */ null,
        ),
      );
      return unsupportedNode("JSXElement", loc);
    case AstExprDataKind.EBigInt:
      builder.recordError(
        new CompilerErrorDetail(
          ErrorCategory.Todo,
          /* reason */ "(BuildHIR::lowerExpression) Handle BigIntLiteral expressions",
          /* description */ null,
          loc,
          /* suggestions */ null,
        ),
      );
      return unsupportedNode("BigIntLiteral", loc);
    case AstExprDataKind.ERegExp: {
      const re = data.value;
      return {
        kind: InstructionValueKind.RegExpLiteral,
        pattern: storeRefAsPtr<Pinned<ERegExp>>(re)!.pattern(),
        flags: storeRefAsPtr<Pinned<ERegExp>>(re)!.flags(),
        loc,
      };
    }
    case AstExprDataKind.EInlinedEnum:
      return lowerExpression(builder, storeRefAsPtr<Pinned<InlinedEnum>>(data.value)!.value);
    case AstExprDataKind.EBranchBoolean: {
      const lit = data.value;
      return { kind: InstructionValueKind.Primitive, value: { kind: PrimitiveValueKind.Boolean, value: lit }, loc };
    }
    case AstExprDataKind.ERequireCallTarget:
    case AstExprDataKind.ERequireResolveCallTarget:
    case AstExprDataKind.ERequireString:
    case AstExprDataKind.ERequireResolveString:
    case AstExprDataKind.EImportMetaMain:
    case AstExprDataKind.ERequireMain:
      return {
        kind: InstructionValueKind.LoadGlobal,
        binding: new NonLocalBinding(REF_NONE, { kind: NonLocalKindTag.BunOpaque, value: expr }),
        loc,
      };
    case AstExprDataKind.ESpecial: {
      const special = data.value;
      switch (special.kind) {
        case SpecialKind.ModuleExports:
        case SpecialKind.ResolvedSpecifierString:
          return {
            kind: InstructionValueKind.LoadGlobal,
            binding: new NonLocalBinding(REF_NONE, { kind: NonLocalKindTag.BunOpaque, value: expr }),
            loc,
          };
        case SpecialKind.HotEnabled:
        case SpecialKind.HotDisabled:
        case SpecialKind.HotData:
        case SpecialKind.HotAccept:
        case SpecialKind.HotAcceptVisited:
          throw new ThrownCompilerError(todoErr("ESpecial", loc));
      }
      unreachable();
    }
    case AstExprDataKind.EMissing:
      throw new ThrownCompilerError(todoErr("EMissing", loc));
    case AstExprDataKind.ECommonjsExportIdentifier:
      throw new ThrownCompilerError(todoErr("ECommonjsExportIdentifier", loc));
    case AstExprDataKind.ENameOfSymbol:
      throw new ThrownCompilerError(todoErr("ENameOfSymbol", loc));
  }
}

function lowerIdentifierReference(builder: Pinned<HirBuilder>, ref_: AstRef, loc: SourceLocation | null): InstructionValue {
  "use inline";
  const place = pinned(lowerIdentifier(builder, ref_, loc));
  if (builder.isContextIdentifier(ref_)) return { kind: InstructionValueKind.LoadContext, place, loc };
  return { kind: InstructionValueKind.LoadLocal, place, loc };
}

function lowerBinary(builder: Pinned<HirBuilder>, bin: Pinned<Binary>, bunLoc: Loc): InstructionValue {
  const loc = convertLoc(bunLoc);
  switch (bin.op) {
    case Code.BinComma:
      return lowerSequence(builder, bin, loc);
    case Code.BinLogicalOr:
    case Code.BinLogicalAnd:
    case Code.BinNullishCoalescing:
      return lowerLogical(builder, bin, loc);
    case Code.BinAssign:
      return lowerSimpleAssignment(builder, bin, loc);
    case Code.BinAddAssign:
    case Code.BinSubAssign:
    case Code.BinMulAssign:
    case Code.BinDivAssign:
    case Code.BinRemAssign:
    case Code.BinPowAssign:
    case Code.BinShlAssign:
    case Code.BinShrAssign:
    case Code.BinUShrAssign:
    case Code.BinBitwiseOrAssign:
    case Code.BinBitwiseAndAssign:
    case Code.BinBitwiseXorAssign:
      return lowerCompoundAssignment(builder, bin, loc);
    case Code.BinNullishCoalescingAssign:
    case Code.BinLogicalOrAssign:
    case Code.BinLogicalAndAssign:
      builder.recordError(
        new CompilerErrorDetail(
          ErrorCategory.Todo,
          /* reason */ "Logical assignment operators (||=, &&=, ??=) are not yet supported",
          /* description */ null,
          loc,
          /* suggestions */ null,
        ),
      );
      return unsupportedNode("AssignmentExpression", loc);
    default: {
      const operator = convertBinaryOperator(bin.op);
      if (operator === null) {
        builder.recordError(
          new CompilerErrorDetail(
            ErrorCategory.Todo,
            /* reason */ "(BuildHIR::lowerExpression) Pipe operator not supported",
            /* description */ null,
            loc,
            /* suggestions */ null,
          ),
        );
        return unsupportedNode("BinaryExpression", loc);
      }
      const left = pinned(lowerExpressionToTemporary(builder, bin.left));
      const right = pinned(lowerExpressionToTemporary(builder, bin.right));
      return { kind: InstructionValueKind.BinaryExpression, operator, left, right, loc };
    }
  }
}

function lowerLogical(builder: Pinned<HirBuilder>, bin: Pinned<Binary>, loc: SourceLocation | null): InstructionValue {
  const continuationBlock = pinned(builder.reserve(builder.current.kind));
  const continuationId = continuationBlock.id;
  const testBlock = pinned(builder.reserve(BlockKind.Value));
  const testBlockId = testBlock.id;
  const place = pinned(buildTemporaryPlace(builder, loc));
  const aroundLeft = builder.parenthesesAround(bin.left.loc) ?? builder.typeCastAround(bin.left.loc);
  const leftLoc = convertLoc(aroundLeft ?? bin.left.loc);
  const leftPlace = pinned(buildTemporaryPlace(builder, leftLoc));
  let consequentBlock: BlockId | ThrownCompilerDiagnostic;
  try {
    consequentBlock = builder.tryEnter(BlockKind.Value, (builder2, blockId) => {
      let right: Pinned<Place>;
      try {
        right = lowerValueToTemporary(builder2, {
          kind: InstructionValueKind.StoreLocal,
          lvalue: new LValue(place.clone(), InstructionKind.Const),
          value: pinned(leftPlace.clone()),
          typeAnnotation: null,
          loc: leftPlace.loc,
        });
      } catch (e) {
        if (!(e instanceof ThrownCompilerError)) throw e;
        throw new ThrownCompilerDiagnostic(CompilerDiagnostic.from(e.error));
      }
      return { kind: TerminalKind.Goto, block: continuationId, variant: GotoVariant.Break, id: 0, loc: leftPlace.loc };
    });
  } catch (e) {
    if (!(e instanceof ThrownCompilerDiagnostic)) throw e;
    consequentBlock = e;
  }
  let alternateBlock: BlockId | ThrownCompilerDiagnostic;
  try {
    alternateBlock = builder.tryEnter(BlockKind.Value, (builder2, blockId) => {
      let right: Pinned<Place>;
      try {
        right = lowerExpressionToTemporary(builder2, bin.right);
      } catch (e) {
        if (!(e instanceof ThrownCompilerError)) throw e;
        throw new ThrownCompilerDiagnostic(CompilerDiagnostic.from(e.error));
      }
      const rightLoc = right.loc;
      let place3: Pinned<Place>;
      try {
        place3 = lowerValueToTemporary(builder2, {
          kind: InstructionValueKind.StoreLocal,
          lvalue: new LValue(place.clone(), InstructionKind.Const),
          value: right,
          typeAnnotation: null,
          loc: rightLoc,
        });
      } catch (e) {
        if (!(e instanceof ThrownCompilerError)) throw e;
        throw new ThrownCompilerDiagnostic(CompilerDiagnostic.from(e.error));
      }
      return { kind: TerminalKind.Goto, block: continuationId, variant: GotoVariant.Break, id: 0, loc: rightLoc };
    });
  } catch (e) {
    if (!(e instanceof ThrownCompilerDiagnostic)) throw e;
    alternateBlock = e;
  }
  const op = bin.op;
  let hirOp: LogicalOperator;
  switch (op) {
    case Code.BinLogicalAnd:
      hirOp = LogicalOperator.And;
      break;
    case Code.BinLogicalOr:
      hirOp = LogicalOperator.Or;
      break;
    case Code.BinNullishCoalescing:
      hirOp = LogicalOperator.NullishCoalescing;
      break;
    default:
      unreachable();
  }
  builder.terminateWithContinuation(
    { kind: TerminalKind.Logical, operator: hirOp, test: testBlockId, fallthrough: continuationId, id: 0, loc },
    testBlock,
  );
  const leftValue = pinned(lowerExpressionToTemporary(builder, bin.left));
  builder.push(
    new Instruction(
      /* id */ 0,
      /* lvalue */ leftPlace.clone(),
      { kind: InstructionValueKind.LoadLocal, place: leftValue, loc },
      loc,
      /* effects */ null,
    ),
  );
  let blockId: BlockId;
  try {
    if (consequentBlock instanceof ThrownCompilerDiagnostic) throw consequentBlock;
    blockId = consequentBlock;
  } catch (e) {
    if (!(e instanceof ThrownCompilerDiagnostic)) throw e;
    throw new ThrownCompilerError(CompilerError.from(e.error));
  }
  let alternate: BlockId;
  try {
    if (alternateBlock instanceof ThrownCompilerDiagnostic) throw alternateBlock;
    alternate = alternateBlock;
  } catch (e) {
    if (!(e instanceof ThrownCompilerDiagnostic)) throw e;
    throw new ThrownCompilerError(CompilerError.from(e.error));
  }
  builder.terminateWithContinuation(
    { kind: TerminalKind.Branch, test: leftPlace, consequent: blockId, alternate, fallthrough: continuationId, id: 0, loc },
    continuationBlock,
  );
  return { kind: InstructionValueKind.LoadLocal, place, loc: place.loc };
}

function lowerConditional(builder: Pinned<HirBuilder>, cond: Pinned<If>, loc: SourceLocation | null): InstructionValue {
  const continuationBlock = pinned(builder.reserve(builder.current.kind));
  const continuationId = continuationBlock.id;
  const testBlock = pinned(builder.reserve(BlockKind.Value));
  const testBlockId = testBlock.id;
  const place = pinned(buildTemporaryPlace(builder, loc));
  const consequentAstLoc = convertLoc(cond.yes.loc);
  let consequentBlock: BlockId | ThrownCompilerDiagnostic;
  try {
    consequentBlock = builder.tryEnter(BlockKind.Value, (builder2, blockId) => {
      let consequent: Pinned<Place>;
      try {
        consequent = lowerExpressionToTemporary(builder2, cond.yes);
      } catch (e) {
        if (!(e instanceof ThrownCompilerError)) throw e;
        throw new ThrownCompilerDiagnostic(CompilerDiagnostic.from(e.error));
      }
      let place3: Pinned<Place>;
      try {
        place3 = lowerValueToTemporary(builder2, {
          kind: InstructionValueKind.StoreLocal,
          lvalue: new LValue(place.clone(), InstructionKind.Const),
          value: consequent,
          typeAnnotation: null,
          loc,
        });
      } catch (e) {
        if (!(e instanceof ThrownCompilerError)) throw e;
        throw new ThrownCompilerDiagnostic(CompilerDiagnostic.from(e.error));
      }
      return { kind: TerminalKind.Goto, block: continuationId, variant: GotoVariant.Break, id: 0, loc: consequentAstLoc };
    });
  } catch (e) {
    if (!(e instanceof ThrownCompilerDiagnostic)) throw e;
    consequentBlock = e;
  }
  const alternateAstLoc = convertLoc(cond.no.loc);
  let alternateBlock: BlockId | ThrownCompilerDiagnostic;
  try {
    alternateBlock = builder.tryEnter(BlockKind.Value, (builder2, blockId) => {
      let consequent: Pinned<Place>;
      try {
        consequent = lowerExpressionToTemporary(builder2, cond.no);
      } catch (e) {
        if (!(e instanceof ThrownCompilerError)) throw e;
        throw new ThrownCompilerDiagnostic(CompilerDiagnostic.from(e.error));
      }
      let place3: Pinned<Place>;
      try {
        place3 = lowerValueToTemporary(builder2, {
          kind: InstructionValueKind.StoreLocal,
          lvalue: new LValue(place.clone(), InstructionKind.Const),
          value: consequent,
          typeAnnotation: null,
          loc,
        });
      } catch (e) {
        if (!(e instanceof ThrownCompilerError)) throw e;
        throw new ThrownCompilerDiagnostic(CompilerDiagnostic.from(e.error));
      }
      return { kind: TerminalKind.Goto, block: continuationId, variant: GotoVariant.Break, id: 0, loc: alternateAstLoc };
    });
  } catch (e) {
    if (!(e instanceof ThrownCompilerDiagnostic)) throw e;
    alternateBlock = e;
  }
  builder.terminateWithContinuation({ kind: TerminalKind.Ternary, test: testBlockId, fallthrough: continuationId, id: 0, loc }, testBlock);
  const testPlace = pinned(lowerExpressionToTemporary(builder, cond.test));
  let blockId: BlockId;
  try {
    if (consequentBlock instanceof ThrownCompilerDiagnostic) throw consequentBlock;
    blockId = consequentBlock;
  } catch (e) {
    if (!(e instanceof ThrownCompilerDiagnostic)) throw e;
    throw new ThrownCompilerError(CompilerError.from(e.error));
  }
  let alternate: BlockId;
  try {
    if (alternateBlock instanceof ThrownCompilerDiagnostic) throw alternateBlock;
    alternate = alternateBlock;
  } catch (e) {
    if (!(e instanceof ThrownCompilerDiagnostic)) throw e;
    throw new ThrownCompilerError(CompilerError.from(e.error));
  }
  builder.terminateWithContinuation(
    { kind: TerminalKind.Branch, test: testPlace, consequent: blockId, alternate, fallthrough: continuationId, id: 0, loc },
    continuationBlock,
  );
  return { kind: InstructionValueKind.LoadLocal, place, loc: place.loc };
}

function lowerSequence(builder: Pinned<HirBuilder>, bin: Pinned<Binary>, loc: SourceLocation | null): InstructionValue {
  const continuationBlock = pinned(builder.reserve(builder.current.kind));
  const continuationId = continuationBlock.id;
  const place = pinned(buildTemporaryPlace(builder, loc));
  let sequenceBlock: BlockId | ThrownCompilerDiagnostic;
  try {
    sequenceBlock = builder.tryEnter(BlockKind.Sequence, (builder2, blockId) => {
      let place2: Pinned<Place>;
      try {
        place2 = flattenComma(builder2, bin.left);
      } catch (e) {
        if (!(e instanceof ThrownCompilerError)) throw e;
        throw new ThrownCompilerDiagnostic(CompilerDiagnostic.from(e.error));
      }
      let last: Pinned<Place>;
      try {
        last = lowerExpressionToTemporary(builder2, bin.right);
      } catch (e) {
        if (!(e instanceof ThrownCompilerError)) throw e;
        throw new ThrownCompilerDiagnostic(CompilerDiagnostic.from(e.error));
      }
      let place5: Pinned<Place>;
      try {
        place5 = lowerValueToTemporary(builder2, {
          kind: InstructionValueKind.StoreLocal,
          lvalue: new LValue(place.clone(), InstructionKind.Const),
          value: last,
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
    sequenceBlock = e;
  }
  let block: BlockId;
  try {
    if (sequenceBlock instanceof ThrownCompilerDiagnostic) throw sequenceBlock;
    block = sequenceBlock;
  } catch (e) {
    if (!(e instanceof ThrownCompilerDiagnostic)) throw e;
    throw new ThrownCompilerError(CompilerError.from(e.error));
  }
  builder.terminateWithContinuation({ kind: TerminalKind.Sequence, block, fallthrough: continuationId, id: 0, loc }, continuationBlock);
  return { kind: InstructionValueKind.LoadLocal, place, loc };
}

function flattenComma(builder: Pinned<HirBuilder>, e: Expr): Place {
  if (!builder.env.hasStack()) throw new ThrownCompilerError(CompilerError.from(nestedTooDeeply()));
  const data = e.data;
  if (data.kind === AstExprDataKind.EBinary) {
    const b = data.value;
    if (storeRefAsPtr<Pinned<Binary>>(b)!.op === Code.BinComma) {
      pinned(flattenComma(builder, storeRefAsPtr<Pinned<Binary>>(b)!.left));
      return flattenComma(builder, storeRefAsPtr<Pinned<Binary>>(b)!.right);
    }
  }
  return lowerExpressionToTemporary(builder, e);
}

function lowerSimpleAssignment(builder: Pinned<HirBuilder>, bin: Pinned<Binary>, loc: SourceLocation | null): InstructionValue {
  const data = bin.left.data;
  switch (data.kind) {
    case AstExprDataKind.EIdentifier: {
      const ident = data.value;
      return lowerSimpleAssignmentIdentifier(builder, ident, bin.right, bin.left.loc);
    }
    case AstExprDataKind.EImportIdentifier: {
      const ident = data.value;
      return lowerSimpleAssignmentIdentifier(builder, ident, bin.right, bin.left.loc);
    }
    case AstExprDataKind.EDot: {
      const d = data.value;
      // Unlike upstream: JS evaluates the target's object and key before the right-hand side.
      const leftLoc = convertLoc(bin.left.loc);
      const object = pinned(lowerExpressionToTemporary(builder, storeRefAsPtr<Pinned<Dot>>(d)!.target));
      const right = pinned(lowerExpressionToTemporary(builder, bin.right));
      const temp = pinned(
        lowerValueToTemporary(builder, {
          kind: InstructionValueKind.PropertyStore,
          object,
          property: { kind: PropertyLiteralKind.String, value: storeRefAsPtr<Pinned<Dot>>(d)!.name },
          value: right,
          loc: leftLoc,
        }),
      );
      return { kind: InstructionValueKind.LoadLocal, place: temp, loc: temp.loc };
    }
    case AstExprDataKind.EIndex: {
      const i = data.value;
      const leftLoc = convertLoc(bin.left.loc);
      const object = pinned(lowerExpressionToTemporary(builder, storeRefAsPtr<Pinned<Index>>(i)!.target));
      const data2 = storeRefAsPtr<Pinned<Index>>(i)!.index.data;
      let temp: Pinned<Place>;
      if (data2.kind === AstExprDataKind.ENumber) {
        const num = data2.value;
        const right = pinned(lowerExpressionToTemporary(builder, bin.right));
        temp = lowerValueToTemporary(builder, {
          kind: InstructionValueKind.PropertyStore,
          object,
          property: { kind: PropertyLiteralKind.Number, value: newFloatValue(num) },
          value: right,
          loc: leftLoc,
        });
      } else {
        const prop = pinned(lowerExpressionToTemporary(builder, storeRefAsPtr<Pinned<Index>>(i)!.index));
        const right = pinned(lowerExpressionToTemporary(builder, bin.right));
        temp = lowerValueToTemporary(builder, {
          kind: InstructionValueKind.ComputedStore,
          object,
          property: prop,
          value: right,
          loc: leftLoc,
        });
      }
      return { kind: InstructionValueKind.LoadLocal, place: temp, loc: temp.loc };
    }
    default: {
      const right = pinned(lowerExpressionToTemporary(builder, bin.right));
      const leftLoc = convertLoc(bin.left.loc);
      const place = lowerAssignment(builder, leftLoc, InstructionKind.Reassign, bin.left, right.clone(), AssignmentStyle.Destructure);
      if (place !== null) return { kind: InstructionValueKind.LoadLocal, place, loc: place.loc };
      return { kind: InstructionValueKind.LoadLocal, place: right, loc };
    }
  }
}

function lowerSimpleAssignmentIdentifier(builder: Pinned<HirBuilder>, ref_: AstRef, rightExpr: Expr, leftBunLoc: Loc): InstructionValue {
  const right = pinned(lowerExpressionToTemporary(builder, rightExpr));
  const identLoc = convertLoc(leftBunLoc);
  const binding = builder.resolveIdentifier(ref_, identLoc);
  if (binding.kind === VariableBindingKind.Identifier) {
    const identifier = binding.identifier;
    if (binding.bindingKind === BindingKind.Const) {
      const name = builder.getHost().refName(ref_);
      builder.recordError(
        new CompilerErrorDetail(
          ErrorCategory.Syntax,
          /* reason */ "Cannot reassign a `const` variable",
          /* description */ `\`${asUtf8(name)}\` is declared as const`,
          identLoc,
          /* suggestions */ null,
        ),
      );
      return unsupportedNode("Identifier", identLoc);
    }
    const place = pinned(new Place(identifier, Effect.Unknown, /* reactive */ false, identLoc));
    if (builder.isContextIdentifier(ref_)) {
      const temp = pinned(
        lowerValueToTemporary(builder, {
          kind: InstructionValueKind.StoreContext,
          lvalue: new LValue(place.clone(), InstructionKind.Reassign),
          value: right,
          loc: place.loc,
        }),
      );
      return { kind: InstructionValueKind.LoadLocal, place: temp, loc: temp.loc };
    }
    const temp = pinned(
      lowerValueToTemporary(builder, {
        kind: InstructionValueKind.StoreLocal,
        lvalue: new LValue(place.clone(), InstructionKind.Reassign),
        value: right,
        typeAnnotation: null,
        loc: place.loc,
      }),
    );
    return { kind: InstructionValueKind.LoadLocal, place: temp, loc: temp.loc };
  }
  const name = builder.getHost().refName(ref_);
  const temp = pinned(lowerValueToTemporary(builder, { kind: InstructionValueKind.StoreGlobal, name, ref_, value: right, loc: identLoc }));
  return { kind: InstructionValueKind.LoadLocal, place: temp, loc: temp.loc };
}

function lowerCompoundAssignment(builder: Pinned<HirBuilder>, bin: Pinned<Binary>, loc: SourceLocation | null): InstructionValue {
  const op = bin.op;
  let binaryOp: BinaryOperator;
  switch (op) {
    case Code.BinAddAssign:
      binaryOp = BinaryOperator.Add;
      break;
    case Code.BinSubAssign:
      binaryOp = BinaryOperator.Subtract;
      break;
    case Code.BinMulAssign:
      binaryOp = BinaryOperator.Multiply;
      break;
    case Code.BinDivAssign:
      binaryOp = BinaryOperator.Divide;
      break;
    case Code.BinRemAssign:
      binaryOp = BinaryOperator.Modulo;
      break;
    case Code.BinPowAssign:
      binaryOp = BinaryOperator.Exponent;
      break;
    case Code.BinShlAssign:
      binaryOp = BinaryOperator.ShiftLeft;
      break;
    case Code.BinShrAssign:
      binaryOp = BinaryOperator.ShiftRight;
      break;
    case Code.BinUShrAssign:
      binaryOp = BinaryOperator.UnsignedShiftRight;
      break;
    case Code.BinBitwiseOrAssign:
      binaryOp = BinaryOperator.BitwiseOr;
      break;
    case Code.BinBitwiseXorAssign:
      binaryOp = BinaryOperator.BitwiseXor;
      break;
    case Code.BinBitwiseAndAssign:
      binaryOp = BinaryOperator.BitwiseAnd;
      break;
    default:
      unreachable();
  }
  const data = bin.left.data;
  switch (data.kind) {
    case AstExprDataKind.EIdentifier: {
      const ident = data.value;
      return lowerCompoundAssignmentIdentifier(builder, ident, bin, binaryOp, loc);
    }
    case AstExprDataKind.EImportIdentifier: {
      const ident = data.value;
      return lowerCompoundAssignmentIdentifier(builder, ident, bin, binaryOp, loc);
    }
    case AstExprDataKind.EDot:
    case AstExprDataKind.EIndex: {
      const memberLoc = convertLoc(bin.left.loc);
      const lowered = pinned(lowerMemberExpression(builder, bin.left, null));
      const object = pinned(lowered.object.moved());
      const loweredProperty = lowered.property;
      const currentValue = pinned(lowerValueToTemporary(builder, lowered.value));
      const right = pinned(lowerExpressionToTemporary(builder, bin.right));
      const result = pinned(
        lowerValueToTemporary(builder, {
          kind: InstructionValueKind.BinaryExpression,
          operator: binaryOp,
          left: currentValue,
          right,
          loc: memberLoc,
        }),
      );
      if (loweredProperty.kind === MemberPropertyKind.Literal) {
        const propLiteral = loweredProperty.value;
        return { kind: InstructionValueKind.PropertyStore, object, property: propLiteral, value: result, loc: memberLoc };
      }
      const propPlace = loweredProperty.value;
      return { kind: InstructionValueKind.ComputedStore, object, property: propPlace, value: result, loc: memberLoc };
    }
    default:
      builder.recordError(
        new CompilerErrorDetail(
          ErrorCategory.Todo,
          /* reason */ "Compound assignment to complex pattern is not yet supported",
          /* description */ null,
          loc,
          /* suggestions */ null,
        ),
      );
      return unsupportedNode("AssignmentExpression", loc);
  }
}

function lowerCompoundAssignmentIdentifier(
  builder: Pinned<HirBuilder>,
  ref_: AstRef,
  bin: Pinned<Binary>,
  binaryOp: BinaryOperator,
  loc: SourceLocation | null,
): InstructionValue {
  const leftPlace = pinned(lowerExpressionToTemporary(builder, bin.left));
  const right = pinned(lowerExpressionToTemporary(builder, bin.right));
  const binaryPlace = pinned(
    lowerValueToTemporary(builder, { kind: InstructionValueKind.BinaryExpression, operator: binaryOp, left: leftPlace, right, loc }),
  );
  const identLoc = convertLoc(bin.left.loc);
  const binding = builder.resolveIdentifier(ref_, identLoc);
  if (binding.kind === VariableBindingKind.Identifier) {
    const place = pinned(new Place(binding.identifier, Effect.Unknown, /* reactive */ false, identLoc));
    // Unlike upstream: the value is the store itself, as for `x = y`, so it prints in place.
    if (builder.isContextIdentifier(ref_)) {
      const temp = pinned(
        lowerValueToTemporary(builder, {
          kind: InstructionValueKind.StoreContext,
          lvalue: new LValue(place.moved(), InstructionKind.Reassign),
          value: binaryPlace,
          loc,
        }),
      );
      return { kind: InstructionValueKind.LoadLocal, place: temp, loc: temp.loc };
    }
    const temp = pinned(
      lowerValueToTemporary(builder, {
        kind: InstructionValueKind.StoreLocal,
        lvalue: new LValue(place.moved(), InstructionKind.Reassign),
        value: binaryPlace,
        typeAnnotation: null,
        loc,
      }),
    );
    return { kind: InstructionValueKind.LoadLocal, place: temp, loc: temp.loc };
  }
  const name = builder.getHost().refName(ref_);
  const temp = pinned(lowerValueToTemporary(builder, { kind: InstructionValueKind.StoreGlobal, name, ref_, value: binaryPlace, loc }));
  return { kind: InstructionValueKind.LoadLocal, place: temp, loc: temp.loc };
}

function lowerUnary(builder: Pinned<HirBuilder>, unary: Pinned<Unary>, bunLoc: Loc): InstructionValue {
  const loc = convertLoc(bunLoc);
  switch (unary.op) {
    case Code.UnDelete: {
      const data = unary.value.data;
      if (data.kind === AstExprDataKind.EDot) {
        const d = data.value;
        if (
          storeRefAsPtr<Pinned<Dot>>(d)!.optionalChain === null &&
          (unary.flags & UNARY_FLAGS_WAS_ORIGINALLY_DELETE_OF_IDENTIFIER_OR_PROPERTY_ACCESS) !== 0
        ) {
          // A flagless EDot here is a visitor-folded no-op `delete`; bail like upstream.
          const object = pinned(lowerExpressionToTemporary(builder, storeRefAsPtr<Pinned<Dot>>(d)!.target));
          return {
            kind: InstructionValueKind.PropertyDelete,
            object,
            property: { kind: PropertyLiteralKind.String, value: storeRefAsPtr<Pinned<Dot>>(d)!.name },
            loc,
          };
        }
      }
      if (data.kind === AstExprDataKind.EIndex) {
        const i = data.value;
        if (
          storeRefAsPtr<Pinned<Index>>(i)!.optionalChain === null &&
          (unary.flags & UNARY_FLAGS_WAS_ORIGINALLY_DELETE_OF_IDENTIFIER_OR_PROPERTY_ACCESS) !== 0
        ) {
          const object = pinned(lowerExpressionToTemporary(builder, storeRefAsPtr<Pinned<Index>>(i)!.target));
          const property = pinned(lowerExpressionToTemporary(builder, storeRefAsPtr<Pinned<Index>>(i)!.index));
          return { kind: InstructionValueKind.ComputedDelete, object, property, loc };
        }
      }
      builder.recordError(
        new CompilerErrorDetail(
          ErrorCategory.Syntax,
          /* reason */ "Only object properties can be deleted",
          /* description */ null,
          loc,
          /* suggestions */ null,
        ),
      );
      return unsupportedNode("UnaryExpression", loc);
    }
    case Code.UnPreInc:
    case Code.UnPreDec:
    case Code.UnPostInc:
    case Code.UnPostDec:
      return lowerUpdate(builder, unary, loc);
    default: {
      const operator = convertUnaryOperator(unary.op);
      if (operator === null) throw new ThrownCompilerError(todoErr("EUnary op", loc));
      return {
        kind: InstructionValueKind.UnaryExpression,
        operator,
        value: lowerExpressionToTemporary(builder, unary.value),
        bunFlags: unary.flags,
        loc,
      };
    }
  }
}

function lowerUpdate(builder: Pinned<HirBuilder>, unary: Pinned<Unary>, loc: SourceLocation | null): InstructionValue {
  const op = unary.op;
  const prefix = op === Code.UnPreInc || op === Code.UnPreDec;
  const unaryOp = unary.op;
  let operation: UpdateOperator;
  if (unaryOp === Code.UnPreInc || unaryOp === Code.UnPostInc) operation = UpdateOperator.Increment;
  else if (unaryOp === Code.UnPreDec || unaryOp === Code.UnPostDec) operation = UpdateOperator.Decrement;
  else unreachable();
  const data = unary.value.data;
  switch (data.kind) {
    case AstExprDataKind.EDot:
    case AstExprDataKind.EIndex: {
      const binaryOp = operation === UpdateOperator.Increment ? BinaryOperator.Add : BinaryOperator.Subtract;
      const memberLoc = convertLoc(unary.value.loc);
      const lowered = pinned(lowerMemberExpression(builder, unary.value, null));
      const object = pinned(lowered.object.moved());
      const loweredProperty = lowered.property;
      const prevValue = pinned(lowerValueToTemporary(builder, lowered.value));
      const one = pinned(
        lowerValueToTemporary(builder, {
          kind: InstructionValueKind.Primitive,
          value: { kind: PrimitiveValueKind.Number, value: newFloatValue(1) },
          loc: null,
        }),
      );
      const updated = pinned(
        lowerValueToTemporary(builder, {
          kind: InstructionValueKind.BinaryExpression,
          operator: binaryOp,
          left: pinned(prevValue.clone()),
          right: one,
          loc: memberLoc,
        }),
      );
      let newValuePlace: Pinned<Place>;
      if (loweredProperty.kind === MemberPropertyKind.Literal) {
        const propLiteral = loweredProperty.value;
        newValuePlace = lowerValueToTemporary(builder, {
          kind: InstructionValueKind.PropertyStore,
          object,
          property: propLiteral,
          value: updated,
          loc: memberLoc,
        });
      } else {
        const propPlace = loweredProperty.value;
        newValuePlace = lowerValueToTemporary(builder, {
          kind: InstructionValueKind.ComputedStore,
          object,
          property: propPlace,
          value: updated,
          loc: memberLoc,
        });
      }
      const resultPlace = prefix ? newValuePlace : prevValue;
      return { kind: InstructionValueKind.LoadLocal, place: resultPlace, loc: resultPlace.loc };
    }
    case AstExprDataKind.EIdentifier: {
      const ident = data.value;
      return lowerUpdateIdentifier(builder, ident, unary.value.loc, prefix, operation, loc);
    }
    case AstExprDataKind.EImportIdentifier: {
      const ident = data.value;
      return lowerUpdateIdentifier(builder, ident, unary.value.loc, prefix, operation, loc);
    }
    default:
      builder.recordError(
        new CompilerErrorDetail(
          ErrorCategory.Todo,
          /* reason */ "UpdateExpression with unsupported argument type",
          /* description */ null,
          loc,
          /* suggestions */ null,
        ),
      );
      return unsupportedNode("UpdateExpression", loc);
  }
}

function lowerUpdateIdentifier(
  builder: Pinned<HirBuilder>,
  ref_: AstRef,
  argBunLoc: Loc,
  prefix: boolean,
  operation: UpdateOperator,
  loc: SourceLocation | null,
): InstructionValue {
  if (builder.isContextIdentifier(ref_)) {
    builder.recordError(
      new CompilerErrorDetail(
        ErrorCategory.Todo,
        /* reason */ "(BuildHIR::lowerExpression) Handle UpdateExpression to variables captured within lambdas.",
        /* description */ null,
        loc,
        /* suggestions */ null,
      ),
    );
    return unsupportedNode("UpdateExpression", loc);
  }
  const identLoc = convertLoc(argBunLoc);
  const binding = builder.resolveIdentifier(ref_, identLoc);
  if (binding.kind === VariableBindingKind.Global) {
    builder.recordError(
      new CompilerErrorDetail(
        ErrorCategory.Todo,
        /* reason */ "UpdateExpression where argument is a global is not yet supported",
        /* description */ null,
        loc,
        /* suggestions */ null,
      ),
    );
    return unsupportedNode("UpdateExpression", loc);
  }
  if (binding.kind !== VariableBindingKind.Identifier) {
    builder.recordError(
      new CompilerErrorDetail(
        ErrorCategory.Todo,
        /* reason */ "(BuildHIR::lowerExpression) Support UpdateExpression where argument is a global",
        /* description */ null,
        loc,
        /* suggestions */ null,
      ),
    );
    return unsupportedNode("UpdateExpression", loc);
  }
  const identifier = binding.identifier;
  const lvaluePlace = pinned(new Place(identifier, Effect.Unknown, /* reactive */ false, identLoc));
  const value = pinned(lowerIdentifier(builder, ref_, identLoc));
  if (prefix) return { kind: InstructionValueKind.PrefixUpdate, lvalue: lvaluePlace, operation, value, loc };
  return { kind: InstructionValueKind.PostfixUpdate, lvalue: lvaluePlace, operation, value, loc };
}

function lowerTemplate(builder: Pinned<HirBuilder>, tmpl: Pinned<Template>, loc: SourceLocation | null): InstructionValue {
  const parts = tmpl.getParts();
  const tag = tmpl.tag;
  if (tag !== null) {
    if (parts.length !== 0) {
      builder.recordError(
        new CompilerErrorDetail(
          ErrorCategory.Todo,
          /* reason */ "(BuildHIR::lowerExpression) Handle tagged template with interpolations",
          /* description */ null,
          loc,
          /* suggestions */ null,
        ),
      );
      return unsupportedNode("TaggedTemplateExpression", loc);
    }
    // Bun's parser stores tagged-template heads as `Raw` only (the cooked
    // string is not retained). raw == cooked iff the raw text contains no
    // escape sequences, so gate on `\` to match upstream's raw != cooked
    // bailout without re-decoding.
    const head = tmpl.head;
    if (head.kind !== TemplateContentsKind.Raw) {
      builder.recordError(
        new CompilerErrorDetail(
          ErrorCategory.Todo,
          /* reason */ "(BuildHIR::lowerExpression) Handle tagged template where cooked value is different from raw value",
          /* description */ null,
          loc,
          /* suggestions */ null,
        ),
      );
      return unsupportedNode("TaggedTemplateExpression", loc);
    }
    const r = head.value;
    if (containsChar(r, ch("\\"))) {
      builder.recordError(
        new CompilerErrorDetail(
          ErrorCategory.Todo,
          /* reason */ "(BuildHIR::lowerExpression) Handle tagged template where cooked value is different from raw value",
          /* description */ null,
          loc,
          /* suggestions */ null,
        ),
      );
      return unsupportedNode("TaggedTemplateExpression", loc);
    }
    const value: TemplateQuasi = new TemplateQuasi(r, r);
    return {
      kind: InstructionValueKind.TaggedTemplateExpression,
      tag: lowerExpressionToTemporary(builder, tag.expr),
      value,
      bunKind: tag.kind,
      loc,
    };
  }
  const subexprs = pinned(astAllocVecWithCapacity_HirPlace(parts.length));
  const quasis = pinned(astAllocVecWithCapacity<TemplateQuasi>(parts.length + 1));
  quasis.push(convertTemplateContents(tmpl.head, loc));
  for (const part of parts) {
    subexprs.push(lowerExpressionToTemporary(builder, part.value));
    quasis.push(convertTemplateContents(part.tail, loc));
  }
  return { kind: InstructionValueKind.TemplateLiteral, subexprs, quasis, loc };
}

function convertTemplateContents(c: TemplateContents, loc: SourceLocation | null): TemplateQuasi {
  if (c.kind === TemplateContentsKind.Cooked) {
    const s = c.value;
    const cooked = s.isUtf16 ? arenaUtf8FromUtf16(slice16(s), loc) : s.next !== null ? arenaStrFromRope(s) : s.slice8();
    return new TemplateQuasi(cooked, cooked);
  }
  return new TemplateQuasi(c.value, null);
}

function arenaUtf8FromUtf16(units: Lasting<u16[]>, loc: SourceLocation | null): Bytes {
  const buf = pinned(astAllocVecWithCapacity_U8(units.length * 3));
  const iterator: Pinned<DecodeUtf16> = new DecodeUtf16(units, null);
  for (let next: u32 | ThrownDecodeUtf16Error | null = iterator.next(); next !== null; next = iterator.next()) {
    let c: u32;
    try {
      const result = next;
      if (result instanceof ThrownDecodeUtf16Error) throw result;
      c = result;
    } catch (e) {
      if (!(e instanceof ThrownDecodeUtf16Error)) throw e;
      throw new ThrownCompilerError(coldTodo("non-utf16 template", loc));
    }
    const tmp = zeros(4);
    const length = storeWtf8(tmp, c);
    buf.addText(latin1(tmp.subarray(0, length)));
  }
  return buf.bytes();
}

/** The parser joins constant strings into a rope: `"a" + "b"`, `` `${x}a` + "b" ``. */
function arenaStrFromRope(s: Pinned<EString>): Bytes {
  const buf = pinned(astAllocVecWithCapacity_U8(len(s)));
  let cur: Pinned<EString> | null = s;
  for (;;) {
    if (cur === null) break;
    buf.add(cur.slice8());
    const x: Pinned<EString> | null = cur.next;
    cur = x !== null ? storeRefGet<Pinned<EString>>(x) : null;
  }
  return buf.bytes();
}

export function lowerReorderableExpression(builder: Pinned<HirBuilder>, expr: Expr): Place {
  if (!isReorderableExpression(builder, expr, true)) {
    builder.recordError(
      new CompilerErrorDetail(
        ErrorCategory.Todo,
        /* reason */ `(BuildHIR::node.lowerReorderableExpression) Expression type \`${expressionTypeName(expr)}\` cannot be safely reordered`,
        /* description */ null,
        convertLoc(expr.loc),
        /* suggestions */ null,
      ),
    );
  }
  return lowerExpressionToTemporary(builder, expr);
}

function isReorderableExpression(builder: Pinned<HirBuilder>, expr: Expr, allowLocalIdentifiers: boolean): boolean {
  if (!builder.env.hasStack()) return false;
  const data = expr.data;
  switch (data.kind) {
    case AstExprDataKind.EIdentifier: {
      const ident = data.value;
      if (isModuleLevelOrGlobal(builder, ident)) return true;
      return allowLocalIdentifiers;
    }
    case AstExprDataKind.EImportIdentifier:
    case AstExprDataKind.EUndefined:
    case AstExprDataKind.ERegExp:
    case AstExprDataKind.EString:
    case AstExprDataKind.ENumber:
    case AstExprDataKind.ENull:
    case AstExprDataKind.EBoolean:
    case AstExprDataKind.EBranchBoolean:
    case AstExprDataKind.EBigInt:
      return true;
    case AstExprDataKind.EUnary: {
      const unary = data.value;
      const op = storeRefAsPtr<Pinned<Unary>>(unary)!.op;
      return (
        (op === Code.UnNot || op === Code.UnPos || op === Code.UnNeg) &&
        isReorderableExpression(builder, storeRefAsPtr<Pinned<Unary>>(unary)!.value, allowLocalIdentifiers)
      );
    }
    case AstExprDataKind.EBinary: {
      const bin = data.value;
      const op = storeRefAsPtr<Pinned<Binary>>(bin)!.op;
      if (op === Code.BinLogicalOr || op === Code.BinLogicalAnd || op === Code.BinNullishCoalescing)
        return (
          isReorderableExpression(builder, storeRefAsPtr<Pinned<Binary>>(bin)!.left, allowLocalIdentifiers) &&
          isReorderableExpression(builder, storeRefAsPtr<Pinned<Binary>>(bin)!.right, allowLocalIdentifiers)
        );
      return false;
    }
    case AstExprDataKind.EIf: {
      const cond = data.value;
      return (
        isReorderableExpression(builder, storeRefAsPtr<Pinned<If>>(cond)!.test, allowLocalIdentifiers) &&
        isReorderableExpression(builder, storeRefAsPtr<Pinned<If>>(cond)!.yes, allowLocalIdentifiers) &&
        isReorderableExpression(builder, storeRefAsPtr<Pinned<If>>(cond)!.no, allowLocalIdentifiers)
      );
    }
    case AstExprDataKind.EArray: {
      const arr = data.value;
      return storeRefAsPtr<EArray>(arr)!
        .items.all()
        .every(x => {
          return x.data.kind !== AstExprDataKind.EMissing && isReorderableExpression(builder, x, allowLocalIdentifiers);
        });
    }
    case AstExprDataKind.EObject: {
      const obj = data.value;
      const found = storeRefAsPtr<EObject>(obj)!
        .properties.all()
        .every(item => {
          if (
            item.kind !== PropertyKind.Normal ||
            (item.flags & (1 << Property.IsMethod)) !== 0 ||
            (item.flags & (1 << Property.IsComputed)) !== 0
          )
            return false;
          const v = item.value;
          if (v !== null) return isReorderableExpression(builder, v, allowLocalIdentifiers);
          return false;
        });
      return found;
    }
    case AstExprDataKind.EDot: {
      const d = data.value;
      if (storeRefAsPtr<Pinned<Dot>>(d)!.optionalChain === null)
        return isMemberChainOfModuleLevelOrGlobal(builder, storeRefAsPtr<Pinned<Dot>>(d)!.target);
      break;
    }
    case AstExprDataKind.EIndex: {
      const i = data.value;
      if (storeRefAsPtr<Pinned<Index>>(i)!.optionalChain === null)
        return isMemberChainOfModuleLevelOrGlobal(builder, storeRefAsPtr<Pinned<Index>>(i)!.target);
      break;
    }
    case AstExprDataKind.EArrow: {
      const arrow = data.value;
      const stmts = storeRefAsPtr<Pinned<Arrow>>(arrow)!.body.stmts;
      if (storeRefAsPtr<Pinned<Arrow>>(arrow)!.preferExpr && stmts.length === 1) {
        const data = stmts[0].data;
        if (data.kind === AstStmtDataKind.SReturn) {
          const r = data.value;
          const v = storeRefAsPtr<Pinned<Return>>(r)!.value;
          if (v !== null) return isReorderableExpression(builder, v, false);
        }
      }
      // A directive or a comment is not a statement in upstream's tree.
      return stmts.every(x => {
        const data = x.data;
        return data.kind === AstStmtDataKind.SDirective || data.kind === AstStmtDataKind.SComment;
      });
    }
    case AstExprDataKind.ECall: {
      const call = data.value;
      if (storeRefAsPtr<Pinned<Call>>(call)!.wasJsxElement && !builder.env.config.jsxCanBeReordered) return false;
      const call2 = data.value;
      if (storeRefAsPtr<Pinned<Call>>(call2)!.optionalChain === null) {
        const holds =
          isReorderableExpression(builder, storeRefAsPtr<Pinned<Call>>(call2)!.target, allowLocalIdentifiers) &&
          storeRefAsPtr<Pinned<Call>>(call2)!
            .args.all()
            .every(x => isReorderableExpression(builder, x, allowLocalIdentifiers));
        return holds;
      }
      break;
    }
    case AstExprDataKind.ENew: {
      const newExpr = data.value;
      const holds =
        isReorderableExpression(builder, storeRefAsPtr<Pinned<New>>(newExpr)!.target, allowLocalIdentifiers) &&
        storeRefAsPtr<Pinned<New>>(newExpr)!
          .args.all()
          .every(x => isReorderableExpression(builder, x, allowLocalIdentifiers));
      return holds;
    }
    case AstExprDataKind.EInlinedEnum:
      return isReorderableExpression(builder, storeRefAsPtr<Pinned<InlinedEnum>>(data.value)!.value, allowLocalIdentifiers);
  }
  return false;
}

/** `a.b[c].d` rooted at a module-level or global binding (no optional chaining). */
function isMemberChainOfModuleLevelOrGlobal(builder: Pinned<HirBuilder>, target: Expr): boolean {
  let inner = target;
  for (;;) {
    const data = inner.data;
    if (data.kind === AstExprDataKind.EDot && storeRefAsPtr<Pinned<Dot>>(data.value)!.optionalChain === null) {
      inner = storeRefAsPtr<Pinned<Dot>>(data.value)!.target;
    } else if (data.kind === AstExprDataKind.EIndex && storeRefAsPtr<Pinned<Index>>(data.value)!.optionalChain === null) {
      inner = storeRefAsPtr<Pinned<Index>>(data.value)!.target;
    } else {
      break;
    }
  }
  const data = inner.data;
  if (data.kind === AstExprDataKind.EIdentifier) {
    const ident = data.value;
    return isModuleLevelOrGlobal(builder, ident);
  }
  if (data.kind === AstExprDataKind.EImportIdentifier) return true;
  return false;
}

function isModuleLevelOrGlobal(builder: Pinned<HirBuilder>, ref_: AstRef): boolean {
  const symbols = builder.getHost().symbols();
  let ref2 = ref_;
  const at = refInnerIndex(ref2);
  if (at >= symbols.length) return true;
  let sym = symbols[at];
  while (sym.hasLink()) {
    const next = sym.link;
    const at = refInnerIndex(next);
    if (at < symbols.length) {
      const s = symbols[at];
      ref2 = next;
      sym = s;
    } else {
      break;
    }
  }
  switch (sym.kind) {
    case Kind.Unbound:
    case Kind.Arguments:
    case Kind.Import:
    case Kind.TsEnum:
    case Kind.TsNamespace:
      return true;
  }
  return builder.getHost().isModuleLevel(ref2);
}

function convertJsString(s: Pinned<EString>): Pinned<EString> {
  "use inline";
  if (storeRefGet(s).next === null) return s;
  // Flatten, so every HIR consumer can ignore ropes.
  return jsStringFromWtf8Bytes(arenaStrFromRope(storeRefGet(s)));
}

function unsupportedNode(nodeType: string, loc: SourceLocation | null): InstructionValue {
  return { kind: InstructionValueKind.UnsupportedNode, nodeType, loc };
}

function todoErr(variant: string, loc: SourceLocation | null): CompilerError {
  "use cold";
  return CompilerError.from(CompilerDiagnostic.todo(`(BuildHIR::lowerExpression) Handle ${variant} expressions`, loc));
}

// From src/react_compiler/lowering/build_hir/expr.rs:
// Port of build_hir.rs lines 663–2303 and 6553–6713 — see mod.rs.
