"use on demand";
"use among threads";
import { aimed } from "../../../../rust/pointers.ts";
import type { Func } from "../../ast/decl.ts";
import type { Expr } from "../../ast/expr.ts";
import { nodeEq } from "../../ast/node.ts";
import { type Node, NodeKind } from "../../ast/walk.ts";
import type { Cx } from "../../context.ts";
import { SourceType } from "../../language.ts";
import { objectBoolOr, optionsObject } from "../../options.ts";
import { Kind, Message, Meta, On } from "../../rule.ts";
import type { File } from "../../runner.ts";
import { topLevelScope } from "../../semantic/index.ts";
import { IdMap } from "../../types/id-set.ts";
import { AncestorMemo } from "../../utils/ancestor-memo.ts";
import { ThisBindingMemo, isDefaultThisBindingWith } from "../../utils/ast-utils.ts";
import { HashMap } from "../../../model/std/collections/hash/map.ts";
import { ExprTag, FLAGS_ABSTRACT, FLAGS_ACCESSOR, MemberKind } from "../../../sema/hir.ts";
import type { Json } from "../../../sema/json.ts";
import { OfU32 as ManualsOfU32 } from "../../../common/manuals.ts";

/** Disallow use of `this` in contexts where the value of `this` is `undefined`. */
export class NoInvalidThis implements Value {
  constructor(readonly capIsConstructor: boolean) {}

  static get META(): Pinned<Meta> {
    return Meta.eslint("no-invalid-this", Kind.Suggestion);
  }

  static get ON(): Pinned<On> {
    return On.new().withExprs([ExprTag.This]);
  }

  static new(options: Lasting<Json[]>): NoInvalidThis {
    "use inline";
    return new NoInvalidThis(objectBoolOr(optionsObject(options, 0), "capIsConstructor", true));
  }

  start(given: File): Pinned<Known> | null {
    return Known.default();
  }

  onExpr(e: Expr, cx: Pinned<Cx<NoInvalidThis, Pinned<Known>>>): void {
    noInvalidThisCheck(e, this.capIsConstructor, false, cx);
  }
}

const UNEXPECTED_THIS: Message = Message.new("unexpectedThis", "Unexpected 'this'.");

/**
 * `Program.sourceType === "module"`. `@typescript-eslint/parser` overwrites typescript-estree's value with the option
 * it was given, so an `import` or `export` doesn't turn a script into a module.
 */
function isModule(file: File): boolean {
  return file.language.scopeSourceType() === SourceType.Module;
}

/** `accessor a = function () {}` */
function isValueOfAccessor(func: Func): boolean {
  const owner = func.owner();
  if (owner.kind === NodeKind.Expr) {
    const value = owner.value;
    const parent = value.parent();
    if (parent.kind === NodeKind.Member && (parent.value.flags() & FLAGS_ACCESSOR) !== 0 && parent.value.init()?.eq2(value) === true)
      return true;
  }
  return false;
}

/** Cached facts about `this` in a file. */
export class Known implements Value {
  constructor(
    /** For a node, whether a `this` there is something other than `undefined`. */
    readonly at: Inline<Pinned<AncestorMemo<boolean>>>,
    /** Same for a `this` directly in a function that isn't a method. */
    readonly inFunction: Inline<Pinned<IdMap<Func, boolean>>>,
    readonly bindings: Inline<Pinned<ThisBindingMemo>>,
  ) {}

  moved(): Known {
    return new Known(this.at.moved(), this.inFunction.moved(), this.bindings.moved());
  }

  static default(): Known {
    "use inline";
    return new Known(
      AncestorMemo.default(),
      IdMap.default(() => HashMap.default2<u32, boolean, typeof ManualsOfU32>(ManualsOfU32)),
      ThisBindingMemo.default(),
    );
  }
}

/** True if `e`, a `this`, is something other than `undefined`. */
function isValid(e: Expr, capIsConstructor: boolean, isValidInKeysOfFields: boolean, known: Pinned<Known>): boolean {
  const { at, inFunction, bindings } = known;
  const atIsValid = at.find({ kind: NodeKind.Expr, value: e }, (child: Node, ancestor: Node): boolean | null => {
    switch (ancestor.kind) {
      case NodeKind.Func: {
        const func = ancestor.value;
        if (!func.isArrow() && func.hasBody()) {
          if (func.owner().kind === NodeKind.Member) return true;
          const to = inFunction.ids.getOrInsertWithVec(func.id, () => {
            // A method is never called with the default `this`.
            return (
              isValueOfAccessor(func) || !isDefaultThisBindingWith(func, capIsConstructor, bindings) || func.scope()?.isStrict() !== true
            );
          });
          return aimed<boolean>(to);
        }
        break;
      }
      case NodeKind.Member: {
        const member = ancestor.value;
        if (member.kind() === MemberKind.Property) {
          const isField = !member.isSignature() && (member.flags() & FLAGS_ABSTRACT) === 0;
          const init = member.init();
          return (init !== null && nodeEq({ kind: NodeKind.Expr, value: init }, child)) || (isValidInKeysOfFields && isField) ? true : null;
        }
        break;
      }
      case NodeKind.File: {
        const file = ancestor.value;
        // At the top level of a script, `this` is the global object.
        return !(isModule(file) || (file.language.globalReturn && topLevelScope(file).isStrict()));
      }
    }
    return null;
  });
  return atIsValid ?? true;
}

/**
 * With `isValidInKeysOfFields`, `this` is accepted anywhere in a class field, not only in its value, like in
 * typescript-eslint.
 */
export function noInvalidThisCheck<R>(
  e: Expr,
  capIsConstructor: boolean,
  isValidInKeysOfFields: boolean,
  cx: Pinned<Cx<R, Pinned<Known>>>,
): void {
  if (!e.isJsxTagName() && !isValid(e, capIsConstructor, isValidInKeysOfFields, cx.state)) cx.report(e, UNEXPECTED_THIS).drop();
}
