"use on demand";
"use among threads";
import type { Expr } from "../../ast/expr.ts";
import { StmtTag } from "../../ast/stmt.ts";
import type { Cx } from "../../context.ts";
import { getInnerExpression, getMemberExpr, isImportFromModule, staticPropertyName } from "../../oxlint/ast-util.ts";
import { Kind, Message, Meta, On, Plugin } from "../../rule.ts";
import type { File } from "../../runner.ts";
import { findName, mentionsBit } from "../../source.ts";
import { REACT_BIT } from "../../tables.ts";
import type { Json } from "../../../sema/json.ts";

/** Prevents the usage of `React.cloneElement`, which is considered an anti-pattern in React. */
export class NoCloneElement implements Value {
  static get META(): Pinned<Meta> {
    return Meta.oxlint(Plugin.React, "no-clone-element", Kind.Suggestion);
  }

  static get ON(): Pinned<On> {
    return NO_CLONE_ELEMENT_ON;
  }

  static new(given: Lasting<Json[]>): NoCloneElement {
    return new NoCloneElement();
  }

  narrow(file: File): On {
    if (findName(file, "cloneElement") === null || !mentionsBit(file, REACT_BIT) || !file.hasStmts([StmtTag.Import])) return On.new();
    return NO_CLONE_ELEMENT_ON.copy();
  }

  start(given: File): true | null {
    return true;
  }

  onExpr(e: Expr, cx: Pinned<Cx<NoCloneElement>>): void {
    const callee = e.callee();
    if (callee === null) return;
    // `import { cloneElement } from 'react'; cloneElement(..)`
    const ident = getInnerExpression(callee);
    if (ident.isIdent("cloneElement") && isImportFromModule(ident, "react")) {
      cx.report(ident, NO_CLONE_ELEMENT).drop();
      return;
    }
    // `import React from 'react'; React.cloneElement(..)`
    const member = getMemberExpr(callee);
    if (member !== null) {
      if (staticPropertyName(member)?.is("cloneElement") === true) {
        const it = member.object();
        if (it !== null && !it.isParenthesized() && isImportFromModule(it, "react")) cx.report(callee.outerSpan(), NO_CLONE_ELEMENT).drop();
      }
    }
  }
}

const NO_CLONE_ELEMENT: Message = Message.new("", "`React.cloneElement` should not be used.");
const NO_CLONE_ELEMENT_ON: Pinned<On> = On.new().callsNamed(["cloneElement"]);
