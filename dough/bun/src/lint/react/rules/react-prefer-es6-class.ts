"use on demand";
"use among threads";
import type { Class } from "../../ast/decl.ts";
import { Expr } from "../../ast/expr.ts";
import { NodeKind } from "../../ast/walk.ts";
import type { Cx } from "../../context.ts";
import { optionsStr } from "../../options.ts";
import { isEs5Component as reactReactIsEs5Component, isEs6Component as reactReactIsEs6Component, isJsx } from "../react.ts";
import {
  Pragmas,
  isEs5Component as reactUtilComponentUtilIsEs5Component,
  isEs6Component as reactUtilComponentUtilIsEs6Component,
} from "../util-component-util.ts";
import { getCreateClassFromContext, mentionsCreateClass } from "../util-pragma.ts";
import { Kind, Message, Meta, On, Plugin } from "../../rule.ts";
import type { File } from "../../runner.ts";
import { mentionsBit } from "../../source.ts";
import { bitOfName } from "../../../model/lint/source.ts";
import { ExprTag } from "../../../sema/hir.ts";
import type { Json } from "../../../sema/json.ts";

const CREATE_REACT_CLASS_BIT: u32 = bitOfName("createReactClass");

/** Enforce ES5 or ES6 class for React Components */
export class PreferEs6Class implements Value {
  constructor(readonly isAlways: boolean) {}

  static get META(): Pinned<Meta> {
    return Meta.withPlugin(Plugin.React, "prefer-es6-class", Kind.None);
  }

  static get ON(): Pinned<On> {
    return On.new().withExprs([ExprTag.Call, ExprTag.New]).classes();
  }

  static new(options: Lasting<Json[]>): PreferEs6Class {
    "use inline";
    return new PreferEs6Class(optionsStr(options, 0) !== "never");
  }

  narrow(file: File): On {
    let on: Pinned<On> = On.new();
    if (!this.isAlways) {
      on = on.classes();
    } else if (file.language.isOxlint) {
      if (mentionsBit(file, CREATE_REACT_CLASS_BIT)) on = on.withExprs([ExprTag.Call]);
    } else if (mentionsCreateClass(file, getCreateClassFromContext(file))) {
      on = on.withExprs([ExprTag.Call, ExprTag.New]);
    }
    return on.copy();
  }

  start(file: File): State | null {
    // oxlint skips files that can't contain JSX.
    const isOxlint = file.language.isOxlint;
    return !isOxlint || isJsx(file) ? new State(!isOxlint ? Pragmas.new(file) : null) : null;
  }

  onExpr(e: Expr, cx: Pinned<Cx<PreferEs6Class, State>>): void {
    const pragmas = cx.state.pragmas;
    if (pragmas === null) {
      // oxlint reports at the callee.
      if (reactReactIsEs5Component({ kind: NodeKind.Expr, value: e })) {
        const callee = e.callee();
        if (callee !== null) cx.report(callee.outerSpan(), EXPECTED_ES6_CLASS).drop();
      }
      return;
    }
    const call = e.asCallLike();
    if (call === null) return;
    for (const argument of call.args().each(Expr)) {
      if (argument.tag() !== ExprTag.Object) continue;
      if (reactUtilComponentUtilIsEs5Component({ kind: NodeKind.Expr, value: argument }, pragmas)) {
        cx.report(argument, SHOULD_USE_ES6_CLASS).drop();
      }
    }
  }

  onClass(class_: Class, cx: Pinned<Cx<PreferEs6Class, State>>): void {
    const pragmas = cx.state.pragmas;
    if (pragmas === null) {
      // oxlint reports at the name, and also checks class expressions.
      if (reactReactIsEs6Component({ kind: NodeKind.Class, value: class_ })) {
        const name = class_.getName();
        cx.report(name !== null ? name.span() : class_.estreeSpan(), UNEXPECTED_ES6_CLASS).drop();
      }
      return;
    }
    if (class_.owner().kind === NodeKind.Stmt && reactUtilComponentUtilIsEs6Component(class_, pragmas)) {
      cx.report(class_.estreeSpan(), SHOULD_USE_CREATE_CLASS).drop();
    }
  }
}

const SHOULD_USE_ES6_CLASS: Message = Message.new("shouldUseES6Class", "Component should use es6 class instead of createClass");
const SHOULD_USE_CREATE_CLASS: Message = Message.new("shouldUseCreateClass", "Component should use createClass instead of es6 class");
const UNEXPECTED_ES6_CLASS: Message = Message.new("", "Components should use `createReactClass` instead of an ES2015 class.");
const EXPECTED_ES6_CLASS: Message = Message.new("", "Components should use an ES2015 class instead of `createReactClass`.");

export class State implements Value {
  constructor(
    /** `null` for oxlint, which only recognizes `React` and `createReactClass`. */
    readonly pragmas: Pragmas | null,
  ) {}
}
