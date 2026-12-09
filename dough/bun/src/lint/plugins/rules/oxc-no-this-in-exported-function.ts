"use on demand";
"use among threads";
import { aimed } from "../../../../rust/pointers.ts";
import { Vec, partitionPoint, pinned } from "../../../../rust/vec.ts";
import { bitOf } from "dough";
import { sortSliceUnstableByKey } from "../../../collections/index-sort.ts";
import { u32Cmp } from "../../../common/answers.ts";
import { Func, KeyKindTag } from "../../ast/decl.ts";
import type { Expr } from "../../ast/expr.ts";
import { nodeEq } from "../../ast/node.ts";
import { Stmt, StmtTag } from "../../ast/stmt.ts";
import { type Node, NodeKind } from "../../ast/walk.ts";
import type { Cx } from "../../context.ts";
import { Kind, Message, Meta, On, Plugin } from "../../rule.ts";
import type { File } from "../../runner.ts";
import {
  type Declaration,
  DeclarationTag,
  Reference,
  type SemanticSymbol,
  declarationNode,
  newDeclaration,
  referenceList,
  variables,
} from "../../semantic/index.ts";
import type { Span } from "../../span.ts";
import { IdMap } from "../../types/id-set.ts";
import { AncestorMemo } from "../../utils/ancestor-memo.ts";
import { HashMap } from "../../../model/std/collections/hash/map.ts";
import type { Decl } from "../../../sema/bind/index.ts";
import { ExprTag, FLAGS_ACCESSOR, FnKind, MemberKind } from "../../../sema/hir.ts";
import type { Json } from "../../../sema/json.ts";
import { OfU32 as ManualsOfU32 } from "../../../common/manuals.ts";

/** Disallows the use of `this` in exported functions. */
export class NoThisInExportedFunction implements Value {
  static get META(): Pinned<Meta> {
    return Meta.oxlint(Plugin.Oxc, "no-this-in-exported-function", Kind.Problem);
  }

  static get ON(): Pinned<On> {
    return On.new().withExprs([ExprTag.This]);
  }

  static new(given: Lasting<Json[]>): NoThisInExportedFunction {
    return new NoThisInExportedFunction();
  }

  start(file: File): Pinned<State> | null {
    if (!file.hasStmts([StmtTag.ExportNamed]) && !file.stmtsOf(StmtTag.Fn).some(x => Stmt.fromRaw(file, x).isExported())) return null;
    const end = file.hir.fns.length;
    const candidates = pinned(new Vec<Span>());
    for (let i = 0; i < end; i++) {
      const it = Func.fromRaw(file, i >>> 0);
      if (!it.isInTree()) continue;
      const kind = it.kind();
      if (!((kind === FnKind.Decl || kind === FnKind.Expr) && it.hasBody())) continue;
      candidates.push(it.span());
    }
    sortSliceUnstableByKey(candidates.all(), it => it.start, u32Cmp);
    let end2: u32 = 0;
    candidates.retain(it => {
      const isOutermost = it.start >= end2;
      end2 = Math.max(end2, it.end);
      return isOutermost;
    });
    return candidates.length !== 0
      ? new State(
          AncestorMemo.default(),
          IdMap.default(() => HashMap.default2<u32, usize, typeof ManualsOfU32>(ManualsOfU32)),
          candidates.moved(),
        )
      : null;
  }

  onExpr(this_: Expr, cx: Pinned<Cx<NoThisInExportedFunction, Pinned<State>>>): void {
    const start = this_.span().start;
    const before = partitionPoint(cx.state.candidates.room, 0, cx.state.candidates.length, it => it.start <= start);
    let span: Span | null;
    if (before >= 1) {
      const at = before - 1;
      span = at < cx.state.candidates.length ? cx.state.candidates.room[at] : null;
    } else {
      span = null;
    }
    if (!(span !== null && start < span.end) || this_.isInTypeQuery()) return;
    const func = cx.state.functions.find_2({ kind: NodeKind.Expr, value: this_ }, functionOfThis);
    if (!(func !== undefined && func !== null)) return;
    // oxlint reports it once per export.
    const to = cx.state.exports.ids.getOrInsertWithUsize(func.id, () => exportCount(func));
    const count = aimed<usize>(to);
    for (let i = 0; i < count; i++) cx.report(this_, NO_THIS_IN_EXPORTED_FUNCTION).drop();
  }
}

const NO_THIS_IN_EXPORTED_FUNCTION: Message = Message.new("", "`this` should not be used in exported functions");

export class State implements Value {
  constructor(
    /** Caches the function whose body a node is in, if a `this` there belongs to that function. */
    readonly functions: Inline<Pinned<AncestorMemo<Func | null, Func | null | undefined>>>,
    /** How many times each function is exported. */
    readonly exports: Inline<Pinned<IdMap<Func, usize>>>,
    /**
     * The sorted spans of the function declarations and function expressions that aren't nested in another one. Only
     * these can be exported.
     */
    readonly candidates: Inline<Pinned<Vec<Span>>>,
  ) {}

  moved(): State {
    return new State(this.functions.moved(), this.exports.moved(), this.candidates.moved());
  }
}

/**
 * `ThisExpressionFinder`, from the inside out. It doesn't enter another non-arrow function or its parameters, a static
 * block, or a class property's value or decorators.
 */
function functionOfThis(child: Node, parent: Node): Func | null | undefined {
  if (parent.kind === NodeKind.Func) {
    const func = parent.value;
    const kind = func.kind();
    if (kind === FnKind.Arrow) return undefined;
    if (kind === FnKind.StaticBlock) return null;
    return child.kind === NodeKind.Stmt ? func : null;
  }
  if (parent.kind === NodeKind.Member) {
    const member = parent.value;
    if (member.kind() === MemberKind.Property && (member.flags() & FLAGS_ACCESSOR) === 0) {
      const key = member.key();
      const keyKind = key !== null ? key.kind : null;
      if (child.kind === NodeKind.Expr && keyKind !== null && keyKind.kind === KeyKindTag.Computed) {
        const e = child.value;
        const key = keyKind.value;
        if (e.eq2(key)) return undefined;
      }
      return null;
    }
  }
  return undefined;
}

function exportCount(func: Func): usize {
  const owner = func.owner();
  if (owner.kind === NodeKind.Stmt) {
    const statement = owner.value;
    const isExported = bitOf(statement.isExported());
    const funcSymbol = func.symbol();
    let symbol2: SemanticSymbol | null;
    if (funcSymbol !== null) {
      const file = funcSymbol.file;
      const variable = funcSymbol.variable();
      const all: Lasting<Decl[]> = variable !== null ? variables(file).declarationsOf(variable) : [];
      const funcSymbolFile = funcSymbol.file;
      const funcSymbolVariable = funcSymbol.variable();
      const decls: Lasting<Decl[]> = funcSymbolVariable !== null ? variables(funcSymbolFile).declarationsOf(funcSymbolVariable) : [];
      let found: Declaration | null = null;
      for (const decl of decls) {
        found = newDeclaration(funcSymbolFile, decl);
        break;
      }
      symbol2 = found !== null && found.kind === DeclarationTag.Fn && found.value.eq(func) ? funcSymbol : null;
    } else {
      symbol2 = null;
    }
    return isExported + (symbol2 !== null ? exportSpecifierCount(symbol2) : 0);
  }
  if (owner.kind === NodeKind.Expr) {
    const e = owner.value;
    if (func.kind() === FnKind.Expr && !e.isParenthesized()) {
      const parent = e.parent();
      if (parent.kind !== NodeKind.VarDecl) return 0;
      const declarator = parent.value;
      let count: usize = 0;
      declarator.pat().forEachBinding(pat => {
        const symbol = pat.symbol();
        if (symbol !== null) {
          const file = symbol.file;
          const variable = symbol.variable();
          const all: Lasting<Decl[]> = variable !== null ? variables(file).declarationsOf(variable) : [];
          const symbolFile = symbol.file;
          const symbolVariable = symbol.variable();
          const decls: Lasting<Decl[]> = symbolVariable !== null ? variables(symbolFile).declarationsOf(symbolVariable) : [];
          let semanticDeclaration: Declaration | null = null;
          for (const decl of decls) {
            semanticDeclaration = newDeclaration(symbolFile, decl);
            break;
          }
          const astNodeNode = semanticDeclaration !== null ? declarationNode(semanticDeclaration) : null;
          if (astNodeNode !== null && nodeEq(astNodeNode, { kind: NodeKind.VarDecl, value: declarator })) {
            const more = exportSpecifierCount(symbol);
            count += more;
            return;
          }
        }
      });
      return count;
    }
  }
  return 0;
}

/** Returns how many `export { a }` specifiers it has, not counting `type` exports. */
function exportSpecifierCount(symbol: SemanticSymbol): usize {
  const all = referenceList(symbol.file).ofVariable(symbol.index);
  const list = referenceList(symbol.file).all.all();
  let count = 0;
  for (const item of all) {
    const it = new Reference(symbol.file, list[item]);
    const node = it.node();
    if (!(node.kind === NodeKind.ExportSpec && !node.value.isTypeOnly() && !node.value.export().isTypeOnly())) continue;
    count++;
  }
  return count;
}
