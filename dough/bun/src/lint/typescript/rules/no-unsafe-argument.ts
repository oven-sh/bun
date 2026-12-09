"use on demand";
"use among threads";
import { Buf, concat } from "../../../../rust/buf.ts";
import { type Bytes, NOTHING } from "../../../../rust/bytes.ts";
import { pinned } from "../../../../rust/vec.ts";
import { letters } from "dough";
import { Expr, ExprKindTag } from "../../ast/expr.ts";
import type { Cx } from "../../context.ts";
import { Kind, Message, Meta, On, PRESETS_RECOMMENDED_TYPE_CHECKED } from "../../rule.ts";
import type { File } from "../../runner.ts";
import { isIntrinsicErrorType } from "../../types/tsutils.ts";
import { type Type, tupleTargetHasRestElement } from "../../types/ty.ts";
import { FunctionSignature } from "../../types/utils/function-signature.ts";
import { isUnsafeAssignment } from "../../types/utils/is-unsafe-assignment.ts";
import { isTypeAnyArrayType, isTypeAnyType } from "../../types/utils/predicates.ts";
import { ExprTag } from "../../../sema/hir.ts";
import type { Json } from "../../../sema/json.ts";

/** Disallow calling a function with a value with type `any`. */
export class NoUnsafeArgument implements Value {
  static get META(): Pinned<Meta> {
    return Meta.typescript("no-unsafe-argument", Kind.Problem).withPresets(PRESETS_RECOMMENDED_TYPE_CHECKED).getRequiresTypes();
  }

  static get ON(): Pinned<On> {
    return On.new().withExprs([ExprTag.Call, ExprTag.New, ExprTag.TaggedTemplate]);
  }

  static new(given: Lasting<Json[]>): NoUnsafeArgument {
    return new NoUnsafeArgument();
  }

  onExpr(node: Expr, cx: Pinned<Cx<NoUnsafeArgument>>): void {
    checkUnsafeArguments(node, cx);
  }

  start(given: File): true | null {
    return true;
  }
}

const UNSAFE_ARGUMENT: Message = Message.new(
  "unsafeArgument",
  "Unsafe argument of type {{sender}} assigned to a parameter of type {{receiver}}.",
);

const UNSAFE_ARRAY_SPREAD: Message = Message.new("unsafeArraySpread", "Unsafe spread of an {{sender}} array type.");
const UNSAFE_SPREAD: Message = Message.new("unsafeSpread", "Unsafe spread of an {{sender}} type.");

const UNSAFE_TUPLE_SPREAD: Message = Message.new(
  "unsafeTupleSpread",
  "Unsafe spread of a tuple type. The argument is {{sender}} and is assigned to a parameter of type {{receiver}}.",
);

/** The quote around a type in a message. oxlint doesn't quote. */
function quote(cx: Pinned<Cx<NoUnsafeArgument>>): Bytes {
  "use inline";
  if (cx.base.file.language.isOxlint) return NOTHING;
  return letters("`");
}

function describeType(ty: Type, cx: Pinned<Cx<NoUnsafeArgument>>): Buf {
  if (isIntrinsicErrorType(ty)) return Buf.ofText("error typed");
  const quote2 = quote(cx);
  const buffer = pinned(ty.toText());
  return concat(quote2, buffer.bytes(), quote(cx));
}

function describeTypeForSpread(ty: Type, cx: Pinned<Cx<NoUnsafeArgument>>): Buf {
  if (ty.isArrayType()) {
    const typeArguments = ty.getTypeArguments().first();
    if (typeArguments !== null && isIntrinsicErrorType(typeArguments)) return Buf.ofText("error");
  }
  return describeType(ty, cx);
}

function describeTypeForTuple(ty: Type, cx: Pinned<Cx<NoUnsafeArgument>>): Buf {
  if (isIntrinsicErrorType(ty)) return Buf.ofText("error typed");
  const quote2 = quote(cx);
  const buffer = pinned(ty.toText());
  return concat(letters("of type "), quote2, buffer.bytes(), quote(cx));
}

/** `node` is a call, a `new`, or a tagged template, whose substitutions are the arguments. */
function checkUnsafeArguments(node: Expr, cx: Pinned<Cx<NoUnsafeArgument>>): void {
  const kind = node.kind();
  if (!(kind.kind === ExprKindTag.Call || kind.kind === ExprKindTag.New || kind.kind === ExprKindTag.TaggedTemplate)) return;
  const call = kind.value;
  if (call.args().isEmpty(Expr)) return;
  // `no-unsafe-call` covers a call of an `any` value.
  const calleeType = call.callee().ty();
  if (isTypeAnyType(calleeType) || calleeType.isUnresolved()) return;
  // tsgolint has its own `functionSignature`, with a different rest type.
  const signature = cx.base.file.language.isOxlint
    ? pinned(FunctionSignature.newFunctionSignature(node))
    : pinned(FunctionSignature.create(node));
  // The first parameter is the `TemplateStringsArray`.
  if (node.tag() === ExprTag.TaggedTemplate) signature.getNextParameterType();
  for (const argument of call.args().each(Expr)) {
    const kind = argument.kind();
    if (kind.kind !== ExprKindTag.Spread) {
      const parameterType = signature.getNextParameterType();
      if (parameterType === null) continue;
      const argumentType = argument.ty();
      if (isUnsafeAssignment(argumentType, parameterType, argument) !== null) {
        // tsgolint has a node for the parentheses around an argument, and reports that node.
        const report = cx.base.file.language.isOxlint
          ? pinned(cx.report(argument.outerSpan(), UNSAFE_ARGUMENT))
          : pinned(cx.report(argument, UNSAFE_ARGUMENT));
        report
          .data<Pinned<Buf>>("receiver", describeType(parameterType, cx))
          .data<Pinned<Buf>>("sender", describeType(argumentType, cx))
          .drop();
      }
      continue;
    }
    const spreadArgument = kind.value;
    const spreadArgType = spreadArgument.ty();
    if (isTypeAnyType(spreadArgType)) {
      cx.report(argument, UNSAFE_SPREAD).data<Pinned<Buf>>("sender", describeType(spreadArgType, cx)).drop();
    } else if (isTypeAnyArrayType(spreadArgType)) {
      cx.report(argument, UNSAFE_ARRAY_SPREAD).data<Pinned<Buf>>("sender", describeTypeForSpread(spreadArgType, cx)).drop();
    } else if (spreadArgType.isTupleType()) {
      const iterator = pinned(spreadArgType.getTypeArguments().intoIter());
      for (let tupleType = iterator.next(); tupleType !== null; tupleType = iterator.next()) {
        const parameterType = signature.getNextParameterType();
        if (parameterType === null) continue;
        // The spread value is most likely a variable, so there's no node for the element.
        if (isUnsafeAssignment<Expr | null>(tupleType, parameterType, null) !== null) {
          cx.report(argument, UNSAFE_TUPLE_SPREAD)
            .data<Pinned<Buf>>("receiver", describeType(parameterType, cx))
            .data<Pinned<Buf>>("sender", describeTypeForTuple(tupleType, cx))
            .drop();
        }
      }
      // After a rest element, the remaining arguments are compared with the rest parameter, if there is one.
      const tupleTarget = spreadArgType.tupleTarget();
      if (tupleTarget !== null && tupleTargetHasRestElement(tupleTarget)) signature.consumeRemainingArguments();
    }
  }
}
