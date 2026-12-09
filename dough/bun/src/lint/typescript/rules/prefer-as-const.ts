"use on demand";
"use among threads";
import { isSame, startsWithText } from "../../../../rust/bytes.ts";
import { numberAbs } from "../../../../rust/formatting.ts";
import { pinned } from "../../../../rust/vec.ts";
import { floatOf } from "dough";
import { ExprKindTag } from "../../../ahead.ts";
import type { Member } from "../../ast/decl.ts";
import type { Expr } from "../../ast/expr.ts";
import type { VarDecl } from "../../ast/stmt.ts";
import { TypeKindTag, type TypeNode, TypeTag } from "../../ast/ty.ts";
import type { Cx } from "../../context.ts";
import { type Fix, fixerInsertAfter, fixerRemove, fixerReplace2 } from "../../fix.ts";
import { Fixable, Kind, Message, Meta, On } from "../../rule.ts";
import type { File } from "../../runner.ts";
import { ExprTag, FLAGS_ABSTRACT, FLAGS_ACCESSOR, MemberKind } from "../../../sema/hir.ts";
import type { Json } from "../../../sema/json.ts";

/** Enforce the use of `as const` over literal type. */
export class PreferAsConst implements Value {
  static get META(): Pinned<Meta> {
    return Meta.typescript("prefer-as-const", Kind.Suggestion).withFixable(Fixable.Code).getHasSuggestions().recommended();
  }

  static get ON(): Pinned<On> {
    return On.new().withExprs([ExprTag.As]).varDecls().getMembers();
  }

  static new(given: Lasting<Json[]>): PreferAsConst {
    return new PreferAsConst();
  }

  onExpr(e: Expr, cx: Pinned<Cx<PreferAsConst>>): void {
    const kind = e.kind();
    if (kind.kind === ExprKindTag.As) {
      const { expr, ty } = kind;
      if (isSameLiteral(expr, ty) && !(cx.base.file.language.isOxlint && e.isAngleBracketAssertion())) {
        // oxlint ignores `<"a">"a"`.
        cx.report(ty, PREFER_CONST_ASSERTION)
          .fix(fixer => pinned(fixerReplace2(fixer, ty, "const")))
          .drop();
      }
    }
  }

  onVarDecl(declaration: VarDecl, cx: Pinned<Cx<PreferAsConst>>): void {
    checkAnnotation(() => declaration.init(), declaration.ty(), cx);
  }

  onMember(member: Member, cx: Pinned<Cx<PreferAsConst>>): void {
    if (member.kind() === MemberKind.Property && (member.flags() & (FLAGS_ACCESSOR | FLAGS_ABSTRACT)) === 0 && !member.isSignature()) {
      checkAnnotation(() => member.init(), member.ty(), cx);
    }
  }

  start(given: File): true | null {
    return true;
  }
}

const PREFER_CONST_ASSERTION: Message = Message.new("preferConstAssertion", "Expected a `const` instead of a literal type assertion.");

const VARIABLE_CONST_ASSERTION: Message = Message.new(
  "variableConstAssertion",
  "Expected a `const` assertion instead of a literal type annotation.",
);

const VARIABLE_SUGGEST: Message = Message.new("variableSuggest", "You should use `as const` instead of type annotation.");

/** oxlint compares string and number values, and doesn't handle any other literals. */
function oxlintIsSameLiteral(value: Expr, ty: TypeNode): boolean {
  const kind = value.kind();
  const tyKind = ty.kind();
  if (kind.kind === ExprKindTag.String && tyKind.kind === TypeKindTag.StringLit) {
    const value = kind.value;
    const tyValue = tyKind.value;
    return value.eq2(tyValue) && !startsWithText(ty.text(), "`");
  }
  if (kind.kind === ExprKindTag.Number && tyKind.kind === TypeKindTag.NumberLit) {
    const value: number = kind.value;
    const tyValue: number = tyKind.value;
    return numberAbs(+(value - tyValue)) < floatOf(0x3cb0000000000000n);
  }
  return false;
}

/** True if `value` is a literal and `ty` is that literal's type, written the same way. */
function isSameLiteral(value: Expr, ty: TypeNode): boolean {
  if (value.file.language.isOxlint) return oxlintIsSameLiteral(value, ty);
  const tag = ty.tag();
  let holds: boolean = tag === TypeTag.StringLit || tag === TypeTag.NumberLit || tag === TypeTag.BigIntLit || tag === TypeTag.BoolLit;
  if (holds) {
    switch (value.tag()) {
      case ExprTag.String:
      case ExprTag.Number:
      case ExprTag.BigInt:
      case ExprTag.True:
      case ExprTag.False:
        holds = true;
        break;
      default:
        holds = false;
    }
  }
  return holds && isSame(value.text(), ty.text());
}

/** `name: ty = value` */
function checkAnnotation(value: () => Expr | null, ty: TypeNode | null, cx: Pinned<Cx<PreferAsConst>>): void {
  if (ty !== null) {
    const expr = value();
    if (expr !== null && isSameLiteral(expr, ty)) {
      const fix = (fixer: File): [Pinned<Fix>, Pinned<Fix>] => [
        pinned(fixerRemove(fixer, ty.annotationSpan())),
        pinned(fixerInsertAfter(fixer, expr, " as const")),
      ];
      // typescript-eslint's suggestion is a fix in oxlint.
      if (cx.base.file.language.isOxlint) {
        cx.report(ty, VARIABLE_CONST_ASSERTION).fix(fix).drop();
      } else {
        cx.report(ty, VARIABLE_CONST_ASSERTION).suggest(VARIABLE_SUGGEST, fix).drop();
      }
    }
  }
}
