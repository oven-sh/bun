"use on demand";
"use among threads";
import { isText } from "../../../../rust/bytes.ts";
import { holdsFor, isSomeAnd } from "../../../../rust/core.ts";
import { isAsciiCode } from "../../../../rust/formatting.ts";
import { aimed } from "../../../../rust/pointers.ts";
import { pinned } from "../../../../rust/vec.ts";
import type { Func } from "../../ast/decl.ts";
import { type Expr, ExprKindTag } from "../../ast/expr.ts";
import { nodeEq } from "../../ast/node.ts";
import { StmtTag } from "../../ast/stmt.ts";
import { type Node, NodeKind } from "../../ast/walk.ts";
import type { Cx } from "../../context.ts";
import { SourceType } from "../../language.ts";
import { objectBoolOr, optionsObject } from "../../options.ts";
import { Kind, Message, Meta, On } from "../../rule.ts";
import type { File } from "../../runner.ts";
import { ScopeKind, fileScope, topLevelScope } from "../../semantic/index.ts";
import { mentionsBit } from "../../source.ts";
import { IdMap } from "../../types/id-set.ts";
import { AncestorMemo } from "../../utils/ancestor-memo.ts";
import {
  ThisBindingMemo,
  isCallee,
  isConfiguredGlobal,
  isDefaultThisBindingWith,
  isMemberExpression,
  isSpecificMemberAccess,
} from "../../utils/ast-utils.ts";
import { makesStrict, sourceType } from "../../utils/oxlint.ts";
import { bitOfName } from "../../../model/lint/source.ts";
import { HashMap } from "../../../model/std/collections/hash/map.ts";
import { ExprTag, FLAGS_ACCESSOR, MemberKind } from "../../../sema/hir.ts";
import type { Json } from "../../../sema/json.ts";
import { OfU32 as ManualsOfU32 } from "../../../common/manuals.ts";

const EVAL_BIT: u32 = bitOfName("eval");

/** Disallow the use of `eval()`. */
export class NoEval implements Value {
  constructor(readonly allowsIndirect: boolean) {}

  static get META(): Pinned<Meta> {
    return Meta.eslint("no-eval", Kind.Suggestion);
  }

  static get ON(): Pinned<On> {
    return On.new().functionCalls(["eval"]).withExprs([ExprTag.Ident, ExprTag.This]);
  }

  /** Reports the `eval` of `object.eval` or `object["eval"]`. */
  static reportMember(member: Expr, cx: Pinned<Cx<NoEval, Pinned<Known>>>): void {
    if (!isMemberExpression(member)) return;
    const kind = member.kind();
    if (kind.kind === ExprKindTag.Dot) cx.report(kind.name, UNEXPECTED).drop();
    else if (kind.kind === ExprKindTag.Index) cx.report(kind.index, UNEXPECTED).drop();
  }

  checkCall(e: Expr, cx: Pinned<Cx<NoEval, Pinned<Known>>>): void {
    // `eval?.("code")` isn't a direct call.
    const call = e.asCall();
    if (call !== null && call.callee().isIdent("eval") && !(this.allowsIndirect && call.isOptional())) {
      cx.report(call.callee(), UNEXPECTED).drop();
    }
  }

  /** Checks an `eval` that isn't called, and `eval` as a property of the global object. */
  checkIdentifier(e: Expr, cx: Pinned<Cx<NoEval, Pinned<Known>>>): void {
    const name = e.asIdent();
    if (name === null) return;
    const bytes = name.bytes();
    if (isText(bytes, "eval")) {
      if (!isCallee(e) && refersToGlobalVariable(e)) cx.report(e, UNEXPECTED).drop();
      return;
    }
    let globalObject: string;
    if (isText(bytes, "global")) globalObject = "global";
    else if (isText(bytes, "window")) globalObject = "window";
    else if (isText(bytes, "globalThis")) globalObject = "globalThis";
    else return;
    const parent = e.parent();
    if (parent.kind !== NodeKind.Expr) return;
    let member = parent.value;
    // `window.window.eval`
    while (isMember(member, globalObject)) {
      const parent = member.parent();
      if (parent.kind !== NodeKind.Expr) return;
      member = parent.value;
    }
    if (isMember(member, "eval") && refersToGlobalVariable(e)) NoEval.reportMember(member, cx);
  }

  /** Checks `this.eval` where `this` is the global object. */
  checkThis(e: Expr, cx: Pinned<Cx<NoEval, Pinned<Known>>>): void {
    const parent = e.parent();
    if (parent.kind !== NodeKind.Expr) return;
    const member = parent.value;
    if (!isMember(member, "eval")) return;
    const file = cx.base.file;
    const isOxlint = cx.base.file.language.isOxlint;
    // For oxlint `this` is the global object at the top of a script or CommonJS file, even below `"use strict"`.
    if (isOxlint) {
      // For oxc parentheses are nodes, so `(this).eval` isn't a property of `this`.
      if (cx.state.isModule === null) cx.state.isModule = sourceType(file) === SourceType.Module;
      if (cx.state.isModule || e.isParenthesized()) return;
    }
    const { at, inFunction, bindings } = cx.state;
    const isGlobalObject = at.find({ kind: NodeKind.Expr, value: e }, (child: Node, ancestor: Node): boolean | null => {
      switch (ancestor.kind) {
        case NodeKind.Func: {
          const func = ancestor.value;
          if (!func.isArrow()) {
            const to = inFunction.ids.getOrInsertWithVec(func.id, () => {
              // oxlint decides whether a function is a constructor from its own name only, and only recognizes ASCII
              // capitals.
              const capIsConstructor =
                !isOxlint || isSomeAnd(func.getName(), name => holdsFor(name.bytes(), all => all.length > 0 && isAsciiCode(all[0])));
              // In a field initializer, `this` is the instance or the class.
              const funcScope = func.scope();
              let holds: boolean;
              if (funcScope !== null) {
                if (isOxlint) {
                  const iterator = pinned(funcScope.chain());
                  let found: boolean = false;
                  for (let next = iterator.iteratorNext(); next !== null; next = iterator.iteratorNext()) {
                    if (makesStrict(next)) {
                      found = true;
                      break;
                    }
                  }
                  holds = found;
                } else {
                  holds = funcScope.isStrict();
                }
              } else {
                holds = true;
              }
              return !holds && isDefaultThisBindingWith(func, capIsConstructor, bindings);
            });
            return aimed<boolean>(to);
          }
          break;
        }
        case NodeKind.Member: {
          const field = ancestor.value;
          if (field.kind() === MemberKind.Property && (isOxlint || (field.flags() & FLAGS_ACCESSOR) === 0)) {
            const init = field.init();
            if (init !== null && nodeEq({ kind: NodeKind.Expr, value: init }, child)) return false;
          }
          break;
        }
        case NodeKind.Stmt: {
          const namespace = ancestor.value;
          if (isOxlint && namespace.tag() === StmtTag.Module) return false;
          break;
        }
      }
      return null;
    });
    if (isGlobalObject !== null) {
      if (isGlobalObject) NoEval.reportMember(member, cx);
      return;
    }
    if (isOxlint) {
      NoEval.reportMember(member, cx);
      return;
    }
    const language = cx.base.file.language;
    const isModule = language.scopeSourceType() === SourceType.Module;
    const isTopLevelOfScript = !isModule && !language.globalReturn;
    if (isTopLevelOfScript || !(isModule || fileScope(file).isStrict() || topLevelScope(file).isStrict())) NoEval.reportMember(member, cx);
  }

  static new(options: Lasting<Json[]>): NoEval {
    "use inline";
    return new NoEval(objectBoolOr(optionsObject(options, 0), "allowIndirect", false));
  }

  narrow(given: File): On {
    let on: Pinned<On> = On.new().functionCalls(["eval"]);
    if (!this.allowsIndirect) on = on.withExprs([ExprTag.Ident, ExprTag.This]);
    return on.copy();
  }

  start(file: File): Pinned<Known> | null {
    return mentionsBit(file, EVAL_BIT) ? Known.default() : null;
  }

  onExpr(e: Expr, cx: Pinned<Cx<NoEval, Pinned<Known>>>): void {
    switch (e.tag()) {
      case ExprTag.Call:
        this.checkCall(e, cx);
        return;
      case ExprTag.Ident:
        this.checkIdentifier(e, cx);
        return;
      case ExprTag.This:
        this.checkThis(e, cx);
        return;
      default:
        return;
    }
  }
}

const UNEXPECTED: Message = Message.new("unexpected", "`eval` can be harmful.");

/** Cached facts about `this` in a file. */
export class Known implements Value {
  constructor(
    /** For a node in a function or class field, whether a `this` there is the global object. */
    readonly at: Inline<Pinned<AncestorMemo<boolean>>>,
    /** Same for a `this` directly in a function. */
    readonly inFunction: Inline<Pinned<IdMap<Func, boolean>>>,
    readonly bindings: Inline<Pinned<ThisBindingMemo>>,
    /** True if oxc treats the file as a module. */
    public isModule: boolean | null,
  ) {}

  moved(): Known {
    return new Known(this.at.moved(), this.inFunction.moved(), this.bindings.moved(), this.isModule);
  }

  static default(): Known {
    "use inline";
    return new Known(
      /* at */ AncestorMemo.default(),
      /* inFunction */ IdMap.default(() => HashMap.default2<u32, boolean, typeof ManualsOfU32>(ManualsOfU32)),
      /* bindings */ ThisBindingMemo.default(),
      /* isModule */ null,
    );
  }
}

/** True if `e` accesses the property `name`. */
function isMember(e: Expr, name: string): boolean {
  return isSpecificMemberAccess(e, null, name);
}

/** True if the identifier refers to the global variable of that name, which the config defines or a script declares. */
function refersToGlobalVariable(e: Expr): boolean {
  const reference = e.reference();
  if (reference === null) return false;
  const symbol = reference.symbol();
  if (symbol !== null) return symbol.scope().kind() === ScopeKind.Global;
  return isConfiguredGlobal(e.file, reference.getName().bytes());
}
