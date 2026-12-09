"use on demand";
"use among threads";
import { aim, aimed } from "../../../../rust/pointers.ts";
import { pinned } from "../../../../rust/vec.ts";
import type { Expr } from "../../ast/expr.ts";
import type { Name } from "../../ast/name.ts";
import { nodeAncestors } from "../../ast/node.ts";
import { NodeKind } from "../../ast/walk.ts";
import type { Cx } from "../../context.ts";
import { Kind, Message, Meta, On } from "../../rule.ts";
import type { File } from "../../runner.ts";
import { Reference, type SemanticSymbol, referenceList } from "../../semantic/index.ts";
import { fileNameOf, mentionsBit } from "../../source.ts";
import { ARGUMENTS_BIT } from "../../tables.ts";
import { IdMap, IdSet } from "../../types/id-set.ts";
import { ExprTag, FnKind } from "../../../sema/hir.ts";
import type { Json } from "../../../sema/json.ts";
import { HashMap } from "../../../model/std/collections/hash/map.ts";
import { OfU32 as ManualsOfU32 } from "../../../common/manuals.ts";

/** Require rest parameters instead of `arguments`. */
export class PreferRestParams implements Value {
  static get META(): Pinned<Meta> {
    return Meta.eslint("prefer-rest-params", Kind.Suggestion).reportsOnExit();
  }

  static get ON(): Pinned<On> {
    return On.new().withExprs([ExprTag.Ident]);
  }

  static new(given: Lasting<Json[]>): PreferRestParams {
    return new PreferRestParams();
  }

  start(file: File): Pinned<State> | null {
    if (!mentionsBit(file, ARGUMENTS_BIT)) return null;
    return new State(
      fileNameOf(file, "arguments"),
      IdSet.new(),
      IdMap.default<Expr, u32>(() => HashMap.default2<u32, u32, typeof ManualsOfU32>(ManualsOfU32)),
    );
  }

  onExpr(e: Expr, cx: Pinned<Cx<PreferRestParams, Pinned<State>>>): void {
    if (e.asIdent()?.eq2(cx.state.name) === true) PreferRestParams.check(e, cx);
  }

  static check(e: Expr, cx: Pinned<Cx<PreferRestParams, Pinned<State>>>): void {
    "use noinline";
    if (isNormalMemberAccess(e)) return;
    // oxlint reports every `arguments` that the file doesn't declare, anywhere in a non-arrow function, including a
    // parameter's default value.
    if (cx.base.file.language.isOxlint) {
      const reference = e.reference();
      const symbol = reference !== null ? reference.symbol() : null;
      if (symbol === null || symbol.isImplicitArguments()) {
        const iterator = pinned(nodeAncestors({ kind: NodeKind.Expr, value: e }));
        let found: boolean = false;
        for (let it = iterator.next(); it !== null; it = iterator.next()) {
          if (it.kind === NodeKind.Func && !it.value.isArrow() && it.value.kind() !== FnKind.StaticBlock) {
            found = true;
            break;
          }
        }
        if (found) cx.report(e, PREFER_REST_PARAMS).drop();
      }
      return;
    }
    const reference = e.reference();
    const symbol = reference !== null ? reference.symbol() : null;
    if (symbol === null) return;
    // The top level of a CommonJS file has an `arguments` too, which ESLint ignores.
    if (!symbol.isImplicitArguments() || symbol.scope().node().kind !== NodeKind.Func) return;
    // An identifier is several references where one expression assigns it several values.
    const end = cx.state.count(symbol, e);
    for (let i = 0; i < end; i++) cx.report(e, PREFER_REST_PARAMS).drop();
  }
}

const PREFER_REST_PARAMS: Message = Message.new("preferRestParams", "Use the rest parameters instead of 'arguments'.");

/** `arguments.length`, as opposed to `arguments` and `arguments[0]`. */
function isNormalMemberAccess(e: Expr): boolean {
  const parent = e.parent();
  if (parent.kind === NodeKind.Expr) {
    const parent2 = parent.value;
    const dot = parent2.asDot();
    if (dot !== null && dot[0].eq2(e)) return true;
  }
  return false;
}

/** Keeps the rule linear for an `arguments` with many references. */
export class State implements Value {
  constructor(
    /** The name `arguments`. */
    readonly name: Name,
    readonly counted: Inline<Pinned<IdSet<SemanticSymbol>>>,
    /** For an identifier of a `counted` symbol: how many of the symbol's references are that identifier. */
    readonly references: Inline<Pinned<IdMap<Expr, u32>>>,
  ) {}

  moved(): State {
    return new State(this.name, this.counted.moved(), this.references.moved());
  }

  /**
   * Returns how many of the references to `symbol` are `e`. All calls together take time linear in the number of
   * references.
   */
  count(this: Pinned<State>, symbol: SemanticSymbol, e: Expr): u32 {
    if (this.counted.insert(symbol)) {
      const all = referenceList(symbol.file).ofVariable(symbol.index);
      const list = referenceList(symbol.file).all.all();
      for (const item of all) {
        const identifier: Expr | null = new Reference(symbol.file, list[item]).expr();
        if (identifier === null) continue;
        const to = this.references.ids.getOrInsertWithVec(identifier.id, () => 0);
        aim<u32>(to, (aimed<u32>(to) + 1) >>> 0);
      }
    }
    return this.references.get(e) ?? 0;
  }
}
