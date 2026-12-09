"use on demand";
"use among threads";
import { holdsFor, isSomeAnd, orderOf } from "../../../../rust/core.ts";
import { eqIgnoreAsciiCase } from "../../../../rust/formatting.ts";
import { Vec, pinned } from "../../../../rust/vec.ts";
import { letters } from "dough";
import { sortSliceByCachedKey } from "../../../collections/index-sort.ts";
import { boolAndOptionU32AndU32CmpOrd2 } from "../../../common/answers.ts";
import type { Expr } from "../../ast/expr.ts";
import { nodeAsExpr } from "../../ast/node.ts";
import { type Node, NodeKind } from "../../ast/walk.ts";
import type { Cx } from "../../context.ts";
import { OxlintOrder, Runner, mentionsAny, parentExpression, parseJestFnCallIn, possibleJestNodeOf, scopesOf } from "../jest.ts";
import { Kind, Message, Meta, On, Plugin } from "../../rule.ts";
import { type File, groupedExpr } from "../../runner.ts";
import { type Declaration, declarationNameSpan, newDeclaration, variables } from "../../semantic/index.ts";
import { fileNameOf, mentionsBit } from "../../source.ts";
import { SET_TIMEOUT_BIT } from "../../tables.ts";
import { AncestorMemo } from "../../utils/ancestor-memo.ts";
import type { Decl } from "../../../sema/bind/index.ts";
import { ExprTag } from "../../../sema/hir.ts";
import type { Json } from "../../../sema/json.ts";

/** Disallow confusing usages of `jest.setTimeout`. */
export class NoConfusingSetTimeout implements Value {
  static get META(): Pinned<Meta> {
    return Meta.oxlint(Plugin.Jest, "no-confusing-set-timeout", Kind.Suggestion);
  }

  static get ON(): Pinned<On> {
    return On.new().finish();
  }

  static new(given: Lasting<Json[]>): NoConfusingSetTimeout {
    return new NoConfusingSetTimeout();
  }

  start(file: File): true | null {
    return (mentionsBit(file, SET_TIMEOUT_BIT) && mentionsAny(file, JEST_BITS)) || null;
  }

  finish(cx: Pinned<Cx<NoConfusingSetTimeout>>): void {
    jestNoConfusingSetTimeoutRunOnce(cx);
  }
}

const NON_GLOBAL_SET_TIMEOUT: Message = Message.new("", "`jest.setTimeout` should only be called in a global scope");
const NO_MULTIPLE_SET_TIMEOUTS: Message = Message.new("", "Do not call `jest.setTimeout` multiple times");
const NO_UNORDER_SET_TIMEOUT: Message = Message.new("", "`jest.setTimeout` should be placed before any other jest methods.");

/** The mention bits of `jest` in every casing: `jest`, `Jest`, `jEst` and so on. */
const JEST_BITS: Lasting<u32[]> = [0x880, 5828, 3250, 6902, 15028, 2296, 16102, 3370, 15493, 2761, 184, 3836, 11961, 15614, 13036, 304];

/** Matches `jest`, and `Jest` for `import { jest as Jest } from "@jest/globals"`. */
function isJestCall(reference: Expr): boolean {
  const ident = reference.asIdent();
  return ident !== null && eqIgnoreAsciiCase(ident.bytes(), letters("jest"));
}

function jestNoConfusingSetTimeoutRunOnce(cx: Pinned<Cx<NoConfusingSetTimeout>>): void {
  const file = cx.base.file;
  // Every `jest.setTimeout`, with those on a global `jest` first.
  const setTimeout = fileNameOf(file, "setTimeout");
  const all = file.exprsOf(ExprTag.Dot);
  const jestReferenceList = pinned(new Vec<[boolean, Expr]>());
  for (const item of all) {
    const it = groupedExpr(file, item);
    if (!(
      it.memberName()?.name.eq2(setTimeout) === true &&
      isSomeAnd(it.object(), obj => isJestCall(obj) && !obj.isParenthesized()) &&
      !it.isJsxTagName()
    ))
      continue;
    const obj = it.object();
    jestReferenceList.push([obj !== null && obj.symbol() !== null, it]);
  }
  if (jestReferenceList.length === 0) return;
  // Sort them the way oxlint visits them: by name or declaration, then by position.
  if (jestReferenceList.length > 1) {
    const order = OxlintOrder.new(file);
    sortSliceByCachedKey<[boolean, Expr], [boolean, u32 | null, u32]>(
      jestReferenceList.all(),
      it => {
        const object2 = it[1].object();
        let group: u32 | null;
        if (object2 !== null) {
          const f = (jest: Expr): u32 | null => {
            const symbol = jest.symbol();
            if (symbol !== null) {
              const file = symbol.file;
              const variable = symbol.variable();
              const decls: Lasting<Decl[]> = variable !== null ? variables(file).declarationsOf(variable) : [];
              const symbolFile = symbol.file;
              const symbolVariable = symbol.variable();
              const decls2: Lasting<Decl[]> = symbolVariable !== null ? variables(symbolFile).declarationsOf(symbolVariable) : [];
              let semanticDeclaration: Declaration | null = null;
              for (const item of decls2) {
                semanticDeclaration = newDeclaration(symbolFile, item);
                break;
              }
              if (semanticDeclaration === null) return null;
              const span = declarationNameSpan(semanticDeclaration);
              return span !== null ? span.start : null;
            }
            const ident = jest.asIdent();
            return ident !== null ? order.rank(ident) : null;
          };
          group = f(object2);
        } else {
          group = null;
        }
        return [it[0], group, it[1].span().start];
      },
      boolAndOptionU32AndU32CmpOrd2,
    );
  }
  // The position of the first identifier that's called as, or passed to, a Jest function.
  const tops = pinned(AncestorMemo.default<Expr>());
  const exprsOf = file.exprsOf(ExprTag.Ident);
  let best: u32 | null = null;
  let top: u32 | null = null;
  for (const item of exprsOf) {
    const it = groupedExpr(file, item);
    if (!(!isJestCall(it) && isJestFnCall(it, file, tops))) continue;
    const start = it.span().start;
    if (top === null || orderOf(start, top) < 0) {
      best = start;
      top = start;
    }
  }
  const scopes = pinned(AncestorMemo.default<Node>());
  const exprs = jestReferenceList.all();
  for (let i = 0; i < exprs.length; i++) {
    const expr = exprs[i][1];
    if (best !== null && best < expr.spannedSpan().start) cx.report(expr, NO_UNORDER_SET_TIMEOUT).drop();
    if (scopesOf(scopes, { kind: NodeKind.Expr, value: expr }) !== null) cx.report(expr, NON_GLOBAL_SET_TIMEOUT).drop();
    if (i > 0) cx.report(expr, NO_MULTIPLE_SET_TIMEOUTS).drop();
  }
}

/** `tops` caches the top of the chain of calls, members and tagged templates that an expression is part of. */
function isJestFnCall(reference: Expr, file: File, tops: Pinned<AncestorMemo<Expr>>): boolean {
  const parentNode = parentExpression(reference);
  if (!(parentNode !== null && parentNode.tag() === ExprTag.Call)) return false;
  const top = tops.find({ kind: NodeKind.Expr, value: parentNode }, (child: Node, parent: Node): Expr | null => {
    const child2 = nodeAsExpr(child);
    if (child2 === null) return null;
    let isLink: boolean = !child2.isParenthesized() && !child2.isChainRoot();
    if (isLink) {
      const it = nodeAsExpr(parent);
      isLink =
        it !== null &&
        holdsFor(
          it.tag(),
          tag =>
            (tag === ExprTag.Call || tag === ExprTag.TaggedTemplate || tag === ExprTag.Dot || tag === ExprTag.Index) && !it.isJsxTagName(),
        );
    }
    return !isLink ? child2 : null;
  });
  const possibleJestNode = top !== null ? possibleJestNodeOf(file, Runner.Jest, top) : null;
  return possibleJestNode !== null && parseJestFnCallIn(file, parentNode, possibleJestNode) !== null;
}
