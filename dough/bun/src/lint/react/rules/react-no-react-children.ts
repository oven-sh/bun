"use on demand";
"use among threads";
import { isSomeAnd } from "../../../../rust/core.ts";
import type { Expr } from "../../ast/expr.ts";
import { StmtTag } from "../../ast/stmt.ts";
import type { Cx } from "../../context.ts";
import { getInnerExpression, getMemberExpr, isImportFromModule, isImportSymbol, staticPropertyName } from "../../oxlint/ast-util.ts";
import { Kind, Message, Meta, On, Plugin } from "../../rule.ts";
import type { File } from "../../runner.ts";
import { findName, mentionsBit } from "../../source.ts";
import { REACT_BIT } from "../../tables.ts";
import { ExprTag } from "../../../sema/hir.ts";
import type { Json } from "../../../sema/json.ts";

/** Disallows the usage of `React.Children`, as it is considered a bad practice. */
export class NoReactChildren implements Value {
  static get META(): Pinned<Meta> {
    return Meta.oxlint(Plugin.React, "no-react-children", Kind.Suggestion);
  }

  static get ON(): Pinned<On> {
    return On.new().withExprs([ExprTag.Call]);
  }

  static new(given: Lasting<Json[]>): NoReactChildren {
    return new NoReactChildren();
  }

  start(file: File): true | null {
    if (findName(file, "Children") === null || !mentionsBit(file, REACT_BIT) || !file.hasStmts([StmtTag.Import])) return null;
    return true;
  }

  onExpr(e: Expr, cx: Pinned<Cx<NoReactChildren>>): void {
    const callee = e.callee();
    const member = callee !== null ? getMemberExpr(callee) : null;
    if (member === null) return;
    const memberObject = member.object();
    const object = memberObject !== null ? getInnerExpression(memberObject) : null;
    if (object === null) return;
    const tag = object.tag();
    let isChildren: boolean;
    if (tag === ExprTag.Ident) {
      // `Children.map(..)`, where `Children` is the import of `react`'s export with that name
      isChildren = isImportSymbol(object, "react", "Children");
    } else if (tag === ExprTag.Dot || tag === ExprTag.Index) {
      // `React.Children.map(..)`, where `React` is anything imported from `react`
      isChildren =
        !object.isChainRoot() &&
        staticPropertyName(object)?.is("Children") === true &&
        isSomeAnd(object.object(), object2 => isImportFromModule(getInnerExpression(object2), "react"));
    } else {
      isChildren = false;
    }
    if (isChildren) cx.report(member, NO_REACT_CHILDREN).drop();
  }
}

const NO_REACT_CHILDREN: Message = Message.new("", "`React.Children` should not be used.");
