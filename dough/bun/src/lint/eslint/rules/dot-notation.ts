"use on demand";
"use among threads";
import { Buf, concat } from "../../../../rust/buf.ts";
import { type Bytes, bytesNear, isText } from "../../../../rust/bytes.ts";
import { orNull } from "../../../../rust/core.ts";
import { isAscii } from "../../../../rust/highway.ts";
import { Vec, pinned, vecOf } from "../../../../rust/vec.ts";
import { ch, letters, subarray } from "dough";
import { isIdentifier } from "../../../bun-core/string/identifier.ts";
import type { Class } from "../../ast/decl.ts";
import { type Expr, ExprKindTag } from "../../ast/expr.ts";
import { ident } from "../../ast/index.ts";
import type { Ident } from "../../ast/name.ts";
import { type Stmt, StmtKindTag, StmtTag } from "../../ast/stmt.ts";
import { TypeKindTag, TypeNode } from "../../ast/ty.ts";
import { NodeKind } from "../../ast/walk.ts";
import type { Cx } from "../../context.ts";
import { type Fix, fixerRemove, fixerReplace, fixerReplace2 } from "../../fix.ts";
import { objectBoolOr, objectStr, optionsObject } from "../../options.ts";
import { Regex } from "../../regex/index.ts";
import { ThrownValidatorSyntaxError } from "../../regex/validator.ts";
import { Fixable, Kind, Message, Meta, On } from "../../rule.ts";
import type { File } from "../../runner.ts";
import { Span } from "../../span.ts";
import {
  type Tokens,
  type TokensToken,
  commentsExistBetween2,
  lastToken,
  tokenAfter,
  tokenBefore,
  tokensAfter,
} from "../../tokens/index.ts";
import { canTokensBeAdjacent, isDecimalInteger, isMemberExpression } from "../../utils/ast-utils.ts";
import { isOpeningBracketToken } from "../../utils/eslint-utils/token-predicate.ts";
import { isKeyword } from "../../utils/keywords.ts";
import { Chain, ExprTag, type Name as SemaHirName } from "../../../sema/hir.ts";
import type { Json } from "../../../sema/json.ts";

/** Enforce dot notation whenever possible. */
export class DotNotation implements Value {
  constructor(
    readonly allowsKeywords: boolean,
    readonly allowPattern: Pinned<Regex> | null,
  ) {}

  static get META(): Pinned<Meta> {
    return Meta.eslint("dot-notation", Kind.Suggestion).withFixable(Fixable.Code);
  }

  static get ON(): Pinned<On> {
    return On.new().withExprs([ExprTag.Index, ExprTag.Dot]).withStmts([StmtTag.Interface]).classes();
  }

  /** ESLint's `checkComputedProperty`, plus the conditions under which it's called. */
  checkComputedProperty<R, U>(e: Expr, cx: Pinned<Cx<R, U>>): void {
    const kind = e.kind();
    if (kind.kind !== ExprKindTag.Index) return;
    const { obj, index, chain } = kind;
    const indexKind = index.kind();
    let value: Bytes;
    let quote: string;
    switch (indexKind.kind) {
      case ExprKindTag.String:
        value = indexKind.value.bytes();
        quote = '"';
        break;
      case ExprKindTag.True:
        value = letters("true");
        quote = "";
        break;
      case ExprKindTag.False:
        value = letters("false");
        quote = "";
        break;
      case ExprKindTag.Null:
        value = letters("null");
        quote = "";
        break;
      case ExprKindTag.Template: {
        const template = indexKind.value;
        const templateValue = template.asStatic();
        if (templateValue !== null) {
          value = templateValue.bytes();
          quote = "`";
        } else {
          return;
        }
        break;
      }
      default:
        return;
    }
    const text: Bytes = value;
    if (
      !(isAscii(text) && isIdentifier(text)) ||
      (!this.allowsKeywords && isKeyword(text)) ||
      (this.allowPattern !== null && this.allowPattern.test(text))
    )
      return;
    const gone = pinned(
      cx
        .report(index, USE_DOT)
        .data<Pinned<Buf>>("key", concat(bytesNear(quote), text, bytesNear(quote)))
        .fix((fixer: File): Pinned<Fix> | null => {
          const iterator: Pinned<Tokens> = pinned(tokensAfter(fixer, obj));
          let leftBracket: TokensToken | null = null;
          for (let next: TokensToken | null = iterator.next(); next !== null; next = iterator.next()) {
            if (isOpeningBracketToken(next)) {
              leftBracket = next;
              break;
            }
          }
          if (leftBracket === null) return null;
          const rightBracket: TokensToken | null = lastToken(fixer, e);
          if (rightBracket === null) return null;
          if (commentsExistBetween2(fixer, leftBracket, rightBracket) && !fixer.language.isOxlint) return null;
          const text2 = pinned(new Buf(text.length + 3));
          if (chain !== Chain.Start) {
            if (isDecimalInteger(obj)) text2.push(ch(" "));
            text2.push(ch("."));
          }
          text2.add(text);
          const next: TokensToken | null = tokenAfter(fixer, e);
          if (next !== null && next.raw.start === rightBracket.raw.end && !canTokensBeAdjacent<Bytes, TokensToken>(text, next))
            text2.push(ch(" "));
          return fixerReplace<Span, Pinned<Buf>>(fixer, Span.new(leftBracket.raw.start, rightBracket.raw.end), text2);
        }),
    );
    gone.drop();
  }

  /** ESLint's listener for `MemberExpression`. `e` is a `Dot` or an `Index`. */
  checkMemberExpression<R, U>(e: Expr, cx: Pinned<Cx<R, U>>): void {
    const kind = e.kind();
    if (kind.kind === ExprKindTag.Index) {
      this.checkComputedProperty(e, cx);
      return;
    }
    if (kind.kind === ExprKindTag.Dot) {
      const { obj, name, chain } = kind;
      if (!this.allowsKeywords && isKeyword(name.bytes()) && (isMemberExpression(e) || (e.isJsxTagName() && e.file.language.isOxlint))) {
        // tsgolint listens for every PropertyAccessExpression, including a JSX tag name.
        reportKeyword(cx, name, e, chain === Chain.Start, obj.isIdent("let"));
      }
    }
  }

  /**
   * Same for the `a.b` of `implements a.b`, and of an interface's `extends a.b`. ESTree has a `MemberExpression`
   * there.
   */
  checkHeritage<R, U>(ty: TypeNode, cx: Pinned<Cx<R, U>>): void {
    const kind = ty.kind();
    if (kind.kind !== TypeKindTag.Ref) return;
    const name = kind.name;
    if (this.allowsKeywords) return;
    const file = name.file;
    const [from, to]: [usize, usize] = name.names.range();
    const names: Lasting<SemaHirName[]> = from <= to && to <= file.hir.names.length ? subarray(file.hir.names, from, to) : [];
    for (let i = 1; i < names.length; i++) {
      const namesName = names[i];
      const part = ident(file, namesName.text, namesName.pos());
      if (isKeyword(part.bytes())) {
        const isAfterLet = i === 1 && name.first()?.name.is("let") === true;
        reportKeyword(cx, part, null, false, isAfterLet);
      }
    }
  }

  /** True if a `Dot` can be reported and [`DotNotation::check_heritage`] can report anything. */
  checksKeywords(): boolean {
    return !this.allowsKeywords;
  }

  static new(options: Lasting<Json[]>): DotNotation {
    const options2 = optionsObject(options, 0);
    const str2 = objectStr(options2, "allowPattern");
    const pattern = str2 !== null && str2 !== "" ? str2 : null;
    const allowsKeywords = objectBoolOr(options2, "allowKeywords", true);
    const allowPattern: Pinned<Regex> | null = pattern !== null ? orNull(() => Regex.new(pattern, "u"), ThrownValidatorSyntaxError) : null;
    return new DotNotation(allowsKeywords, allowPattern);
  }

  narrow(file: File): On {
    const on = pinned(On.new().withExprs([ExprTag.Index]));
    if (!this.checksKeywords()) return on.copy();
    const on2 = pinned(on.withExprs([ExprTag.Dot]));
    if (file.isJs) return on2.copy();
    return on2.classes().withStmts([StmtTag.Interface]);
  }

  onExpr(e: Expr, cx: Pinned<Cx<DotNotation>>): void {
    this.checkMemberExpression(e, cx);
  }

  onStmt(statement: Stmt, cx: Pinned<Cx<DotNotation>>): void {
    const kind = statement.kind();
    if (kind.kind === StmtKindTag.Interface) {
      const interface_ = kind.value;
      for (const ty of interface_.extends().each(TypeNode)) {
        this.checkHeritage(ty, cx);
      }
    }
  }

  onClass(class_: Class, cx: Pinned<Cx<DotNotation>>): void {
    for (const ty of class_.implements().each(TypeNode)) {
      this.checkHeritage(ty, cx);
    }
  }

  start(given: File): true | null {
    return true;
  }
}

const USE_DOT: Message = Message.new("useDot", "[{{key}}] is better written in dot notation.");

const USE_BRACKETS: Message = Message.new("useBrackets", ".{{key}} is a syntax error.");

/** True if `e`, an `a.b`, can be written `a["b"]`. It can't in a JSX tag name or in a decorator without parentheses. */
function canBeComputed(e: Expr): boolean {
  if (e.isJsxTagName()) return false;
  let outermost = e;
  while (!outermost.isParenthesized()) {
    const outermostParent = outermost.parent();
    if (outermostParent.kind !== NodeKind.Expr) break;
    const parent = outermostParent.value;
    if (!(parent.object()?.eq2(outermost) === true || parent.callee()?.eq2(outermost) === true)) break;
    outermost = parent;
  }
  if (outermost.isParenthesized()) return true;
  const before = tokenBefore(e.file, outermost);
  return !(before !== null && isText(before.text(), "@"));
}

/**
 * Reports the `name` of `object.name`, which is a keyword. `member` is the `Dot`, or `None` for a name in a heritage
 * clause.
 */
function reportKeyword<R, U>(cx: Pinned<Cx<R, U>>, name: Ident, member: Expr | null, isOptional: boolean, isAfterLet: boolean): void {
  const gone = pinned(
    cx
      .report(name, USE_BRACKETS)
      .data("key", name)
      .fix((fixer): Pinned<Vec<Pinned<Fix>>> | null => {
        // tsgolint adds the brackets even where they're a syntax error.
        if (fixer.language.isOxlint && !(member !== null && canBeComputed(member))) return null;
        const dot = tokenBefore(fixer, name);
        if (dot === null) return null;
        // A statement that starts with `let[` declares variables. tsgolint ignores comments.
        if ((isAfterLet && !isOptional) || (commentsExistBetween2(fixer, dot, name) && !fixer.language.isOxlint)) return null;
        const brackets = pinned(fixerReplace2<Ident, Pinned<Buf>>(fixer, name, concat(letters('["'), name.bytes(), letters('"]'))));
        return isOptional ? vecOf<Pinned<Fix>>([brackets]) : vecOf<Pinned<Fix>>([pinned(fixerRemove(fixer, dot)), brackets]);
      }),
  );
  gone.drop();
}
