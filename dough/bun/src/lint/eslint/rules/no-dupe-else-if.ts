"use on demand";
"use among threads";
import { isSame } from "../../../../rust/bytes.ts";
import { Vec, pinned } from "../../../../rust/vec.ts";
import { bitsOf, swap } from "dough";
import { Expr } from "../../ast/expr.ts";
import type { Iter } from "../../ast/index.ts";
import { nodeAsStmt } from "../../ast/node.ts";
import { type Stmt, StmtTag } from "../../ast/stmt.ts";
import type { Cx } from "../../context.ts";
import { Kind, Message, Meta, On } from "../../rule.ts";
import type { File } from "../../runner.ts";
import { equalTokens } from "../../utils/ast-utils.ts";
import { init, isSafeToRecurse } from "../../../model/core/util.ts";
import { BinOp, ExprTag } from "../../../sema/hir.ts";
import type { Json } from "../../../sema/json.ts";

/** Disallow duplicate conditions in if-else-if chains. */
export class NoDupeElseIf implements Value {
  static get META(): Pinned<Meta> {
    return Meta.eslint("no-dupe-else-if", Kind.Problem).recommended();
  }

  static get ON(): Pinned<On> {
    return On.new().withStmts([StmtTag.If]);
  }

  /** `current` is the `if` whose `else` is `statement`. */
  check(statement: Stmt, current: Stmt, cx: Pinned<Cx<NoDupeElseIf>>): void {
    "use noinline";
    const statementIf = statement.asIf();
    if (statementIf === null) return;
    const test = statementIf[0];
    const listToCheck = pinned(new Vec<Pinned<Vec<Pinned<Vec<Expr>>>>>(64));
    listToCheck.push(splitByOrAnd(test));
    if (test.binaryOp() === BinOp.And) {
      for (const item of split(BinOp.And, test).all()) listToCheck.push(splitByOrAnd(item));
    }
    for (;;) {
      const currentIf = current.asIf();
      if (currentIf === null) return;
      const currentTest = currentIf[0];
      const currentOperands = pinned(splitByOrAnd(currentTest));
      for (const operands of listToCheck.all()) {
        let kept = 0;
        for (let i = 0; i < operands.length; i++) {
          const operand = operands.room[i];
          if (!currentOperands.all().some(x => isSubset(x.all(), operand.all()))) swap(operands.room, kept++, i);
        }
        operands.length = kept;
      }
      if (listToCheck.all().some(x => x.length === 0)) {
        // oxlint reports at the earlier test that covers the last remaining condition.
        const gone = pinned(
          cx.report(cx.base.file.language.isOxlint ? currentTest : test, UNEXPECTED).labelsWith(labels => {
            labels.push(test, "this branch will never be executed");
          }),
        );
        gone.drop();
        return;
      }
      const previous = previousIf(current);
      if (previous !== null) current = previous;
      else return;
    }
  }

  static new(given: Lasting<Json[]>): NoDupeElseIf {
    return new NoDupeElseIf();
  }

  onStmt(statement: Stmt, cx: Pinned<Cx<NoDupeElseIf>>): void {
    "use inline";
    const previous = previousIf(statement);
    if (previous !== null) this.check(statement, previous, cx);
  }

  start(given: File): true | null {
    return true;
  }
}

const UNEXPECTED: Message = Message.new(
  "unexpected",
  "This branch can never execute. Its condition is a duplicate or covered by previous conditions in the if-else-if chain.",
);

/** ESLint's `splitByLogicalOperator`. */
function split(operator: BinOp, e: Expr): Vec<Expr> {
  const operands = pinned(new Vec<Expr>(64));
  const pending = pinned(new Vec<Expr>(96));
  pending.push(e);
  while (pending.length > 0) {
    const e = pending.pop();
    const binary = e.asBinary();
    if (binary !== null) {
      const [op, left, right] = binary;
      if (op === operator) {
        pending.pushAll(right, left);
        continue;
      }
    }
    operands.push(e);
  }
  return operands.moved();
}

/** ESLint's `splitByOr(e).map(splitByAnd)`. */
function splitByOrAnd(e: Expr): Vec<Pinned<Vec<Expr>>> {
  const all = split(BinOp.Or, e).all();
  const vec = pinned(new Vec<Pinned<Vec<Expr>>>(64));
  vec.reserve(all.length);
  for (const item of all) vec.push(split(BinOp.And, item));
  return vec.moved();
}

/** True if `a` and `b` could consist of the same tokens, in which case they parse to the same shape. */
export function canHaveEqualTokens(a: Expr, b: Expr): boolean {
  const pending = pinned(new Vec<[Expr, Expr]>(192));
  pending.push([a, b]);
  while (pending.length > 0) {
    const [a, b] = pending.pop();
    let tag = a.tag() !== b.tag();
    if (!tag) {
      const ident = a.asIdent();
      const ident2 = b.asIdent();
      tag = !(ident === null || ident2 === null ? ident === null && ident2 === null : ident.eq2(ident2));
    }
    let holds = tag;
    if (!holds) {
      const string2 = a.asString();
      const string3 = b.asString();
      holds = !(string2 === null || string3 === null ? string2 === null && string3 === null : string2.eq2(string3));
    }
    let holds2 = holds;
    if (!holds2) {
      const number2 = a.asNumber();
      const number3 = b.asNumber();
      holds2 = (number2 !== null ? bitsOf(number2) : null) !== (number3 !== null ? bitsOf(number3) : null);
    }
    let holds3 = holds2;
    if (!holds3) {
      const memberName = a.memberName();
      const name = memberName !== null ? memberName.name : null;
      const memberName2 = b.memberName();
      const name2 = memberName2 !== null ? memberName2.name : null;
      holds3 = !(name === null || name2 === null ? name === null && name2 === null : name.eq2(name2));
    }
    if (
      holds3 ||
      a.binaryOp() !== b.binaryOp() ||
      a.unaryOp() !== b.unaryOp() ||
      (a.tag() === ExprTag.Regex && !isSame(a.text(), b.text()))
    )
      return false;
    const a2 = a.asCallLike();
    const b2 = b.asCallLike();
    if (a2 !== null && b2 !== null) {
      if (a2.args().getLen(Expr) !== b2.args().getLen(Expr)) return false;
      pending.push([a2.callee(), b2.callee()]);
      const iterator: Pinned<Iter<Expr>> = a2.args().iter();
      const collect = b2.args().collect(Expr).all();
      let count = 0;
      for (let next: Expr | null = iterator.next(Expr); next !== null; next = iterator.next(Expr)) {
        if (count >= collect.length) break;
        const i = count++;
        pending.push([next, collect[i]]);
      }
    }
    const object2 = a.object();
    const object3 = b.object();
    if (object2 !== null && object3 !== null) pending.push([object2, object3]);
    const index = a.index();
    const index2 = b.index();
    if (index !== null && index2 !== null) pending.push([index, index2]);
    const operand = a.operand();
    const operand2 = b.operand();
    if (operand !== null && operand2 !== null) pending.push([operand, operand2]);
    const right = a.right();
    const right2 = b.right();
    if (right !== null && right2 !== null) pending.push([right, right2]);
    const left = a.left();
    const left2 = b.left();
    if (left !== null && left2 !== null) pending.push([left, left2]);
  }
  return true;
}

/** In a boolean context, `||` and `&&` are commutative. */
function equal(a: Expr, b: Expr): boolean {
  if (a.tag() !== b.tag() || !isSafeToRecurse(init())) return false;
  const binary = a.asBinary();
  if (binary !== null && (binary[0] === BinOp.Or || binary[0] === BinOp.And)) {
    const [op, left, right] = binary;
    const binary2 = b.asBinary();
    if (binary2 !== null) {
      const [otherOp, otherLeft, otherRight] = binary2;
      if (op === otherOp)
        return (equal(left, otherLeft) && equal(right, otherRight)) || (equal(left, otherRight) && equal(right, otherLeft));
    }
  }
  return canHaveEqualTokens(a, b) && equalTokens(a.file, a, b);
}

function isSubset(a: Lasting<Expr[]>, b: Lasting<Expr[]>): boolean {
  "use inline";
  return a.every(x => b.some(x2 => equal(x, x2)));
}

/** Returns the `if` whose `else` is `statement`. */
function previousIf(statement: Stmt): Stmt | null {
  const parent = nodeAsStmt(statement.parent());
  if (parent === null) return null;
  const parentIf = parent.asIf();
  return parentIf !== null && parentIf[2] !== null && parentIf[2].eq(statement) ? parent : null;
}
