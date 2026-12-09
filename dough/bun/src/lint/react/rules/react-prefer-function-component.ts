"use on demand";
"use among threads";
import { isText } from "../../../../rust/bytes.ts";
import { type Class, type Func, Member } from "../../ast/decl.ts";
import { type Node, NodeKind } from "../../ast/walk.ts";
import type { Cx } from "../../context.ts";
import { objectBoolOr, optionsObject } from "../../options.ts";
import { asFunctionExpression, asMethodDefinition, asPropertyDefinition, staticName } from "../../oxlint/ast-util.ts";
import { FunctionsWithJsx, isEs6Component, isJsx } from "../react.ts";
import { Kind, Message, Meta, On, Plugin } from "../../rule.ts";
import type { File } from "../../runner.ts";
import type { Json } from "../../../sema/json.ts";

/** Enforces that React components are written as function components instead of class components. */
export class PreferFunctionComponent implements Value {
  constructor(
    readonly allowErrorBoundary: boolean,
    readonly allowJsxUtilityClass: boolean,
  ) {}

  static get META(): Pinned<Meta> {
    return Meta.oxlint(Plugin.React, "prefer-function-component", Kind.Suggestion);
  }

  static get ON(): Pinned<On> {
    return On.new().classes();
  }

  static new(options: Lasting<Json[]>): PreferFunctionComponent {
    "use inline";
    const options2 = optionsObject(options, 0);
    return new PreferFunctionComponent(
      objectBoolOr(options2, "allowErrorBoundary", true),
      objectBoolOr(options2, "allowJsxUtilityClass", false),
    );
  }

  start(file: File): State | null {
    "use inline";
    if (!isJsx(file) || !file.hasClasses()) return null;
    return new State(!this.allowJsxUtilityClass ? FunctionsWithJsx.new(file) : null);
  }

  onClass(class_: Class, cx: Pinned<Cx<PreferFunctionComponent, State>>): void {
    const holds =
      !isEs6Component({ kind: NodeKind.Class, value: class_ }) &&
      !(cx.state.functionsWithJsx !== null && classBodyContainsJsx(class_, cx.state.functionsWithJsx));
    if (holds || (this.allowErrorBoundary && isErrorBoundary(class_))) return;
    const name = class_.getName();
    cx.report(name !== null ? name.span() : class_.estreeSpan(), PREFER_FUNCTION_COMPONENT).drop();
  }
}

const PREFER_FUNCTION_COMPONENT: Message = Message.new("", "Class component should be written as a function component.");

export class State implements Value {
  constructor(
    /** `null` if `allowJsxUtilityClass` is set, because it isn't needed then. */
    readonly functionsWithJsx: FunctionsWithJsx | null,
  ) {}
}

/** True if the class has `componentDidCatch` or `static getDerivedStateFromError`. */
function isErrorBoundary(class_: Class): boolean {
  let found: boolean = false;
  for (const member of class_.members().each(Member)) {
    const node: Node = { kind: NodeKind.Member, value: member };
    if (asMethodDefinition(node) !== null || asPropertyDefinition(node) !== null) {
      const key = member.key();
      const name = key !== null ? staticName(key) : null;
      const bytes = name !== null ? name.bytes() : null;
      if (
        bytes !== null && isText(bytes, "componentDidCatch")
          ? !member.isStatic()
          : bytes !== null && isText(bytes, "getDerivedStateFromError") && member.isStatic()
      ) {
        found = true;
        break;
      }
    }
  }
  return found;
}

/** True if a method, or a function assigned to a property, contains JSX. */
function classBodyContainsJsx(class_: Class, functionsWithJsx: FunctionsWithJsx): boolean {
  const found = class_.members().some(Member, member => {
    const node: Node = { kind: NodeKind.Member, value: member };
    const method = asMethodDefinition(node);
    let function_: Func | null;
    if (method !== null) {
      function_ = method.func();
    } else {
      const propertyDefinition = asPropertyDefinition(node);
      const expr = propertyDefinition !== null ? propertyDefinition.init() : null;
      function_ = expr !== null ? asFunctionExpression(expr) : null;
    }
    return function_ !== null && functionsWithJsx.functionContainsJsx(function_);
  });
  return found;
}
