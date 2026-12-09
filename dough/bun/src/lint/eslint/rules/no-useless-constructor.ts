"use on demand";
"use among threads";
import { isText } from "../../../../rust/bytes.ts";
import { pinned } from "../../../../rust/vec.ts";
import { ch } from "dough";
import { type Member, Modifier, Param, TypeParam } from "../../ast/decl.ts";
import { Expr, ExprKindTag } from "../../ast/expr.ts";
import { type Iter, type List, slice } from "../../ast/index.ts";
import { PatTag } from "../../ast/pat.ts";
import { Stmt, StmtKindTag } from "../../ast/stmt.ts";
import { NodeKind } from "../../ast/walk.ts";
import type { Cx } from "../../context.ts";
import { fixerReplace2 } from "../../fix.ts";
import { Kind, Message, Meta, On } from "../../rule.ts";
import type { File } from "../../runner.ts";
import { Span } from "../../span.ts";
import { type TokensToken, nextToken, tokenAfter, tokenBefore, tokensIn_DeclMember } from "../../tokens/index.ts";
import { canContinueExpressionInClassBody, needsPrecedingSemicolon } from "../../utils/ast-utils.ts";
import { ExprTag, FLAGS_PRIVATE, FLAGS_PROTECTED, FLAGS_PUBLIC } from "../../../sema/hir.ts";
import type { Json } from "../../../sema/json.ts";

/** Disallow unnecessary constructors. */
export class NoUselessConstructor implements Value {
  static get META(): Pinned<Meta> {
    return Meta.eslint("no-useless-constructor", Kind.Suggestion).getHasSuggestions();
  }

  static get ON(): Pinned<On> {
    return On.new().getMembers();
  }

  static new(given: Lasting<Json[]>): NoUselessConstructor {
    return new NoUselessConstructor();
  }

  onMember(member: Member, cx: Pinned<Cx<NoUselessConstructor>>): void {
    "use inline";
    noUselessConstructorCheck(member, cx);
  }

  start(given: File): true | null {
    return true;
  }
}

const NO_USELESS_CONSTRUCTOR: Message = Message.new("noUselessConstructor", "Useless constructor.");

/** oxlint's messages. */
const EMPTY_CONSTRUCTOR: Message = Message.new("noUselessConstructor", "Empty constructors are unnecessary");

const REDUNDANT_SUPER_CALL: Message = Message.new("noUselessConstructor", "Redundant super call in constructor");
const REMOVE_CONSTRUCTOR: Message = Message.new("removeConstructor", "Remove the constructor.");

/** Returns the arguments, if `body` is a single `super` call. */
function singleSuperCall(body: List<Stmt>): List<Expr> | null {
  if (body.getLen(Stmt) !== 1) return null;
  const stmt = body.first(Stmt);
  if (stmt === null) return null;
  const expr = stmt.asExpr();
  if (expr === null) return null;
  const call = expr.asCall();
  if (call === null) return null;
  return call.callee().tag() === ExprTag.Super ? call.args() : null;
}

/** True if binding `param` has no side effects. A default value and destructuring can have some. */
function isSimple(param: Param): boolean {
  return param.default() === null && (param.isRest() || param.pat().tag() === PatTag.Ident);
}

/** `super(...arguments)` passes all arguments through. */
function isSpreadArguments(args: List<Expr>): boolean {
  if (args.getLen(Expr) !== 1) return false;
  const expr = args.first(Expr);
  const exprKind = expr !== null ? expr.kind() : null;
  return exprKind !== null && exprKind.kind === ExprKindTag.Spread && exprKind.value.isIdent("arguments");
}

function isValidPair(param: Param, arg: Expr): boolean {
  const kind = arg.kind();
  let arg2: Expr;
  if (kind.kind === ExprKindTag.Spread && param.isRest()) {
    arg2 = kind.value;
  } else {
    if (param.isRest()) return false;
    arg2 = arg;
  }
  const ident = arg2.asIdent();
  if (ident === null) return false;
  const paramIdent = param.pat().asIdent();
  return paramIdent !== null && paramIdent.eq2(ident);
}

function isPassingThrough(params: List<Param>, args: List<Expr>): boolean {
  if (params.getLen(Param) !== args.getLen(Expr)) return false;
  const iterator: Pinned<Iter<Param>> = params.iter();
  const collect = args.collect(Expr).all();
  let found: boolean = true;
  let count = 0;
  for (let next: Param | null = iterator.next(Param); next !== null; next = iterator.next(Param)) {
    if (count >= collect.length) break;
    const i = count++;
    if (!isValidPair(next, collect[i])) {
      found = false;
      break;
    }
  }
  return found;
}

/** `hasThis` is true if a `this` parameter comes before `params`. No argument can match it. */
function isRedundantSuperCall(body: List<Stmt>, params: List<Param>, hasThis: boolean): boolean {
  const args = singleSuperCall(body);
  return (
    args !== null &&
    params.every(Param, param => !!isSimple(param)) &&
    (isSpreadArguments(args) || (!hasThis && isPassingThrough(params, args)))
  );
}

/** The whole rule, for a class member. typescript-eslint's rule of the same name behaves the same. */
export function noUselessConstructorCheck<R>(member: Member, cx: Pinned<Cx<R>>): void {
  "use inline";
  if (member.isConstructor()) checkConstructor(member, cx);
}

function checkConstructor<R>(member: Member, cx: Pinned<Cx<R>>): void {
  "use noinline";
  const func = member.func();
  const parent = member.parent();
  if (!(func !== null && parent.kind === NodeKind.Class)) return;
  const class_ = parent.value;
  const body = func.bodyStatements();
  if (body === null) return;
  const params = func.params();
  const hasSuperClass = class_.extends() !== null;
  const isUseless = hasSuperClass ? isRedundantSuperCall(body, params, func.thisParam() !== null) : body.isEmpty(Stmt);
  const hasUsefulAccessibility =
    (member.flags() & (FLAGS_PROTECTED | FLAGS_PRIVATE)) !== 0 || (hasSuperClass && (member.flags() & FLAGS_PUBLIC) !== 0);
  if (!isUseless || hasUsefulAccessibility) return;
  let found: boolean = false;
  for (const it of params.each(Param)) {
    let isParameterProperty = it.isParameterProperty();
    if (!isParameterProperty) {
      const iterator = it.modifiers().iter();
      let expr: Expr | null = null;
      for (const modifier of it.modifiers().each(Modifier)) {
        const decorator = modifier.decorator();
        if (decorator === null) continue;
        expr = decorator;
        break;
      }
      isParameterProperty = expr !== null;
    }
    if (isParameterProperty) {
      found = true;
      break;
    }
  }
  if (found) return;
  // The token before the first `(`, which can be in the type parameters.
  const memberName = member.constructorKeyword();
  let nameEnd: u32;
  if (memberName !== null && func.typeParams().isEmpty(TypeParam)) {
    nameEnd = memberName.span().end;
  } else {
    const file = cx.base.file;
    const iterator = pinned(tokensIn_DeclMember(file, member));
    let paren: TokensToken | null = null;
    for (let next = iterator.next(); next !== null; next = iterator.next()) {
      if (next.isPunctuator("(")) {
        paren = next;
        break;
      }
    }
    const before = paren !== null ? tokenBefore(file, paren) : null;
    if (before === null) return;
    nameEnd = before.raw.end;
  }
  // oxlint points at the whole of an empty constructor, and at the name of one that only calls `super`.
  // Before ESLint 10 it's the whole constructor.
  const name = member.constructorKeyword();
  const location =
    cx.base.file.language.isOxlint && name !== null && hasSuperClass
      ? name.span()
      : cx.base.file.language.isOxlint
        ? member.span()
        : !(cx.base.file.language.isOxlint as boolean) && cx.base.file.language.eslintMajor < 10
          ? member.span()
          : Span.new(member.span().start, nameEnd);
  const message = !(cx.base.file.language.isOxlint as boolean)
    ? NO_USELESS_CONSTRUCTOR
    : (cx.base.file.language.isOxlint as boolean) && !hasSuperClass
      ? EMPTY_CONSTRUCTOR
      : REDUNDANT_SUPER_CALL;
  const gone = pinned(
    cx
      .report(location, message)
      .labelsWith(labels => {
        if (hasSuperClass) {
          const stmt = body.first(Stmt);
          const stmtKind = stmt !== null ? stmt.kind() : null;
          if (stmtKind !== null && stmtKind.kind === StmtKindTag.Expr) {
            const superCall = stmtKind.value;
            labels.first("This constructor is unnecessary,");
            labels.push(superCall, "because it only passes arguments through to the superclass");
            return;
          }
        }
      })
      .suggest(REMOVE_CONSTRUCTOR, fixer => {
        const bytes = slice(fixer, nextToken(fixer.hir.text, member.span().end));
        let canContinue: boolean;
        if (
          (bytes.length === 1 && bytes[0] === ch("[")) ||
          (bytes.length === 1 && bytes[0] === ch("*")) ||
          isText(bytes, "in") ||
          isText(bytes, "instanceof")
        ) {
          canContinue = true;
        } else if (bytes.length >= 1 && (bytes[0] === ch("<") || bytes[0] === ch("-"))) {
          // It can be an HTML-like comment.
          const token = tokenAfter(fixer, member);
          canContinue = token !== null && canContinueExpressionInClassBody(token);
        } else {
          canContinue = false;
        }
        const addsSemicolon = canContinue && needsPrecedingSemicolon(member);
        return pinned(fixerReplace2(fixer, member, addsSemicolon ? ";" : ""));
      }),
  );
  gone.drop();
}
