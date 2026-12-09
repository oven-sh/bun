"use on demand";
"use among threads";
import { Buf, concat } from "../../../../rust/buf.ts";
import { type Bytes, NOTHING, isSame } from "../../../../rust/bytes.ts";
import { isSomeAnd } from "../../../../rust/core.ts";
import { pinned } from "../../../../rust/vec.ts";
import { letters } from "dough";
import { withoutPrefix } from "../../../bun-core/string/immutable.ts";
import { type Class, Member } from "../../ast/decl.ts";
import { type Expr, ExprKindTag } from "../../ast/expr.ts";
import { Stmt, type StmtKind, StmtKindTag, StmtTag, getValueOfStmtKind_2 } from "../../ast/stmt.ts";
import type { Cx } from "../../context.ts";
import { type Fix, fixerInsertAfter, fixerInsertBefore2, fixerRemove, fixerReplace } from "../../fix.ts";
import { Codegen } from "../../oxlint/codegen.ts";
import { Fixable, Kind, Message, Meta, On, Plugin } from "../../rule.ts";
import type { File } from "../../runner.ts";
import type { Span } from "../../span.ts";
import { ExprTag, FLAGS_ABSTRACT, FLAGS_ACCESSOR, FLAGS_STATIC, MemberKind } from "../../../sema/hir.ts";
import type { Json } from "../../../sema/json.ts";

/** Prefers class field declarations over `this` assignments in constructors for static values. */
export class PreferClassFields implements Value {
  static get META(): Pinned<Meta> {
    return Meta.oxlint(Plugin.Unicorn, "prefer-class-fields", Kind.Suggestion).withFixable(Fixable.Code).getHasSuggestions();
  }

  static get ON(): Pinned<On> {
    return On.new().classes();
  }

  static new(given: Lasting<Json[]>): PreferClassFields {
    return new PreferClassFields();
  }

  onClass(class_: Class, cx: Pinned<Cx<PreferClassFields>>): void {
    // An overload signature counts as the constructor, so a class with overloads is skipped.
    const constructor_ = class_.members().find(Member, member => member.isConstructor());
    if (constructor_ === null) return;
    const func = constructor_.func();
    const statements = func !== null ? func.bodyStatements() : null;
    if (statements === null) return;
    const first = statements.find(Stmt, it => it.tag() !== StmtTag.Empty && it.directive() === null);
    const stmt: [Stmt, StmtKind] | null = first !== null ? [first, first.kind()] : null;
    if (!(stmt !== null && stmt[1].kind === StmtKindTag.Expr)) return;
    const statement = stmt[0];
    const assignment = getValueOfStmtKind_2(stmt[1]);
    const kind = assignment.kind();
    if (!(kind.kind === ExprKindTag.Assign && kind.op === 255)) return;
    const { target, value } = kind;
    const targetKind = target.kind();
    if (targetKind.kind !== ExprKindTag.Dot) return;
    const { obj, name } = targetKind;
    if (obj.tag() !== ExprTag.This || obj.isParenthesized() || assignment.isParenthesized() || value.isParenthesized()) return;
    switch (value.tag()) {
      case ExprTag.String:
      case ExprTag.Number:
      case ExprTag.True:
      case ExprTag.False:
      case ExprTag.Null:
      case ExprTag.BigInt:
      case ExprTag.Regex:
        break;
      default:
        return;
    }
    const propertyName = withoutPrefix(name.bytes(), letters("#"));
    let member: Member | null = null;
    for (const it of class_.members().each(Member)) {
      if (it.kind() === MemberKind.Property && (it.flags() & (FLAGS_STATIC | FLAGS_ABSTRACT | FLAGS_ACCESSOR)) === 0) {
        const key = it.key();
        if (
          key !== null &&
          !key.isComputed() &&
          isSomeAnd(key.getName(), name => isSame(withoutPrefix(name.bytes(), letters("#")), propertyName))
        ) {
          member = it;
          break;
        }
      }
    }
    const existingProperty = member;
    const oldValue: Expr | null = existingProperty !== null ? existingProperty.init() : null;
    if (oldValue !== null) {
      const gone = pinned(
        cx
          .report(assignment, SAME_NAMED_FIELD)
          .suggest(REPLACE_ASSIGNMENT, (fixer: File): [Pinned<Fix>, Pinned<Fix>] => [
            pinned(fixerRemove(fixer, statement)),
            fixerReplace<Span, Pinned<Buf>>(fixer, oldValue.outerSpan(), print(NOTHING, value, NOTHING)),
          ]),
      );
      gone.drop();
      return;
    }
    const gone = pinned(
      cx.report(assignment, PREFER_CLASS_FIELDS).fix((fixer: File): [Pinned<Fix>, Pinned<Fix>] | null => {
        let declaration: Pinned<Fix>;
        if (existingProperty !== null) {
          const key = existingProperty.key();
          const endOfKey: Span | null = key !== null ? key.span(fixer) : null;
          const ty = existingProperty.ty();
          const span: Span | null = ty !== null ? ty.outerSpan() : null;
          const declared: Span | null = span ?? endOfKey;
          if (declared === null) return null;
          declaration = fixerInsertAfter<Span, Pinned<Buf>>(fixer, declared, print(letters(" = "), value, NOTHING));
        } else {
          declaration = fixerInsertBefore2<Member, Pinned<Buf>>(
            fixer,
            constructor_,
            print(concat(propertyName, letters(" = ")).bytes(), value, letters(";\n")),
          );
        }
        return [pinned(fixerRemove(fixer, statement)), declaration];
      }),
    );
    gone.drop();
  }

  start(given: File): true | null {
    return true;
  }
}

const PREFER_CLASS_FIELDS: Message = Message.new(
  "",
  "Prefer class field declaration over `this` assignment in constructor for static values.",
);

const SAME_NAMED_FIELD: Message = Message.new("", "Encountered same-named class field declaration and `this` assignment in constructor.");
const REPLACE_ASSIGNMENT: Message = Message.new("", "Replace `this` assignment with class field declaration");

function print(before: Bytes, value: Expr, after: Bytes): Buf {
  "use inline";
  const codegen = pinned(Codegen.default());
  codegen.code.add(before);
  codegen.printExpression(value);
  codegen.code.add(after);
  return codegen.code.moved();
}
