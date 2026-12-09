"use on demand";
"use among threads";
import type { Expr } from "../../ast/expr.ts";
import type { Cx } from "../../context.ts";
import { getInnerExpression, getMemberExpr, staticPropertyInfo } from "../../oxlint/ast-util.ts";
import { isMemberCalled } from "../util-is-create-element.ts";
import { Kind, Message, Meta, On, Plugin } from "../../rule.ts";
import type { File } from "../../runner.ts";
import { findName, mentionsBit } from "../../source.ts";
import { bitOfName } from "../../../model/lint/source.ts";
import { ExprTag } from "../../../sema/hir.ts";
import type { Json } from "../../../sema/json.ts";

const FIND_DOM_NODE_BIT: u32 = bitOfName("#findDOMNode");

/** Disallow usage of findDOMNode */
export class NoFindDomNode implements Value {
  static get META(): Pinned<Meta> {
    return Meta.withPlugin(Plugin.React, "no-find-dom-node", Kind.None).recommended();
  }

  static get ON(): Pinned<On> {
    return NO_FIND_DOM_NODE_ON;
  }

  static new(given: Lasting<Json[]>): NoFindDomNode {
    return new NoFindDomNode();
  }

  narrow(file: File): On {
    // oxlint skips `a.#findDOMNode()`.
    const isMentioned = findName(file, "findDOMNode") !== null || (!file.language.isOxlint && mentionsBit(file, FIND_DOM_NODE_BIT));
    if (isMentioned) return NO_FIND_DOM_NODE_ON.copy();
    return On.new();
  }

  start(given: File): true | null {
    return true;
  }

  onExpr(e: Expr, cx: Pinned<Cx<NoFindDomNode>>): void {
    const callee = e.callee();
    if (callee === null) return;
    if (!cx.base.file.language.isOxlint) {
      if (callee.isIdent("findDOMNode") || isMemberCalled(callee, "findDOMNode")) cx.report(callee, NO_FIND_DOM_NODE).listenedOn(e).drop();
      return;
    }
    // oxlint looks through parentheses and TypeScript wrappers, only accepts three objects, and reports the name.
    const ident = getInnerExpression(callee);
    if (ident.tag() === ExprTag.Ident) {
      if (ident.isIdent("findDOMNode")) cx.report(ident, OXLINT).drop();
      return;
    }
    const member = getMemberExpr(callee);
    if (member !== null) {
      const propertyInfo = staticPropertyInfo(member);
      if (propertyInfo !== null) {
        const [span, name] = propertyInfo;
        if (name.is("findDOMNode")) {
          const memberObject = member.object();
          const object = memberObject !== null ? getInnerExpression(memberObject).asIdent() : null;
          if (object !== null && object.isAny(["React", "ReactDOM", "ReactDom"])) cx.report(span, OXLINT).drop();
        }
      }
    }
  }
}

const NO_FIND_DOM_NODE: Message = Message.new(
  "noFindDOMNode",
  "Do not use findDOMNode. It doesn\xe2\x80\x99t work with function components and is deprecated in StrictMode. See https://reactjs.org/docs/react-dom.html#finddomnode",
);

const OXLINT: Message = Message.new("", "Unexpected call to `findDOMNode`.");
const NO_FIND_DOM_NODE_ON: Pinned<On> = On.new().callsNamed(["findDOMNode"]);
