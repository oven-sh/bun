"use on demand";
"use among threads";
import { Ref, wrappingSub } from "../../../../../rust/core.ts";
import { Records } from "../../../../../rust/records.ts";
import { Vec, pinned } from "../../../../../rust/vec.ts";
import { ch, subarray } from "dough";
import { containsJsLineBreak } from "../../../../bun-core/string/immutable/whitespace.ts";
import { Prop } from "../../../ast/decl.ts";
import { Expr as AstExprExpr, ExprKindTag as ExprExprKindTag } from "../../../ast/expr.ts";
import { type List, hasRareSyntax, slice } from "../../../ast/index.ts";
import { exprInTree } from "../../../ast/reach.ts";
import { Stmt, StmtKindTag, StmtTag } from "../../../ast/stmt.ts";
import { NodeKind } from "../../../ast/walk.ts";
import { Stage, SyntaxError, firstParserError } from "../index.ts";
import type { File } from "../../../runner.ts";
import { Span } from "../../../span.ts";
import { skipTrivia } from "../../../tokens/index.ts";
import { CowKind } from "../../../../model/alloc/borrow.ts";
import { init, isSafeToRecurse } from "../../../../model/core/util.ts";
import { Chain, ExprKindTag as HirExprKindTag, ExprTag, ODD_TARGET, PropKind, UnOp } from "../../../../sema/hir.ts";

const enum Problem {
  CannotAssign,
  Instantiation,
  PatternWithOperator,
  DefaultWithOperator,
  BadRest,
  RestNotLast,
  CommaAfterRest,
  Unexpected,
}

function problemMessage(self: Problem): string {
  switch (self) {
    case Problem.CannotAssign:
      return "Cannot assign to this expression";
    case Problem.Instantiation:
      return "The left-hand side of an assignment expression must be a variable or a property access.";
    case Problem.PatternWithOperator:
      return "Invalid left-hand side in assignment";
    case Problem.DefaultWithOperator:
      return "Only '=' operator can be used for specifying default value.";
    case Problem.BadRest:
      return "Invalid rest element target in destructuring assignment";
    case Problem.RestNotLast:
      return "Spread must be last element";
    case Problem.CommaAfterRest:
      return "A rest parameter or binding pattern may not have a trailing comma.";
    default:
      return "Unexpected token";
  }
}

function problemHelp(self: Problem): string {
  switch (self) {
    case Problem.DefaultWithOperator:
      return "Replace this operator with `=`.";
    case Problem.BadRest:
      return "Expected an identifier or member expression, like `...rest` or `...obj.prop`.";
    case Problem.CommaAfterRest:
      return "Remove the trailing comma here";
    default:
      return "";
  }
}

class Found implements Value {
  constructor(
    /** How far oxc has read when it reports the error. */
    readonly noticed: u32,
    readonly isFatal: boolean,
    readonly label: Span,
    readonly problem: Problem,
  ) {}
}

class Targets implements Value {
  constructor(
    readonly file: File,
    readonly found: Inline<Pinned<Vec<Found>>>,
    /** `Found.noticed` for the target being converted. */
    public noticed: u32,
  ) {}

  report(this: Pinned<Targets>, label: Span, problem: Problem): void {
    "use inline";
    this.found.push(new Found(this.noticed, /* isFatal */ false, label, problem));
  }

  /** Records a fatal error. Returns `false`, which every conversion propagates so that nothing more is converted. */
  stop(this: Pinned<Targets>, label: Span, problem: Problem): boolean {
    "use inline";
    this.found.push(new Found(this.noticed, /* isFatal */ true, label, problem));
    return false;
  }

  /** `AssignmentTarget.cover` */
  target(this: Pinned<Targets>, it: AstExprExpr): boolean {
    if (!isSafeToRecurse(init())) return true;
    const kind = it.kind();
    if (kind.kind === ExprExprKindTag.Array) {
      const elements = kind.value;
      if (!it.isParenthesized()) return this.array(elements);
    }
    if (kind.kind === ExprExprKindTag.Object) {
      const props = kind.value;
      if (!it.isParenthesized()) return this.object(props);
    }
    return this.simple(it);
  }

  /** `SimpleAssignmentTarget::cover` */
  simple(this: Pinned<Targets>, it: AstExprExpr): boolean {
    const kind = it.kind();
    switch (kind.kind) {
      case ExprExprKindTag.Array:
      case ExprExprKindTag.Object:
        if (it.isParenthesized()) {
          const ref: Gc<Ref<Lasting<Span[]>>> = new Ref<Lasting<Span[]>>(it.parens());
          const left = ref.value;
          if (left.length > 0) ref.value = subarray(left, 1);
          const parentheses = left.length > 0 ? left[0] : it.span();
          return this.stop(parentheses, Problem.CannotAssign);
        }
        break;
    }
    if (isNameOrMember(it)) return true;
    switch (kind.kind) {
      case ExprExprKindTag.As:
        if (isNameOrMember(innermost(kind.expr))) return true;
        break;
      case ExprExprKindTag.Satisfies:
        if (isNameOrMember(innermost(kind.expr))) return true;
        break;
      case ExprExprKindTag.AsConst: {
        const expr = kind.value;
        if (isNameOrMember(innermost(expr))) return true;
        break;
      }
      case ExprExprKindTag.NonNull: {
        const expr = kind.value;
        if (isNameOrMember(innermost(expr))) return true;
        break;
      }
      case ExprExprKindTag.Instantiation:
        return this.stop(it.span(), Problem.Instantiation);
      case ExprExprKindTag.Unary:
        if ((kind.op === UnOp.PreInc || kind.op === UnOp.PreDec) && !it.isParenthesized()) {
          // In `++ ++a`, oxc starts the span of `++a` at the first `++`.
          let first = it;
          for (;;) {
            const firstParent = first.parent();
            if (firstParent.kind !== NodeKind.Expr) break;
            const parent = firstParent.value;
            const unary = parent.asUnary();
            if (!(unary !== null && (unary[0] === UnOp.PreInc || unary[0] === UnOp.PreDec))) break;
            if (first.isParenthesized()) break;
            first = parent;
          }
          return this.stop(Span.new(first.span().start, it.span().end), Problem.CannotAssign);
        }
        break;
    }
    return this.stop(it.span(), Problem.CannotAssign);
  }

  /** `AssignmentTargetMaybeDefault::cover` */
  maybeDefault(this: Pinned<Targets>, it: AstExprExpr): boolean {
    const assign = it.asAssign();
    if (assign !== null) {
      const op = assign[0];
      if (!it.isParenthesized()) {
        // Its left side was converted when the parser got to its operator.
        if (op !== null) this.report(it.span(), Problem.DefaultWithOperator);
        return true;
      }
    }
    return this.target(it);
  }

  commaAfterRest(this: Pinned<Targets>, restEnd: u32): void {
    const at = skipTrivia(this.file.hir.text, restEnd);
    if (at < this.file.hir.text.length && this.file.hir.text[at] === ch(",")) {
      this.report(Span.new(at, (at + 1) >>> 0), Problem.CommaAfterRest);
    }
  }

  /** `ArrayAssignmentTarget.cover` */
  array(this: Pinned<Targets>, elements: List<AstExprExpr>): boolean {
    const last = wrappingSub(elements.getLen(AstExprExpr), 1);
    let count = 0;
    for (const element of elements.each(AstExprExpr)) {
      const i = count++;
      const kind = element.kind();
      switch (kind.kind) {
        case ExprExprKindTag.Missing:
          break;
        case ExprExprKindTag.Spread: {
          if (i !== last) {
            if (!this.stop(element.span(), Problem.RestNotLast)) return false;
            break;
          }
          const argument = kind.value;
          const inner = innermost(argument);
          if (!isNameOrMember(inner)) {
            const tag = inner.tag();
            if (!(tag === ExprTag.Array || tag === ExprTag.Object)) this.report(argument.outerSpan(), Problem.BadRest);
          }
          const shouldContinue = this.target(argument);
          if (shouldContinue) this.commaAfterRest(element.span().end);
          if (!shouldContinue) return false;
          break;
        }
        default:
          if (!this.maybeDefault(element)) return false;
      }
    }
    return true;
  }

  /** `ObjectAssignmentTarget.cover` */
  object(this: Pinned<Targets>, props: List<Prop>): boolean {
    const last = wrappingSub(props.getLen(Prop), 1);
    let count = 0;
    for (const prop of props.each(Prop)) {
      const i = count++;
      const kind = prop.kind();
      const argument = prop.value();
      switch (kind) {
        case PropKind.Spread:
          if (i !== last) {
            if (!this.stop(prop.span(), Problem.RestNotLast)) return false;
            continue;
          }
          if (argument !== null) {
            if (!isNameOrMember(innermost(argument))) this.report(argument.outerSpan(), Problem.BadRest);
            this.commaAfterRest(prop.span().end);
            if (!this.target(argument)) return false;
            continue;
          }
          break;
        case PropKind.Init:
          if (argument !== null) {
            if (!this.maybeDefault(argument)) return false;
            continue;
          }
          break;
        case PropKind.Method:
        case PropKind.Getter:
        case PropKind.Setter: {
          const func = prop.func();
          const function_ = func !== null ? func.spanFromParams() : null;
          if (!this.stop(function_ ?? prop.span(), Problem.CannotAssign)) return false;
          continue;
        }
      }
    }
    return true;
  }
}

function isUpdate(op: UnOp): boolean {
  "use inline";
  if (op === UnOp.PreInc || op === UnOp.PreDec || op === UnOp.PostInc || op === UnOp.PostDec) return true;
  return false;
}

/** oxc's `getInnerExpression` */
function innermost(it: AstExprExpr): AstExprExpr {
  for (;;) {
    const kind = it.kind();
    let expr: AstExprExpr;
    switch (kind.kind) {
      case ExprExprKindTag.As:
        expr = kind.expr;
        break;
      case ExprExprKindTag.Satisfies:
        expr = kind.expr;
        break;
      case ExprExprKindTag.Instantiation:
        expr = kind.expr;
        break;
      case ExprExprKindTag.AsConst:
        expr = kind.value;
        break;
      case ExprExprKindTag.NonNull:
        expr = kind.value;
        break;
      default:
        return it;
    }
    it = expr;
  }
}

function isNameOrMember(it: AstExprExpr): boolean {
  "use inline";
  const tag = it.tag();
  if (tag === ExprTag.Ident) return true;
  if (tag === ExprTag.Dot || tag === ExprTag.Index) return it.chain() === Chain.No;
  return false;
}

/** oxc's errors for the targets of assignments, `++`, `--`, `for-in` and `for-of`. */
export function errors(file: File): Records<SyntaxError> {
  if (!hasRareSyntax(file, ODD_TARGET)) return new Records<SyntaxError>();
  const targets = pinned(new Targets(file, new Vec<Found>(), 0));
  // Scan all expressions instead of using the index by kind, which may not be needed for anything else.
  const all = file.hir.exprs;
  for (let i = 0; i < all.length; i++) {
    const raw = all[i];
    const kind = raw.kind;
    let isAssignment: boolean;
    let target: u32;
    if (kind.kind === HirExprKindTag.Assign) {
      const target2 = kind.target;
      isAssignment = true;
      target = target2;
    } else if (kind.kind === HirExprKindTag.Unary && isUpdate(kind.op)) {
      const operand = kind.operand;
      isAssignment = false;
      target = operand;
    } else {
      continue;
    }
    const target2 = AstExprExpr.new(file, target);
    if (isNameOrMember(target2) || exprInTree(file, i) === null) continue;
    targets.noticed = target2.outerSpan().end;
    if (!isAssignment) {
      targets.simple(target2);
      continue;
    }
    const rawKind = raw.kind;
    const hasOperator = rawKind.kind === HirExprKindTag.Assign && rawKind.op !== 255;
    if (hasOperator) {
      const tag = target2.tag();
      if ((tag === ExprTag.Array || tag === ExprTag.Object) && !target2.isParenthesized())
        targets.report(target2.span(), Problem.PatternWithOperator);
    }
    targets.target(target2);
  }
  const stmtTags: Lasting<StmtTag[]> = [StmtTag.ForIn, StmtTag.ForOf];
  for (const tag of stmtTags) {
    for (const item of file.stmtsOf(tag)) {
      const it = Stmt.fromRaw(file, item);
      const kind = it.kind();
      if (kind.kind === StmtKindTag.ForIn || kind.kind === StmtKindTag.ForOf) {
        const kind2 = kind.left.kind();
        if (kind2.kind === StmtKindTag.Expr) {
          const target = kind2.value;
          if (!isNameOrMember(target)) {
            targets.noticed = target.outerSpan().end;
            const kind = target.kind();
            const isYield = kind.kind === ExprExprKindTag.Yield && kind.value === null;
            // oxc looks for a `yield` operand whenever the line continues, and finds the `in`.
            const keyword = skipTrivia(file.hir.text, target.span().end);
            const between = slice(file, Span.after(target.span(), keyword));
            if (isYield && tag === StmtTag.ForIn && !target.isParenthesized() && !containsJsLineBreak(between)) {
              targets.noticed = keyword;
              targets.stop(Span.new(keyword, (keyword + 2) >>> 0), Problem.Unexpected);
              continue;
            }
            targets.target(target);
          }
        }
      }
    }
  }
  // oxc converts a target once it has read the operator after it. If TypeScript's parser has an error before that
  // point, the tree has a hole and oxc's parser has already given up at that error.
  const it = firstParserError(file);
  const givesUpAt = it !== undefined ? (it !== null ? it.start : 0) : null;
  const founds = targets.found.all();
  const records = pinned(new Records<SyntaxError>());
  for (const found of founds) {
    if (!(givesUpAt === null || skipTrivia(file.hir.text, found.noticed) < givesUpAt)) continue;
    records.push(
      SyntaxError.oxcError(found.label, problemMessage(found.problem))
        .help({ kind: CowKind.Borrowed, value: problemHelp(found.problem) })
        .stage(found.isFatal ? Stage.Fatal : Stage.Parser)
        .noticedAt(found.noticed),
    );
  }
  return records.moved();
}
