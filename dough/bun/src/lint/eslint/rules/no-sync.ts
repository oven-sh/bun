"use on demand";
"use among threads";
import { stripPrefix } from "../../../../rust/buf.ts";
import { type Bytes, endsWithText } from "../../../../rust/bytes.ts";
import { subarray } from "dough";
import type { Class } from "../../ast/decl.ts";
import type { Expr } from "../../ast/expr.ts";
import { ident } from "../../ast/index.ts";
import { nodeFromExprExpr, nodeFromTyTypeNode } from "../../ast/node.ts";
import { type Stmt, StmtKindTag, StmtTag } from "../../ast/stmt.ts";
import { TypeKindTag, TypeNode } from "../../ast/ty.ts";
import { type Node, NodeKind } from "../../ast/walk.ts";
import type { Cx } from "../../context.ts";
import { objectBoolOr, optionsObject } from "../../options.ts";
import { Kind, Message, Meta, On } from "../../rule.ts";
import type { File } from "../../runner.ts";
import { AncestorMemo } from "../../utils/ancestor-memo.ts";
import { isFunctionWithBody, isMemberExpression } from "../../utils/ast-utils.ts";
import { ExprTag, type Name as SemaHirName } from "../../../sema/hir.ts";
import type { Json } from "../../../sema/json.ts";

/** Disallow synchronous methods. */
export class NoSync implements Value {
  constructor(readonly allowsAtRootLevel: boolean) {}

  static get META(): Pinned<Meta> {
    return Meta.eslint("no-sync", Kind.Suggestion).deprecated();
  }

  static get ON(): Pinned<On> {
    return On.new().withExprs([ExprTag.Dot, ExprTag.Index]).classes().withStmts([StmtTag.Interface]);
  }

  /** True if the `MemberExpression` `node` should be checked. With `allowAtRootLevel`, that's only inside a function. */
  applies(node: Node, cx: Pinned<Cx<NoSync, Pinned<AncestorMemo<true>>>>): boolean {
    return (
      !this.allowsAtRootLevel ||
      cx.state.find(node, (given, it) => {
        return it.kind === NodeKind.Func && isFunctionWithBody(it.value) ? true : null;
      }) !== null
    );
  }

  check(e: Expr, cx: Pinned<Cx<NoSync, Pinned<AncestorMemo<true>>>>): void {
    const name2 = e.memberName();
    let name: Bytes;
    if (name2 !== null) {
      name = name2.bytes();
    } else {
      const index = e.index();
      const name2 = index !== null ? index.asIdent() : null;
      if (name2 !== null) name = name2.bytes();
      else return;
    }
    if (endsWithText(name, "Sync") && isMemberExpression(e) && this.applies(nodeFromExprExpr(e), cx)) {
      cx.report(e, NO_SYNC)
        .data("propertyName", stripPrefix(name, "#") ?? name)
        .drop();
    }
  }

  /** Checks `implements a.b` and an interface's `extends a.b`, which are a `MemberExpression` in ESTree. */
  checkHeritage(ty: TypeNode, cx: Pinned<Cx<NoSync, Pinned<AncestorMemo<true>>>>): void {
    const kind = ty.kind();
    if (kind.kind !== TypeKindTag.Ref) return;
    const name = kind.name;
    const first = name.first();
    if (first === null) return;
    const file = name.file;
    const [from, to]: [usize, usize] = name.names.range();
    const names: Lasting<SemaHirName[]> = from <= to && to <= file.hir.names.length ? subarray(file.hir.names, from, to) : [];
    for (let i = 1; i < names.length; i++) {
      const name = names[i];
      const part = ident(file, name.text, name.pos());
      if (endsWithText(part.bytes(), "Sync") && this.applies(nodeFromTyTypeNode(ty), cx)) {
        cx.report(first.span().to(part.span()), NO_SYNC).data("propertyName", part).drop();
      }
    }
  }

  static new(options: Lasting<Json[]>): NoSync {
    "use inline";
    return new NoSync(objectBoolOr(optionsObject(options, 0), "allowAtRootLevel", false));
  }

  narrow(file: File): On {
    let on: Pinned<On> = On.new().withExprs([ExprTag.Dot, ExprTag.Index]);
    if (!file.isJs) on = on.classes().withStmts([StmtTag.Interface]);
    return on.copy();
  }

  start(given: File): Pinned<AncestorMemo<true>> | null {
    return AncestorMemo.default();
  }

  onExpr(e: Expr, cx: Pinned<Cx<NoSync, Pinned<AncestorMemo<true>>>>): void {
    this.check(e, cx);
  }

  onStmt(statement: Stmt, cx: Pinned<Cx<NoSync, Pinned<AncestorMemo<true>>>>): void {
    const kind = statement.kind();
    if (kind.kind === StmtKindTag.Interface) {
      const interface_ = kind.value;
      for (const ty of interface_.extends().each(TypeNode)) this.checkHeritage(ty, cx);
    }
  }

  onClass(class_: Class, cx: Pinned<Cx<NoSync, Pinned<AncestorMemo<true>>>>): void {
    for (const ty of class_.implements().each(TypeNode)) this.checkHeritage(ty, cx);
  }
}

const NO_SYNC: Message = Message.new("noSync", "Unexpected sync method: '{{propertyName}}'.");
