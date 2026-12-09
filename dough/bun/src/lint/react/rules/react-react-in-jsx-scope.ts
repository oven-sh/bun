"use on demand";
"use among threads";
import { isUtf8 } from "../../../../simd/utf8.ts";
import { latin1 } from "dough";
import { type Expr, ExprKindTag } from "../../ast/expr.ts";
import type { Name } from "../../ast/name.ts";
import { type Node, NodeKind } from "../../ast/walk.ts";
import type { Cx } from "../../context.ts";
import { isJsx } from "../react.ts";
import { getFromContext } from "../util-pragma.ts";
import { getVariableFromContext } from "../util-variable.ts";
import { Kind, Message, Meta, On, Plugin } from "../../rule.ts";
import type { File } from "../../runner.ts";
import { type Declaration, type Scope, globalNamed, newDeclaration, nodeScope, topLevelScope, variables } from "../../semantic/index.ts";
import { fileNameOf, mentionsBit } from "../../source.ts";
import { bitOfName } from "../../../model/lint/source.ts";
import type { Decl } from "../../../sema/bind/index.ts";
import { ExprTag } from "../../../sema/hir.ts";
import type { Json } from "../../../sema/json.ts";

/** Disallow missing React when using JSX. */
export class ReactInJsxScope implements Value {
  static get META(): Pinned<Meta> {
    return Meta.withPlugin(Plugin.React, "react-in-jsx-scope", Kind.None).recommended();
  }

  static get ON(): Pinned<On> {
    return On.new().withExprs([ExprTag.Jsx]);
  }

  static new(given: Lasting<Json[]>): ReactInJsxScope {
    return new ReactInJsxScope();
  }

  start(file: File): Pragma | null {
    const isOxlint = file.language.isOxlint;
    if ((isOxlint && !isJsx(file)) || !file.hasExprs([ExprTag.Jsx])) return null;
    // oxlint has no pragma setting.
    let name: string;
    if (isOxlint) {
      name = "React";
    } else {
      const bytes = getFromContext(file);
      if (!isUtf8(bytes)) return null;
      name = latin1(bytes);
    }
    // Every non-arrow function has an `arguments` variable.
    const pragma = new Pragma(fileNameOf(file, name), mentionsBit(file, bitOfName(name)) || name === "arguments");
    // For ESLint, globals defined by the configuration are variables in the global scope.
    if ((!isOxlint && globalNamed(file, pragma.name) !== null) || (pragma.isMentioned && pragma.isDeclaredIn(topLevelScope(file))))
      return null;
    return pragma;
  }

  onExpr(e: Expr, cx: Pinned<Cx<ReactInJsxScope, Pragma>>): void {
    const kind = e.kind();
    if (kind.kind !== ExprKindTag.Jsx) return;
    const jsx = kind.value;
    const isOxlint = cx.base.file.language.isOxlint;
    const name = cx.state.name;
    if (cx.state.isInScopeOf({ kind: NodeKind.Expr, value: e }, isOxlint)) return;
    // oxlint reports at the element's name.
    if (isOxlint) {
      const tag = jsx.tag();
      cx.report(tag !== null ? tag.span() : jsx.openingSpan(), REACT_IN_JSX_SCOPE).drop();
      return;
    }
    cx.report(jsx.openingSpan(), NOT_IN_SCOPE).data("name", name).drop();
  }
}

const NOT_IN_SCOPE: Message = Message.new("notInScope", "'{{name}}' must be in scope when using JSX");
const REACT_IN_JSX_SCOPE: Message = Message.new("", "`React` must be in scope when using JSX.");

/** The name that has to be in scope. */
export class Pragma implements Value {
  constructor(
    readonly name: Name,
    /** True if the file mentions the name. */
    readonly isMentioned: boolean,
  ) {}

  /** Globals declared by the configuration don't count. */
  isDeclaredIn(scope: Scope): boolean {
    const it = scope.resolveName(this.name);
    if (it === null) return false;
    const file = it.file;
    const variable = it.variable();
    const all: Lasting<Decl[]> = variable !== null ? variables(file).declarationsOf(variable) : [];
    const file2 = it.file;
    const variable2 = it.variable();
    const decls: Lasting<Decl[]> = variable2 !== null ? variables(file2).declarationsOf(variable2) : [];
    let found: Declaration | null = null;
    for (const decl of decls) {
      found = newDeclaration(file2, decl);
      break;
    }
    return found !== null;
  }

  isInScopeOf(node: Node, isOxlint: boolean): boolean {
    if (!this.isMentioned) return false;
    // oxlint resolves the name from the node's scope.
    if (isOxlint) return this.isDeclaredIn(nodeScope(node));
    return getVariableFromContext(node, this.name) !== null;
  }
}
