"use on demand";
"use among threads";
import { failureOf } from "../../../../rust/core.ts";
import { numberIsSignPositive } from "../../../../rust/formatting.ts";
import { pinned, vecOf } from "../../../../rust/vec.ts";
import type { Member, Param } from "../../ast/decl.ts";
import { type Expr, ExprKindTag } from "../../ast/expr.ts";
import type { VarDecl } from "../../ast/stmt.ts";
import { type TypeKind, TypeKindTag, type TypeNode } from "../../ast/ty.ts";
import { ValidatorIgnoreAsHandler } from "../../behind.ts";
import type { Cx } from "../../context.ts";
import { fixerRemove } from "../../fix.ts";
import { objectBoolOr, optionsObject } from "../../options.ts";
import { Options, ThrownValidatorSyntaxError, validateLiteral } from "../../regex/validator.ts";
import { Fixable, Kind, Message, Meta, On, PRESETS_STYLISTIC } from "../../rule.ts";
import type { File } from "../../runner.ts";
import type { Span } from "../../span.ts";
import { tokenBefore } from "../../tokens/index.ts";
import { isFunctionWithBody, isLiteral } from "../../utils/ast-utils.ts";
import {
  FLAGS_ABSTRACT,
  FLAGS_ACCESSOR,
  FLAGS_DEFINITE,
  FLAGS_OPTIONAL,
  FLAGS_READONLY,
  Keyword,
  MemberKind,
  UnOp,
} from "../../../sema/hir.ts";
import type { Json } from "../../../sema/json.ts";

/** Disallow explicit type declarations for variables or parameters initialized to a number, string, or boolean. */
export class NoInferrableTypes implements Value {
  constructor(
    readonly ignoreParameters: boolean,
    readonly ignoreProperties: boolean,
  ) {}

  static get META(): Pinned<Meta> {
    return Meta.typescript("no-inferrable-types", Kind.Suggestion).withFixable(Fixable.Code).withPresets(PRESETS_STYLISTIC);
  }

  static get ON(): Pinned<On> {
    return On.new().varDecls().params().getMembers();
  }

  static new(options: Lasting<Json[]>): NoInferrableTypes {
    "use inline";
    const object = optionsObject(options, 0);
    return new NoInferrableTypes(objectBoolOr(object, "ignoreParameters", false), objectBoolOr(object, "ignoreProperties", false));
  }

  narrow(given: File): On {
    let on: Pinned<On> = On.new().varDecls();
    if (!this.ignoreParameters) on = on.params();
    if (!this.ignoreProperties) on = on.getMembers();
    return on.copy();
  }

  onVarDecl(declaration: VarDecl, cx: Pinned<Cx<NoInferrableTypes>>): void {
    noInferrableTypesCheck(() => declaration.span(), declaration.ty(), declaration.init(), false, cx);
  }

  onParam(param: Param, cx: Pinned<Cx<NoInferrableTypes>>): void {
    if (param.default() !== null) {
      const func = param.func();
      if (func !== null && isFunctionWithBody(func)) {
        noInferrableTypesCheck(() => param.spanWithoutModifiers(), param.ty(), param.default(), param.isOptional(), cx);
      }
    }
  }

  onMember(member: Member, cx: Pinned<Cx<NoInferrableTypes>>): void {
    // Without its annotation, a `readonly` property gets the literal's type.
    if (
      member.kind() !== MemberKind.Property ||
      member.init() === null ||
      (member.flags() & (FLAGS_READONLY | FLAGS_OPTIONAL | FLAGS_ABSTRACT)) !== 0
    )
      return;
    const isDefiniteProperty = (member.flags() & FLAGS_DEFINITE) !== 0 && (member.flags() & FLAGS_ACCESSOR) === 0;
    noInferrableTypesCheck(() => member.span(), member.ty(), member.init(), isDefiniteProperty, cx);
  }

  start(given: File): true | null {
    return true;
  }
}

const NO_INFERRABLE_TYPE: Message = Message.new(
  "noInferrableType",
  "Type {{type}} trivially inferred from a {{type}} literal, remove type annotation.",
);

function isFunctionCall(init: Expr, name: string): boolean {
  return init.asCall()?.callee().isIdent(name) === true;
}

/** True if `new RegExp` accepts the literal. If not, the `value` of typescript-estree's `Literal` is `null`. */
function isValidRegex(literal: Expr): boolean {
  return !(
    failureOf(
      () => validateLiteral(literal.text(), Options.default(), new ValidatorIgnoreAsHandler()),
      ThrownValidatorSyntaxError,
    ) instanceof ThrownValidatorSyntaxError
  );
}

/** Returns the operand if `init` is a unary expression with one of `operators`, and `init` otherwise. */
function withoutUnaryPrefix(init: Expr, operators: Lasting<UnOp[]>): Expr {
  "use inline";
  const kind = init.kind();
  if (kind.kind === ExprKindTag.Unary) {
    const { op, operand } = kind;
    if (operators.includes(op)) return operand;
  }
  return init;
}

/** typescript-eslint's `isInferrable`: the name of the type `annotation`, if `init` would be inferred as that type. */
function inferrableType(annotation: TypeNode, init: Expr): string | null {
  // oxlint treats a literal type like its base type, and except for strings it looks through type assertions on
  // `init`.
  const isOxlint = init.file.language.isOxlint;
  const annotationKind = annotation.kind();
  let kind: TypeKind;
  matched: {
    switch (annotationKind.kind) {
      case TypeKindTag.StringLit:
        if (isOxlint) {
          kind = { kind: TypeKindTag.Keyword, value: Keyword.String };
          break matched;
        }
        break;
      case TypeKindTag.NumberLit: {
        const value = annotationKind.value;
        if (isOxlint && numberIsSignPositive(+value)) {
          kind = { kind: TypeKindTag.Keyword, value: Keyword.Number };
          break matched;
        }
        break;
      }
      case TypeKindTag.BigIntLit:
        if (!annotationKind.negative && isOxlint) {
          kind = { kind: TypeKindTag.Keyword, value: Keyword.BigInt };
          break matched;
        }
        break;
      case TypeKindTag.BoolLit:
        if (isOxlint) {
          kind = { kind: TypeKindTag.Keyword, value: Keyword.Boolean };
          break matched;
        }
        break;
    }
    kind = annotationKind;
  }
  const typeKind = kind;
  const init2 =
    typeKind.kind === TypeKindTag.Keyword && typeKind.value === Keyword.String ? init : isOxlint ? init.skipTypeWrappers() : init;
  const typeKind2 = kind;
  let name: string;
  let isInferrable: boolean;
  matched2: {
    switch (typeKind2.kind) {
      case TypeKindTag.Keyword:
        switch (typeKind2.value) {
          case Keyword.BigInt: {
            const unwrapped = withoutUnaryPrefix(init2, [UnOp.Minus]);
            name = "bigint";
            isInferrable = isFunctionCall(unwrapped, "BigInt") || isLiteral(unwrapped);
            break matched2;
          }
          case Keyword.Boolean: {
            const kind = init2.kind();
            name = "boolean";
            isInferrable =
              (kind.kind === ExprKindTag.Unary && kind.op === UnOp.Not) ||
              kind.kind === ExprKindTag.True ||
              kind.kind === ExprKindTag.False ||
              isFunctionCall(init2, "Boolean");
            break matched2;
          }
          case Keyword.Number: {
            const unwrapped = withoutUnaryPrefix(init2, [UnOp.Plus, UnOp.Minus]);
            const kind = unwrapped.kind();
            const isNumber =
              kind.kind === ExprKindTag.Number
                ? true
                : kind.kind === ExprKindTag.Ident
                  ? kind.value.isAny(["Infinity", "NaN"])
                  : isFunctionCall(unwrapped, "Number");
            name = "number";
            isInferrable = isNumber;
            break matched2;
          }
          case Keyword.Null: {
            const kind = init2.kind();
            const isNull = kind.kind === ExprKindTag.Null || (kind.kind === ExprKindTag.Regex && !isValidRegex(init2));
            name = "null";
            isInferrable = isNull;
            break matched2;
          }
          case Keyword.String: {
            const kind = init2.kind();
            name = "string";
            isInferrable = kind.kind === ExprKindTag.String || kind.kind === ExprKindTag.Template || isFunctionCall(init2, "String");
            break matched2;
          }
          case Keyword.Symbol:
            name = "symbol";
            isInferrable = isFunctionCall(init2, "Symbol");
            break matched2;
          case Keyword.Undefined: {
            const kind = init2.kind();
            name = "undefined";
            isInferrable = (kind.kind === ExprKindTag.Unary && kind.op === UnOp.Void) || init2.isIdent("undefined");
            break matched2;
          }
        }
        break;
      case TypeKindTag.Ref:
        if (typeKind2.name.is("RegExp")) {
          const kind = init2.kind();
          const isRegexp =
            kind.kind === ExprKindTag.Regex
              ? isValidRegex(init2)
              : kind.kind === ExprKindTag.New || kind.kind === ExprKindTag.Call
                ? kind.value.callee().isIdent("RegExp")
                : false;
          name = "RegExp";
          isInferrable = isRegexp;
          break matched2;
        }
        break;
    }
    return null;
  }
  return isInferrable ? name : null;
}

/**
 * `at` returns the range of ESLint's node. `removesTokenBefore` makes the fix also remove the `?` or `!` before the
 * annotation.
 */
function noInferrableTypesCheck(
  at: () => Span,
  annotation: TypeNode | null,
  init: Expr | null,
  removesTokenBefore: boolean,
  cx: Pinned<Cx<NoInferrableTypes>>,
): void {
  if (!(annotation !== null && init !== null)) return;
  const name = inferrableType(annotation, init);
  if (name === null) return;
  // oxlint points at the annotation.
  const reportSpan = cx.base.file.language.isOxlint ? annotation.annotationSpan() : at();
  const gone = pinned(
    cx
      .report(reportSpan, NO_INFERRABLE_TYPE)
      .data("type", name)
      .fix(fixer => {
        const annotation2 = annotation.annotationSpan();
        const fixes = pinned(vecOf([pinned(fixerRemove(fixer, annotation2))]));
        if (removesTokenBefore) {
          const token = tokenBefore(fixer, annotation2);
          if (token !== null) fixes.push(pinned(fixerRemove(fixer, token)));
        }
        return fixes;
      }),
  );
  gone.drop();
}
