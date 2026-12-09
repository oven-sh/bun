"use on demand";
"use among threads";
import { isText } from "../../../../rust/bytes.ts";
import { holdsFor } from "../../../../rust/core.ts";
import { type Call, Expr, ExprKindTag } from "../../ast/expr.ts";
import { type Pat, PatElem, PatKindTag, PatTag } from "../../ast/pat.ts";
import type { VarDecl } from "../../ast/stmt.ts";
import { NodeKind } from "../../ast/walk.ts";
import type { Cx } from "../../context.ts";
import { isMethodCall, staticPropertyInfo, staticPropertyName } from "../../oxlint/ast-util.ts";
import { Kind, Message, Meta, On, Plugin } from "../../rule.ts";
import type { File } from "../../runner.ts";
import { Reference, referenceList } from "../../semantic/index.ts";
import { mentionsBit } from "../../source.ts";
import { isNumber0, isNumberValue, outermostWrapper } from "../unicorn.ts";
import { bitOfName } from "../../../model/lint/source.ts";
import { ExprTag, UnOp } from "../../../sema/hir.ts";
import type { Json } from "../../../sema/json.ts";

const FILTER_BIT: u32 = bitOfName("filter");

/**
 * Encourages using `Array.prototype.find` and `Array.prototype.findLast` instead of taking the first or last matching
 * element from `filter(...)`.
 */
export class PreferArrayFind implements Value {
  static get META(): Pinned<Meta> {
    return Meta.oxlint(Plugin.Unicorn, "prefer-array-find", Kind.Suggestion).withWithTypes("prefer-find");
  }

  static get ON(): Pinned<On> {
    return PREFER_ARRAY_FIND_ON;
  }

  static new(given: Lasting<Json[]>): PreferArrayFind {
    return new PreferArrayFind();
  }

  narrow(file: File): On {
    if (mentionsBit(file, FILTER_BIT)) return PREFER_ARRAY_FIND_ON.copy();
    return On.new();
  }

  onExpr(e: Expr, cx: Pinned<Cx<PreferArrayFind>>): void {
    const call = e.asCall();
    if (call !== null && isFilterCall(call) && isOnlyFirstOrLastUsed(e)) {
      // The name `filter`.
      const callee = call.callee();
      const propertyInfo = staticPropertyInfo(callee);
      const property = propertyInfo !== null && !callee.isParenthesized() ? propertyInfo : null;
      cx.report(property !== null ? property[0] : e.span(), PREFER_ARRAY_FIND)
        .unlessClaimed(e)
        .drop();
    }
  }

  start(given: File): true | null {
    return true;
  }
}

const PREFER_ARRAY_FIND: Message = Message.new("", "Prefer `find` over filtering and accessing the first result.");
const PREFER_ARRAY_FIND_ON: Pinned<On> = On.new().methodCalls(["filter"]);

function isFilterCall(call: Call): boolean {
  if (!isMethodCall(call, null, ["filter"], 1, 2)) return false;
  const args = call.args().first(Expr);
  return args !== null && args.tag() !== ExprTag.Spread;
}

/** `[a]` or `[a = 1]`, but not `[]`, `[,]`, `[...a]` or `[a, b]`. */
function isArrayPatternOfOne(pat: Pat): boolean {
  const kind = pat.kind();
  if (kind.kind === PatKindTag.Array) {
    const elements = kind.value;
    if (elements.getLen(PatElem) === 1) {
      const it = elements.first(PatElem);
      if (it !== null && it.pat() !== null && !it.isRest()) return true;
    }
  }
  return false;
}

/** The same for an assignment target. */
function isArrayTargetOfOne(target: Expr): boolean {
  const kind = target.kind();
  if (kind.kind === ExprKindTag.Array) {
    const elements = kind.value;
    if (elements.getLen(Expr) === 1) {
      const it = elements.first(Expr);
      if (it !== null && holdsFor(it.tag(), tag => !(tag === ExprTag.Missing || tag === ExprTag.Spread))) return true;
    }
  }
  return false;
}

/** `filterCall` is `a.filter(f)`. */
function isOnlyFirstOrLastUsed(filterCall: Expr): boolean {
  if (!filterCall.isParenthesized() && !filterCall.isChainRoot()) {
    const parent = filterCall.parent();
    if (parent.kind === NodeKind.VarDecl) {
      const declarator = parent.value;
      return isFirstDeclared(declarator);
    }
    if (parent.kind === NodeKind.Expr) {
      const parent2 = parent.value;
      const kind = parent2.kind();
      if (kind.kind === ExprKindTag.Assign) return isArrayTargetOfOne(kind.target) && !parent2.isAssignmentTarget();
    }
  }
  const object = outermostWrapper(filterCall);
  if (object === null) return false;
  const objectParent = object.parent();
  if (objectParent.kind !== NodeKind.Expr) return false;
  const member = objectParent.value;
  if (member.object()?.eq2(object) !== true) return false;
  const memberIndex = member.index();
  if (memberIndex !== null && isNumber0(memberIndex)) return !isLeftHandSide(member);
  // `.shift()`, `.pop()`, `.at(0)`, `.at(-1)`
  const method = staticPropertyName(member);
  const callee = outermostWrapper(member);
  if (!(method !== null && callee !== null)) return false;
  const calleeParent = callee.parent();
  if (calleeParent.kind !== NodeKind.Expr) return false;
  const parent = calleeParent.value;
  const call = parent.asCall();
  const call2 = call !== null && call.callee().eq2(callee) ? call : null;
  if (call2 === null) return false;
  const args = call2.args();
  const bytes = method.bytes();
  const index = args.first(Expr);
  if ((isText(bytes, "shift") || isText(bytes, "pop")) && index === null) return true;
  if (isText(bytes, "at") && index !== null && args.getLen(Expr) === 1 && !index.isParenthesized()) {
    const kind = index.kind();
    if (kind.kind === ExprKindTag.Unary && kind.op === UnOp.Minus) return isNumberValue(kind.operand, 1);
    return isNumberValue(index, 0);
  }
  return false;
}

/** `declarator` is `.. = a.filter(f)`. */
function isFirstDeclared(declarator: VarDecl): boolean {
  const pat = declarator.pat();
  if (pat.tag() !== PatTag.Ident) return isArrayPatternOfOne(pat);
  const parent = declarator.parent();
  if (parent.kind === NodeKind.Stmt && parent.value.isExported()) return false;
  // `const foo = a.filter(f); foo[0]; [bar] = foo;`
  const symbol = pat.symbol();
  if (symbol === null) return false;
  let isFirstUsed: boolean = false;
  const all = referenceList(symbol.file).ofVariable(symbol.index);
  const list = referenceList(symbol.file).all.all();
  for (const item of all) {
    const reference = new Reference(symbol.file, list[item]);
    const ident = reference.expr();
    if (!(ident !== null && !ident.isParenthesized())) {
      // oxlint doesn't count the name in a declaration as a reference.
      if (reference.node().kind === NodeKind.Pat) continue;
      return false;
    }
    const parent = ident.parent();
    if (parent.kind === NodeKind.VarDecl) {
      const more = isArrayPatternOfOne(parent.value.pat());
      isFirstUsed ||= more;
    } else if (parent.kind === NodeKind.Expr) {
      const parent2 = parent.value;
      const kind = parent2.kind();
      if (kind.kind === ExprKindTag.Index && isNumber0(kind.index)) {
        isFirstUsed = true;
      } else if (kind.kind === ExprKindTag.Assign && !kind.target.eq2(ident) && !parent2.isAssignmentTarget()) {
        const more = isArrayTargetOfOne(kind.target);
        isFirstUsed ||= more;
      } else {
        return false;
      }
    } else {
      return false;
    }
  }
  return isFirstUsed;
}

/** `member` is `a.filter(f)[0]`. */
function isLeftHandSide(member: Expr): boolean {
  const memberParent = member.parent();
  if (memberParent.kind !== NodeKind.Expr) return false;
  const parent = memberParent.value;
  const kind = parent.kind();
  switch (kind.kind) {
    case ExprKindTag.Assign:
      return kind.target.eq2(member) || (!member.isParenthesized() && parent.isAssignmentTarget());
    case ExprKindTag.Unary: {
      if (kind.op === UnOp.Delete) return !member.isParenthesized();
      const op = kind.op;
      if (op === UnOp.PreInc || op === UnOp.PreDec || op === UnOp.PostInc || op === UnOp.PostDec) return true;
      return false;
    }
    case ExprKindTag.Array:
      return parent.isAssignmentTarget();
    default:
      return false;
  }
}
