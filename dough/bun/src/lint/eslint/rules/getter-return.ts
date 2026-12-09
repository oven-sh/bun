"use on demand";
"use among threads";
import { Buf } from "../../../../rust/buf.ts";
import { isText } from "../../../../rust/bytes.ts";
import { isSomeAnd } from "../../../../rust/core.ts";
import { Vec, pinned } from "../../../../rust/vec.ts";
import { subarray } from "dough";
import { FnBodyKind, type Func } from "../../ast/decl.ts";
import type { Expr } from "../../ast/expr.ts";
import { Stmt } from "../../ast/stmt.ts";
import { NodeKind } from "../../ast/walk.ts";
import type { Cx } from "../../context.ts";
import { objectBoolOr, optionsObject } from "../../options.ts";
import { Kind, Message, Meta, On } from "../../rule.ts";
import type { File } from "../../runner.ts";
import { getFunctionHeadLoc, getFunctionNameWithKind, getStaticPropertyName, isPropertyDescriptor } from "../../utils/ast-utils.ts";
import { cowDeref_U8s } from "../../../model/alloc/borrow.ts";
import { BinOp, EMPTY_ID_LIST, ExprTag, FnKind } from "../../../sema/hir.ts";
import type { Json } from "../../../sema/json.ts";

const METHODS_TO_WATCH_FOR: [[string, string], [string, string], [string, string], [string, string]] = [
  ["Object", "defineProperty"],
  ["Reflect", "defineProperty"],
  ["Object", "create"],
  ["Object", "defineProperties"],
];

const IS_WATCHED_CALL_TABLE: Lasting<[string, string][]> = [
  METHODS_TO_WATCH_FOR[0],
  METHODS_TO_WATCH_FOR[1],
  METHODS_TO_WATCH_FOR[2],
  METHODS_TO_WATCH_FOR[3],
];

/** Enforce `return` statements in getters. */
export class GetterReturn implements Value {
  constructor(readonly allowsImplicit: boolean) {}

  static get META(): Pinned<Meta> {
    return Meta.eslint("getter-return", Kind.Problem).recommended().reportsOnExit();
  }

  static get ON(): Pinned<On> {
    return On.new().funcs();
  }

  /** oxlint reports a function once, at the whole function. */
  checkAsOxlint(func: Func, cx: Pinned<Cx<GetterReturn>>): void {
    let isEndReachable = func.isEndReachable();
    if (!isEndReachable) {
      let allowsImplicit = !this.allowsImplicit;
      if (allowsImplicit) {
        const { file, id: at } = func;
        const [from, to]: [usize, usize] = (at < file.bound.fns.length ? file.bound.fns[at].returns : EMPTY_ID_LIST).range();
        const ids: Lasting<u32[]> = from <= to && to <= file.bound.ids.length ? subarray(file.bound.ids, from, to) : [];
        allowsImplicit = ids.some(x => {
          const it = Stmt.new(file, x);
          const return2 = it.asReturn();
          return return2 !== undefined && return2 === null;
        });
      }
      isEndReachable = allowsImplicit;
    }
    if (isEndReachable) cx.report(func.estreeSpan(), EXPECTED).data<Pinned<Buf>>("name", getFunctionNameWithKind(func)).drop();
  }

  static new(options: Lasting<Json[]>): GetterReturn {
    "use inline";
    return new GetterReturn(objectBoolOr(optionsObject(options, 0), "allowImplicit", false));
  }

  start(file: File): true | null {
    "use inline";
    return file.hasClasses() || file.hasExprs([ExprTag.Object]) || null;
  }

  onFunc(func: Func, cx: Pinned<Cx<GetterReturn>>): void {
    "use inline";
    if (func.hasBody() && (func.kind() === FnKind.Getter || func.owner().kind === NodeKind.Expr)) this.check(func, cx);
  }

  check(func: Func, cx: Pinned<Cx<GetterReturn>>): void {
    "use noinline";
    if (cx.base.file.language.isOxlint) {
      if (isGetterForOxlint(func)) this.checkAsOxlint(func, cx);
      return;
    }
    if (!isGetter(func)) return;
    if (!this.allowsImplicit) {
      const { file, id: at } = func;
      const [from, to]: [usize, usize] = (at < file.bound.fns.length ? file.bound.fns[at].returns : EMPTY_ID_LIST).range();
      const ids: Lasting<u32[]> = from <= to && to <= file.bound.ids.length ? subarray(file.bound.ids, from, to) : [];
      for (const id of ids) {
        const statement = Stmt.new(file, id);
        const statementReturn = statement.asReturn();
        if (statementReturn !== undefined && statementReturn === null) {
          cx.report(statement, EXPECTED).data<Pinned<Buf>>("name", getFunctionNameWithKind(func)).drop();
        }
      }
    }
    if (func.isEndReachable()) {
      const { file, id: at } = func;
      const [from, to]: [usize, usize] = (at < file.bound.fns.length ? file.bound.fns[at].returns : EMPTY_ID_LIST).range();
      const ids: Lasting<u32[]> = from <= to && to <= file.bound.ids.length ? subarray(file.bound.ids, from, to) : [];
      const { file: file2, id: at2 } = func;
      const [from2, to2]: [usize, usize] = (at2 < file2.bound.fns.length ? file2.bound.fns[at2].returns : EMPTY_ID_LIST).range();
      const ids2: Lasting<u32[]> = from2 <= to2 && to2 <= file2.bound.ids.length ? subarray(file2.bound.ids, from2, to2) : [];
      let found: Stmt | null = null;
      for (const item of ids2) {
        found = Stmt.new(file2, item);
        break;
      }
      const hasReturn = found !== null;
      cx.report(getFunctionHeadLoc(func), hasReturn ? EXPECTED_ALWAYS : EXPECTED)
        .data<Pinned<Buf>>("name", getFunctionNameWithKind(func))
        .drop();
    }
  }
}

const EXPECTED: Message = Message.new("expected", "Expected to return a value in {{name}}.");

const EXPECTED_ALWAYS: Message = Message.new("expectedAlways", "Expected {{name}} to always return a value.");

/** ESLint's `isGetter` */
function isGetter(func: Func): boolean {
  if (func.body().kind !== FnBodyKind.Block) return false;
  switch (func.kind()) {
    case FnKind.Getter:
      return true;
    case FnKind.Expr:
    case FnKind.Arrow:
    case FnKind.Method:
    case FnKind.Setter: {
      const owner = func.owner();
      const parent = owner.kind === NodeKind.Expr ? owner.value.parent() : owner;
      if (parent.kind !== NodeKind.Prop) return false;
      const prop = parent.value;
      const propParent = prop.parent();
      if (propParent.kind !== NodeKind.Expr) return false;
      const object = propParent.value;
      return (
        object.tag() === ExprTag.Object &&
        isSomeAnd(getStaticPropertyName(prop), staticPropertyName => isText(cowDeref_U8s(staticPropertyName), "get")) &&
        isPropertyDescriptor(object)
      );
    }
    default:
      return false;
  }
}

/**
 * True for a call to one of the methods that take property descriptors, whatever `Object` and `Reflect` refer to
 * there.
 */
function isWatchedCall(e: Expr): boolean {
  const call = e.asCall();
  const callee = call !== null ? call.callee() : null;
  if (callee === null) return false;
  const obj = callee.object();
  if (obj === null) return false;
  const name = getStaticPropertyName(callee);
  return name !== null && IS_WATCHED_CALL_TABLE.some(x => obj.isIdent(x[0]) && isText(cowDeref_U8s(name), x[1]));
}

/** A node that oxc has above an expression. */
const enum LevelKind {
  /** A pair of parentheses, with the expression inside it and any nested pairs. */
  Parentheses,
  Expr,
  /** A `ChainExpression` or a property. */
  Other,
}
type Level =
  | { readonly kind: LevelKind.Parentheses; readonly value: Expr }
  | { readonly kind: LevelKind.Expr; readonly value: Expr }
  | { readonly kind: LevelKind.Other };

/** Returns the three nodes above `e`, or fewer if they aren't all expressions and object literal properties. */
function levelsAbove(e: Expr): Vec<Level> {
  const levels = pinned(new Vec<Level>(128));
  let at = e;
  outer: while (levels.length < 3 && at.jsxContainerSpan() === null) {
    if (at.isChainRoot()) levels.push({ kind: LevelKind.Other });
    const count = Math.min(at.parens().length, 3);
    for (let i = 0; i < count; i++) levels.push({ kind: LevelKind.Parentheses, value: at });
    const parent = at.parent();
    let expr: Expr;
    matched: {
      switch (parent.kind) {
        case NodeKind.Expr: {
          const parent2 = parent.value;
          if (parent2.tag() !== ExprTag.TaggedTemplate) {
            expr = parent2;
            break matched;
          }
          break;
        }
        case NodeKind.Prop: {
          const prop = parent.value;
          const propParent = prop.parent();
          if (propParent.kind === NodeKind.Expr && propParent.value.tag() === ExprTag.Object) {
            const object = propParent.value;
            levels.push({ kind: LevelKind.Other });
            expr = object;
          } else {
            break outer;
          }
          break matched;
        }
        case NodeKind.Func: {
          const func = parent.value;
          const body = func.body();
          if (body.kind === FnBodyKind.Expr && body.value.eq2(at)) {
            // `() => e`
            const owner = func.owner();
            if (owner.kind === NodeKind.Expr) expr = owner.value;
            else break outer;
            break matched;
          }
          break;
        }
      }
      break;
    }
    at = expr;
    // `a, b, c` is one node.
    while (at.binaryOp() === BinOp.Comma && !at.isParenthesized()) {
      const parent = at.parent();
      if (parent.kind !== NodeKind.Expr) break;
      const parentOuter = parent.value;
      if (parentOuter.binaryOp() !== BinOp.Comma) break;
      at = parentOuter;
    }
    levels.push({ kind: LevelKind.Expr, value: at });
  }
  return levels.moved();
}

/**
 * oxlint's `is_wanted_node`. A property named `get`, or with a computed name, is a getter if its object literal is one
 * or three nodes below a call to one of the methods, in any argument position.
 */
function isGetterForOxlint(func: Func): boolean {
  if (func.body().kind !== FnBodyKind.Block) return false;
  if (func.kind() === FnKind.Getter) return true;
  const owner = func.owner();
  if (owner.kind !== NodeKind.Expr) return false;
  const function_ = owner.value;
  const parent = function_.parent();
  if (parent.kind !== NodeKind.Prop) return false;
  const prop = parent.value;
  const propParent = prop.parent();
  if (propParent.kind !== NodeKind.Expr) return false;
  const object = propParent.value;
  if (function_.isParenthesized() || object.tag() !== ExprTag.Object) return false;
  const cow = getStaticPropertyName(prop);
  if (cow !== null && !isText(cowDeref_U8s(cow), "get")) return false;
  const levels = pinned(levelsAbove(object));
  const level = levels.length > 0 ? levels.room[0] : null;
  if (level !== null && level.kind === LevelKind.Expr && isWatchedCall(level.value)) return true;
  const level2: Level | null = 2 < levels.length ? levels.room[2] : null;
  const holds =
    level2 !== null && level2.kind === LevelKind.Expr
      ? isWatchedCall(level2.value)
      : level2 !== null && level2.kind === LevelKind.Parentheses
        ? !level2.value.isChainRoot() && isWatchedCall(level2.value)
        : false;
  return holds;
}
