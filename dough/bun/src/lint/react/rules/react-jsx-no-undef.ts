"use on demand";
"use among threads";
import { isAsciiLower } from "../../../../rust/bytes.ts";
import { ch } from "dough";
import { containsChar } from "../../../bun-core/string/immutable.ts";
import { type Expr, ExprKindTag } from "../../ast/expr.ts";
import type { Name } from "../../ast/name.ts";
import { NodeKind } from "../../ast/walk.ts";
import type { Cx } from "../../context.ts";
import { objectBoolOr, optionsObject } from "../../options.ts";
import { isEnabledGlobal } from "../../oxlint/ast-util.ts";
import { isJsx } from "../react.ts";
import { Kind, Message, Meta, On, Plugin } from "../../rule.ts";
import type { File } from "../../runner.ts";
import { Scope, ScopeKind, globalNamed, nodeScope, scopeTree } from "../../semantic/index.ts";
import { ExprTag } from "../../../sema/hir.ts";
import type { Json } from "../../../sema/json.ts";

/** Disallow undeclared variables in JSX */
export class JsxNoUndef implements Value {
  constructor(readonly allowGlobals: boolean) {}

  static get META(): Pinned<Meta> {
    return Meta.withPlugin(Plugin.React, "jsx-no-undef", Kind.None).recommended();
  }

  static get ON(): Pinned<On> {
    return On.new().withExprs([ExprTag.Jsx]);
  }

  static new(options: Lasting<Json[]>): JsxNoUndef {
    "use inline";
    return new JsxNoUndef(objectBoolOr(optionsObject(options, 0), "allowGlobals", false));
  }

  start(file: File): true | null {
    "use inline";
    return !file.language.isOxlint || isJsx(file) ? true : null;
  }

  onExpr(e: Expr, cx: Pinned<Cx<JsxNoUndef>>): void {
    const kind = e.kind();
    if (kind.kind !== ExprKindTag.Jsx) return;
    const jsx = kind.value;
    const isOxlint = cx.base.file.language.isOxlint;
    const tag = jsx.tag();
    const ident = tag !== null ? getResolvableIdent(tag, isOxlint) : null;
    if (ident === null) return;
    const identKind = ident.kind();
    if (!(identKind.kind === ExprKindTag.Ident || identKind.kind === ExprKindTag.String)) return;
    const name = identKind.value;
    // oxlint resolves the reference, and has no option.
    if (isOxlint) {
      if (ident.symbol() === null && !isEnabledGlobal(cx.base.file, name.bytes())) {
        cx.report(ident, JSX_NO_UNDEF).data("ident_name", name).drop();
        return;
      }
      return;
    }
    if (!this.isNameOfVariable(ident, name)) cx.report(ident, UNDEFINED).data("identifier", name).drop();
  }

  /**
   * The search in `checkIdentifierInJSX`: by name only, up to the module or global scope, then in that scope's first
   * child scope and in that child's first child.
   */
  isNameOfVariable(node: Expr, name: Name): boolean {
    let scope = nodeScope({ kind: NodeKind.Expr, value: node });
    for (;;) {
      if (scope.getName(name) !== null) return true;
      const isUpperBound = !this.allowGlobals && scope.kind() === ScopeKind.Module;
      const upper = scope.parent();
      if (upper !== null && !isUpperBound) scope = upper;
      else break;
    }
    if (scope.parent() === null && globalNamed(node.file, name) !== null) return true;
    const { file, id } = scope;
    const scopes = scopeTree(file).scopes;
    const next = (id + 1) >>> 0;
    const last = scope.data().last;
    let next2 = next;
    const next3 = (): Scope | null => {
      while (next2 <= last) {
        const child = next2;
        if (child >= scopes.length) return null;
        const data = scopes.room[child];
        next2 = (data.last + 1) >>> 0;
        if (data.parent === id) return Scope.new(file, child);
      }
      return null;
    };
    const { file: file2, id: id2 } = scope;
    const scopes2 = scopeTree(file2).scopes;
    const next4 = (id2 + 1) >>> 0;
    const last2 = scope.data().last;
    let next5: u32 = next4;
    const next6 = (): Scope | null => {
      while (next5 <= last2) {
        const child = next5;
        if (child >= scopes2.length) return null;
        const data = scopes2.room[child];
        next5 = (data.last + 1) >>> 0;
        if (data.parent === id2) return Scope.new(file2, child);
      }
      return null;
    };
    let found: Scope | null = null;
    for (let item = next6(); item !== null; item = next6()) {
      found = item;
      break;
    }
    const child = found;
    if (child === null) return false;
    if (child.getName(name) !== null) return true;
    const { file: file3, id: id3 } = child;
    const scopes3 = scopeTree(file3).scopes;
    const next7 = (id3 + 1) >>> 0;
    const childLast = child.data().last;
    let next8 = next7;
    const next9 = (): Scope | null => {
      while (next8 <= childLast) {
        const child = next8;
        if (child >= scopes3.length) return null;
        const data = scopes3.room[child];
        next8 = (data.last + 1) >>> 0;
        if (data.parent === id3) return Scope.new(file3, child);
      }
      return null;
    };
    const { file: file4, id: id4 } = child;
    const scopes4 = scopeTree(file4).scopes;
    const next10 = (id4 + 1) >>> 0;
    const last3 = child.data().last;
    let next11: u32 = next10;
    const next12 = (): Scope | null => {
      while (next11 <= last3) {
        const child = next11;
        if (child >= scopes4.length) return null;
        const data = scopes4.room[child];
        next11 = (data.last + 1) >>> 0;
        if (data.parent === id4) return Scope.new(file4, child);
      }
      return null;
    };
    let scope2: Scope | null = null;
    for (let item = next12(); item !== null; item = next12()) {
      scope2 = item;
      break;
    }
    return scope2 !== null && scope2.getName(name) !== null;
  }
}

const UNDEFINED: Message = Message.new("undefined", "'{{identifier}}' is not defined.");
const JSX_NO_UNDEF: Message = Message.new("", "'{{ident_name}}' is not defined.");

/**
 * Returns the variable reference in an element's name: the `A` in `<A>`, the `a` in `<a.b.c>`. `<a>` is an HTML
 * element's name.
 */
function getResolvableIdent(name: Expr, isOxlint: boolean): Expr | null {
  const kind = name.kind();
  switch (kind.kind) {
    case ExprKindTag.Ident: {
      const ident = kind.value;
      // For oxlint `<A-b>` doesn't refer to a variable.
      const all = ident.bytes();
      return !(all.length > 0 && isAsciiLower(all[0])) ? name : null;
    }
    case ExprKindTag.String: {
      const ident = kind.value;
      if (!isOxlint) {
        const all = ident.bytes();
        return !(all.length > 0 && isAsciiLower(all[0])) && !containsChar(ident.bytes(), ch(":")) ? name : null;
      }
      break;
    }
    case ExprKindTag.Dot: {
      let at = name;
      for (let object = at.object(); object !== null; object = at.object()) at = object;
      return at.tag() === ExprTag.Ident ? at : null;
    }
  }
  return null;
}
