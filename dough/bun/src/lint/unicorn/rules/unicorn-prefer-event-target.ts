"use on demand";
"use among threads";
import type { Class } from "../../ast/decl.ts";
import { Expr, ExprKindTag } from "../../ast/expr.ts";
import { PatKindTag, PatProp } from "../../ast/pat.ts";
import { NodeKind } from "../../ast/walk.ts";
import type { Cx } from "../../context.ts";
import { getDeclarationOfVariable, getInnerExpression, isImportFromModule, staticString } from "../../oxlint/ast-util.ts";
import { Kind, Message, Meta, On, Plugin } from "../../rule.ts";
import type { File } from "../../runner.ts";
import { declarationIsCatchParameter, declarationNode } from "../../semantic/index.ts";
import { mentionsBit } from "../../source.ts";
import { bitOfName } from "../../../model/lint/source.ts";
import { Chain, ExprTag } from "../../../sema/hir.ts";
import type { Json } from "../../../sema/json.ts";

const EVENT_EMITTER_BIT: u32 = bitOfName("EventEmitter");
const IGNORED_PACKAGES: [string, string] = ["@angular/core", "eventemitter3"];
const IS_EVENT_EMITTER_FROM_IGNORED_PACKAGE_TABLE: Lasting<string[]> = [IGNORED_PACKAGES[0], IGNORED_PACKAGES[1]];

/** Prefer `EventTarget` over `EventEmitter`. */
export class PreferEventTarget implements Value {
  static get META(): Pinned<Meta> {
    return Meta.oxlint(Plugin.Unicorn, "prefer-event-target", Kind.Suggestion);
  }

  static get ON(): Pinned<On> {
    return On.new().withExprs([ExprTag.New]).classes();
  }

  static new(given: Lasting<Json[]>): PreferEventTarget {
    return new PreferEventTarget();
  }

  start(file: File): true | null {
    return mentionsBit(file, EVENT_EMITTER_BIT) || null;
  }

  onClass(class_: Class, cx: Pinned<Cx<PreferEventTarget>>): void {
    unicornPreferEventTargetCheck(class_.extends(), cx);
  }

  onExpr(e: Expr, cx: Pinned<Cx<PreferEventTarget>>): void {
    unicornPreferEventTargetCheck(e.callee(), cx);
  }
}

const PREFER_EVENT_TARGET: Message = Message.new("", "Prefer `EventTarget` over `EventEmitter`.");

/** A string or a template without substitutions that's one of `IGNORED_PACKAGES`. */
function isIgnoredPackage(source: Expr): boolean {
  return staticString(source)?.isAny(IS_EVENT_EMITTER_FROM_IGNORED_PACKAGE_TABLE) === true;
}

/** `require("eventemitter3")`, `await import("eventemitter3")` */
function isAwaitImportOrRequireFromIgnoredPackages(e: Expr): boolean {
  const kind = getInnerExpression(e).kind();
  if (kind.kind === ExprKindTag.Call) {
    const call = kind.value;
    if (!(call.chain() === Chain.No && call.args().getLen(Expr) === 1 && getInnerExpression(call.callee()).isIdent("require")))
      return false;
    const it = call.args().first(Expr);
    return it !== null && !it.isParenthesized() && isIgnoredPackage(it);
  }
  if (kind.kind === ExprKindTag.Await) {
    const argument = kind.value;
    const kind2 = getInnerExpression(argument).kind();
    if (kind2.kind === ExprKindTag.ImportCall) {
      const expr = kind2.args.first(Expr);
      const source = expr !== null ? getInnerExpression(expr) : null;
      return source !== null && isIgnoredPackage(source);
    }
    return false;
  }
  return false;
}

function isEventEmitterFromIgnoredPackage(ident: Expr): boolean {
  if (IS_EVENT_EMITTER_FROM_IGNORED_PACKAGE_TABLE.some(x => isImportFromModule(ident, x))) return true;
  const semanticDeclaration = getDeclarationOfVariable(ident);
  const declaration = semanticDeclaration !== null && !declarationIsCatchParameter(semanticDeclaration) ? semanticDeclaration : null;
  const node2 = declaration !== null ? declarationNode(declaration) : null;
  if (!(node2 !== null && node2.kind === NodeKind.VarDecl)) return false;
  const declarator = node2.value;
  const init = declarator.init();
  if (init === null) return false;
  const kind = declarator.pat().kind();
  if (kind.kind === PatKindTag.Object) {
    const properties = kind.value;
    // `const { EventEmitter } = require("eventemitter3")`
    let found: boolean = false;
    for (const property of properties.each(PatProp)) {
      const it = property.key();
      if (it !== null && !it.isPrivate() && it.is("EventEmitter")) {
        const ident = property.value().asIdent();
        if (ident !== null && ident.is("EventEmitter")) {
          found = true;
          break;
        }
      }
    }
    return found && isAwaitImportOrRequireFromIgnoredPackages(init);
  }
  if (kind.kind === PatKindTag.Ident) {
    // `const EventEmitter = require("eventemitter3").EventEmitter`
    const kind2 = getInnerExpression(init).kind();
    if (kind2.kind === ExprKindTag.Dot) {
      const { obj, name } = kind2;
      return kind2.chain === Chain.No && name.name.is("EventEmitter") && isAwaitImportOrRequireFromIgnoredPackages(obj);
    }
    return false;
  }
  return false;
}

function unicornPreferEventTargetCheck(ident: Expr | null, cx: Pinned<Cx<PreferEventTarget>>): void {
  if (ident !== null && ident.isIdent("EventEmitter") && !ident.isParenthesized() && !isEventEmitterFromIgnoredPackage(ident)) {
    cx.report(ident, PREFER_EVENT_TARGET).drop();
  }
}
