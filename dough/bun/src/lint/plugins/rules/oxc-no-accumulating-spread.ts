"use on demand";
"use among threads";
import { holdsFor } from "../../../../rust/core.ts";
import { aimed } from "../../../../rust/pointers.ts";
import { Vec, pinned } from "../../../../rust/vec.ts";
import { sortSliceUnstableByKey } from "../../../collections/index-sort.ts";
import { u32Cmp } from "../../../common/answers.ts";
import { type Func, Param, Prop } from "../../ast/decl.ts";
import { Expr, ExprKindTag } from "../../ast/expr.ts";
import { nodeAncestors, nodeAsExpr, nodeEnclosingFunction, nodeEq, nodeSpan } from "../../ast/node.ts";
import type { Pat } from "../../ast/pat.ts";
import { type Stmt, StmtTag } from "../../ast/stmt.ts";
import { type Node, NodeKind } from "../../ast/walk.ts";
import type { Cx } from "../../context.ts";
import { staticPropertyInfo, staticString } from "../../oxlint/ast-util.ts";
import { Kind, Message, Meta, On, Plugin } from "../../rule.ts";
import type { File } from "../../runner.ts";
import {
  type Declaration,
  DeclarationTag,
  Reference,
  type SemanticSymbol,
  newDeclaration,
  referenceList,
  variables,
} from "../../semantic/index.ts";
import { mentionsBit } from "../../source.ts";
import { Span } from "../../span.ts";
import { IdMap } from "../../types/id-set.ts";
import { AncestorMemo } from "../../utils/ancestor-memo.ts";
import { bitsOfNames } from "../../../model/lint/source.ts";
import type { Decl } from "../../../sema/bind/index.ts";
import { ExprTag, FnKind, PropKind, VarKind } from "../../../sema/hir.ts";
import type { Json } from "../../../sema/json.ts";

const REDUCE_OR_REDUCE_RIGHT_BITS: Lasting<u32[]> = bitsOfNames(["reduce", "reduceRight"]);

/** Prevents using object or array spreads on accumulators in `Array.prototype.reduce()` and in loops. */
export class NoAccumulatingSpread implements Value {
  static get META(): Pinned<Meta> {
    return Meta.withPlugin(Plugin.Oxc, "no-accumulating-spread", Kind.Suggestion);
  }

  static get ON(): Pinned<On> {
    return On.new().withExprs([ExprTag.Spread, ExprTag.Object]).finish();
  }

  static new(given: Lasting<Json[]>): NoAccumulatingSpread {
    return new NoAccumulatingSpread();
  }

  start(file: File): Pinned<State> | null {
    if (
      !REDUCE_OR_REDUCE_RIGHT_BITS.some(x => mentionsBit(file, x)) &&
      !file.hasStmts_5([StmtTag.For, StmtTag.ForIn, StmtTag.ForOf, StmtTag.While, StmtTag.DoWhile])
    )
      return null;
    return State.default();
  }

  onExpr(e: Expr, cx: Pinned<Cx<NoAccumulatingSpread, Pinned<State>>>): void {
    const tag = e.tag();
    if (tag === ExprTag.Spread) {
      const argument = e.operand();
      if (argument !== null && e.jsxContainerSpan() === null) {
        oxcNoAccumulatingSpreadCheck({ kind: NodeKind.Expr, value: e }, argument, cx);
        return;
      }
      return;
    }
    if (tag === ExprTag.Object) {
      // Listen for objects instead of properties, because there are far fewer.
      const properties = e.asObject();
      if (properties === null) return;
      for (const prop of properties.each(Prop)) {
        if (prop.kind() === PropKind.Spread) {
          const argument = prop.value();
          if (argument !== null) oxcNoAccumulatingSpreadCheck({ kind: NodeKind.Prop, value: prop }, argument, cx);
        }
      }
    }
  }

  finish(cx: Pinned<Cx<NoAccumulatingSpread, Pinned<State>>>): void {
    sortSliceUnstableByKey(cx.state.inLoops.all(), it => it.spread.start, u32Cmp);
    for (const it of cx.state.inLoops.all()) {
      const report = pinned(
        cx
          .report(it.accumulator, LOOP_SPREAD)
          .firstLabel_2("From this accumulator")
          .label(it.spread, "From this spread")
          .label(it.keyword, "For this loop"),
      );
      // The loop is oxlint's primary label.
      const gone = pinned(
        report
          .commentsApplyAt(it.keyword)
          .helpString(
            it.isInArray
              ? "Consider using `Array.prototype.push()` to mutate the accumulator instead."
              : "Consider using `Object.assign()` to mutate the accumulator instead.",
          ),
      );
      gone.drop();
    }
  }
}

const REDUCE_SPREAD: Message = Message.new("reduceSpread", "Do not spread accumulators in Array.prototype.reduce()");
const LOOP_SPREAD: Message = Message.new("loopSpread", "Do not spread accumulators in loops");

/** A spread of an accumulator in a loop. */
class InLoop implements Value {
  constructor(
    readonly spread: Span,
    readonly accumulator: Pat,
    readonly keyword: Span,
    readonly isInArray: boolean,
  ) {}
}

export class State implements Value {
  constructor(
    /** The first assignment target of each variable looked up so far. */
    readonly firstAssignments: Inline<Pinned<IdMap<SemanticSymbol, Expr | null>>>,
    /** Caches whether a node is inside a `reduce` call or a loop. */
    readonly inReduceOrLoop: Inline<Pinned<AncestorMemo<true>>>,
    /**
     * Reported in `finish`, because all the spreads of one accumulator are reported at the accumulator and oxlint has
     * them in source order.
     */
    readonly inLoops: Inline<Pinned<Vec<InLoop>>>,
  ) {}

  moved(): State {
    return new State(this.firstAssignments.moved(), this.inReduceOrLoop.moved(), this.inLoops.moved());
  }

  static default(): State {
    "use inline";
    return new State(IdMap.default_2(), AncestorMemo.default(), new Vec<InLoop>());
  }
}

function oxcNoAccumulatingSpreadCheck(spread: Node, argument: Expr, cx: Pinned<Cx<NoAccumulatingSpread, Pinned<State>>>): void {
  if (argument.tag() !== ExprTag.Ident || argument.isParenthesized()) return;
  // Cheap check first, before any symbol lookup.
  if (
    cx.state.inReduceOrLoop.find(spread, (given, parent) => {
      return isCallOfReduce(parent) || (parent.kind === NodeKind.Stmt && parent.value.isLoop()) ? true : null;
    }) === null
  ) {
    return;
  }
  const symbol = argument.symbol();
  if (symbol === null) return;
  const file = symbol.file;
  const variable = symbol.variable();
  const all: Lasting<Decl[]> = variable !== null ? variables(file).declarationsOf(variable) : [];
  const symbolFile = symbol.file;
  const symbolVariable = symbol.variable();
  const decls: Lasting<Decl[]> = symbolVariable !== null ? variables(symbolFile).declarationsOf(symbolVariable) : [];
  let found: Declaration | null = null;
  for (const decl of decls) {
    found = newDeclaration(symbolFile, decl);
    break;
  }
  if (found !== null && found.kind === DeclarationTag.Param) {
    const pat = found.value;
    checkReduceUsage(spread, pat, cx);
    return;
  }
  if (found !== null && found.kind === DeclarationTag.Var) {
    const pat = found.value;
    checkLoopUsage(spread, pat, symbol, cx);
  }
}

function isFunction(func: Func): boolean {
  return func.kind() !== FnKind.StaticBlock;
}

/** `a.reduce(..)`, `a["reduceRight"](..)`, with one or two arguments. */
function isCallOfReduce(node: Node): boolean {
  if (node.kind !== NodeKind.Expr) return false;
  const call = node.value.asCall();
  if (call === null) return false;
  const len = call.args().getLen(Expr);
  if (!(len === 1 || len === 2)) return false;
  const kind = call.callee().skipTypeWrappers().kind();
  const name = kind.kind === ExprKindTag.Dot ? kind.name.name : kind.kind === ExprKindTag.Index ? staticString(kind.index) : null;
  return name !== null && name.isAny(["reduce", "reduceRight"]);
}

function checkReduceUsage(spread: Node, pat: Pat, cx: Pinned<Cx<NoAccumulatingSpread, Pinned<State>>>): void {
  const callback = nodeEnclosingFunction({ kind: NodeKind.Pat, value: pat });
  if (callback === null) return;
  const params = callback.params();
  if (params.getLen(Param) !== 2) return;
  const param = params.first(Param);
  if (param === null || !param.pat().eq(pat)) return;
  const iterator = pinned(nodeAncestors(spread));
  let found: boolean = false;
  for (let it = iterator.next(); it !== null; it = iterator.next()) {
    if (nodeEq(it, { kind: NodeKind.Func, value: callback })) break;
    const node = it;
    if (node.kind === NodeKind.Func && isFunction(node.value)) {
      found = true;
      break;
    }
  }
  if (!found) {
    const iterator = pinned(nodeAncestors({ kind: NodeKind.Func, value: callback }));
    let node: Node | null = null;
    for (let next = iterator.next(); next !== null; next = iterator.next()) {
      if (isCallOfReduce(next)) {
        node = next;
        break;
      }
    }
    if (node !== null) {
      const expr = nodeAsExpr(node);
      const call2 = expr !== null ? expr.asCall() : null;
      const initial = call2 !== null ? call2.args().get(1, Expr) : null;
      const callExpr = nodeAsExpr(node);
      const callee = callExpr !== null ? callExpr.callee() : null;
      const span = callee !== null ? staticPropertyInfo(callee.skipTypeWrappers()) : null;
      const reduceSpan = span !== null ? span[0] : null;
      const report = pinned(cx.report(spread, REDUCE_SPREAD).firstLabel_2("From this spread"));
      const report2 = pinned(report.label(reduceSpan ?? Span.default(), "For this reduce"));
      const exprTag = initial !== null ? initial.skipTypeWrappers().tag() : null;
      const gone = pinned(
        report2.helpString(
          exprTag !== null && exprTag === ExprTag.Object
            ? "It looks like you're spreading an `Object`. Consider using the `Object.assign` or assignment operators to mutate the accumulator instead."
            : exprTag !== null && exprTag === ExprTag.Array
              ? "It looks like you're spreading an `Array`. Consider using the `Array.push` or `Array.concat` methods to mutate the accumulator instead."
              : "Consider using `Object.assign()` or `Array.prototype.push()` to mutate the accumulator instead.",
        ),
      );
      gone.drop();
    }
  }
}

function checkLoopUsage(spread: Node, pat: Pat, symbol: SemanticSymbol, cx: Pinned<Cx<NoAccumulatingSpread, Pinned<State>>>): void {
  const parent = pat.parent();
  if (parent.kind !== NodeKind.VarDecl) return;
  const declarator = parent.value;
  const declaratorParent = declarator.parent();
  if (declaratorParent.kind !== NodeKind.Stmt) return;
  const declaration = declaratorParent.value;
  if (declarator.varKind() !== VarKind.Let) return;
  // Only the first assignment counts.
  const firstAssignment = (): Expr | null => {
    const all = referenceList(symbol.file).ofVariable(symbol.index);
    const list = referenceList(symbol.file).all.all();
    let found: Reference | null = null;
    for (const item of all) {
      const it = new Reference(symbol.file, list[item]);
      if (it.isWrite() && !it.isInit()) {
        found = it;
        break;
      }
    }
    return found !== null ? found.expr() : null;
  };
  const to = cx.state.firstAssignments.ids.getOrInsertWith_2<Expr>(symbol.index, firstAssignment);
  const target = aimed<Expr | null>(to);
  if (target === null) return;
  const targetParent = target.parent();
  if (targetParent.kind !== NodeKind.Expr) return;
  const assignment = targetParent.value;
  const assign = assignment.asAssign();
  if (assign === null) return;
  const left = assign[1];
  const value = assign[2].skipTypeWrappers();
  const holds =
    !left.eq2(target) || target.isParenthesized() || holdsFor(value.tag(), tag => !(tag === ExprTag.Array || tag === ExprTag.Object));
  if (holds || !value.span().contains(nodeSpan(spread))) return;
  const declaration2 = declaration.spanWithoutExport();
  const iterator = pinned(nodeAncestors(spread));
  let inLoop: Stmt | null = null;
  for (let it = iterator.next(); it !== null; it = iterator.next()) {
    const stmt = it.kind === NodeKind.Stmt && it.value.isLoop() && !it.value.span().contains(declaration2) ? it.value : null;
    if (stmt !== null) {
      inLoop = stmt;
      break;
    }
  }
  if (inLoop !== null) {
    const tag = inLoop.tag();
    const keyword = tag === StmtTag.While ? 5 : tag === StmtTag.DoWhile ? 2 : 3;
    const start = inLoop.span().start;
    cx.state.inLoops.push(
      new InLoop(nodeSpan(spread), /* accumulator */ pat, Span.new(start, (start + keyword) >>> 0), value.tag() === ExprTag.Array),
    );
  }
}
