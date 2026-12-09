"use on demand";
"use among threads";
import { isText } from "../../../../rust/bytes.ts";
import { isSomeAnd, orderOf } from "../../../../rust/core.ts";
import { u64 } from "dough";
import { Prop } from "../../ast/decl.ts";
import { type Expr, ExprKindTag } from "../../ast/expr.ts";
import { type Node, NodeKind } from "../../ast/walk.ts";
import type { Cx } from "../../context.ts";
import { objectBoolOr, optionsObject } from "../../options.ts";
import { staticPropertyName } from "../../oxlint/ast-util.ts";
import { AttributeValueKind, getPropValue } from "../jsx.ts";
import { getParentComponent, isJsx } from "../react.ts";
import { REF_BIT } from "./tables.ts";
import { getPropertyName } from "../util-ast.ts";
import { Pragmas, getParentEs5Component, getParentEs6Component } from "../util-component-util.ts";
import { getReactVersionFromContext } from "../util-version.ts";
import { Kind, Message, Meta, On, Plugin } from "../../rule.ts";
import type { File } from "../../runner.ts";
import { mentionsBit } from "../../source.ts";
import { AncestorMemo } from "../../utils/ancestor-memo.ts";
import { bitOfName } from "../../../model/lint/source.ts";
import { ExprTag } from "../../../sema/hir.ts";
import type { Json } from "../../../sema/json.ts";

const REFS_BIT: u32 = bitOfName("refs");
const REFS_BIT_2: u32 = bitOfName("#refs");

/** Disallow using string references */
export class NoStringRefs implements Value {
  constructor(readonly noTemplateLiterals: boolean) {}

  static get META(): Pinned<Meta> {
    return Meta.withPlugin(Plugin.React, "no-string-refs", Kind.None).recommended();
  }

  static get ON(): Pinned<On> {
    return On.new().withExprs([ExprTag.Jsx, ExprTag.Dot, ExprTag.Index]);
  }

  static new(options: Lasting<Json[]>): NoStringRefs {
    "use inline";
    return new NoStringRefs(objectBoolOr(optionsObject(options, 0), "noTemplateLiterals", false));
  }

  narrow(file: File): On {
    const isOxlint = file.language.isOxlint;
    let on: Pinned<On> = On.new();
    if (mentionsBit(file, REF_BIT)) on = on.withExprs([ExprTag.Jsx]);
    // upstream treats a private name like the plain name, and allows `this.refs` from React 18.3 on.
    if ((mentionsBit(file, REFS_BIT) || (!isOxlint && mentionsBit(file, REFS_BIT_2))) && file.hasExprs([ExprTag.This])) {
      let holds = isOxlint;
      if (!holds) {
        const [x, x2, x3]: [u64, u64, u64] = getReactVersionFromContext(file);
        holds = (orderOf(x, 18n) || orderOf(x2, 3n) || orderOf(x3, 0n)) < 0;
      }
      if (holds) on = on.withExprs([ExprTag.Dot, ExprTag.Index]);
    }
    return on.copy();
  }

  start(file: File): Pinned<State> | null {
    // oxlint skips files that can't contain JSX.
    return !file.language.isOxlint || isJsx(file) ? State.default() : null;
  }

  onExpr(e: Expr, cx: Pinned<Cx<NoStringRefs, Pinned<State>>>): void {
    "use inline";
    const tag = e.tag();
    if (tag === ExprTag.Jsx) {
      this.jsx(e, cx);
      return;
    }
    if (tag === ExprTag.Dot || tag === ExprTag.Index) this.memberExpression(e, cx);
  }

  jsx(e: Expr, cx: Pinned<Cx<NoStringRefs, Pinned<State>>>): void {
    const kind = e.kind();
    if (kind.kind !== ExprKindTag.Jsx) return;
    const jsx = kind.value;
    const isOxlint = cx.base.file.language.isOxlint;
    const message = isOxlint ? OXLINT_STRING_IN_REF_DEPRECATED : STRING_IN_REF_DEPRECATED;
    for (const attribute of jsx.attrs().each(Prop)) {
      if (!this.isLiteralRefAttribute(attribute, isOxlint)) continue;
      cx.report(attribute, message).drop();
    }
  }

  memberExpression(member: Expr, cx: Pinned<Cx<NoStringRefs, Pinned<State>>>): void {
    const memberObject = member.object();
    if (!(memberObject !== null && memberObject.tag() === ExprTag.This)) return;
    const isOxlint = cx.base.file.language.isOxlint;
    const node: Node = { kind: NodeKind.Expr, value: member };
    // oxlint's AST has a node for parentheses, and it accepts `this["refs"]`. upstream accepts `this[refs]` and
    // `this.#refs`.
    const isRefs = isOxlint
      ? !memberObject.isParenthesized() &&
        staticPropertyName(member)?.is("refs") === true &&
        !member.isJsxTagName() &&
        !member.isInTypeQuery()
      : isSomeAnd(getPropertyName(node), propertyName => isText(propertyName, "refs"));
    if (!isRefs) return;
    // oxlint walks up the parents, upstream walks up the scopes.
    let isInComponent: boolean;
    if (isOxlint) {
      isInComponent = getParentComponent(node, cx.state.enclosingComponent) !== null;
    } else {
      cx.state.pragmas ??= Pragmas.new(member.file);
      const pragmas = cx.state.pragmas;
      isInComponent = getParentEs6Component(node, pragmas) !== null || getParentEs5Component(node, pragmas) !== null;
    }
    if (isInComponent) cx.report(member, isOxlint ? OXLINT_THIS_REFS_DEPRECATED : THIS_REFS_DEPRECATED).drop();
  }

  isLiteralRefAttribute(attribute: Prop, isOxlint: boolean): boolean {
    if (attribute.key()?.is("ref") !== true) return false;
    // oxlint's AST has a node for parentheses.
    const propValue = getPropValue(attribute);
    if (propValue !== null && propValue.kind === AttributeValueKind.StringLiteral) return true;
    if (propValue !== null && propValue.kind === AttributeValueKind.ExpressionContainer) {
      const e = propValue.value;
      if (!(isOxlint && e.isParenthesized()))
        return e.tag() === ExprTag.String || (this.noTemplateLiterals && e.tag() === ExprTag.Template);
    }
    return false;
  }
}

const THIS_REFS_DEPRECATED: Message = Message.new("thisRefsDeprecated", "Using this.refs is deprecated.");
const STRING_IN_REF_DEPRECATED: Message = Message.new("stringInRefDeprecated", "Using string literals in ref attributes is deprecated.");
const OXLINT_THIS_REFS_DEPRECATED: Message = Message.new("", "Using this.refs is deprecated.");
const OXLINT_STRING_IN_REF_DEPRECATED: Message = Message.new("", "Using string literals in ref attributes is deprecated.");

export class State implements Value {
  constructor(
    /** Caches a node's enclosing component, as oxlint finds it. */
    readonly enclosingComponent: Inline<Pinned<AncestorMemo<Node>>>,
    public pragmas: Pragmas | null,
  ) {}

  moved(): State {
    return new State(this.enclosingComponent.moved(), this.pragmas);
  }

  static default(): State {
    return new State(AncestorMemo.default(), null);
  }
}
