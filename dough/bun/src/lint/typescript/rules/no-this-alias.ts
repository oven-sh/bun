"use on demand";
"use among threads";
import { type Bytes, bytesNear } from "../../../../rust/bytes.ts";
import { Vec, pinned } from "../../../../rust/vec.ts";
import type { Expr } from "../../ast/expr.ts";
import type { Name } from "../../ast/name.ts";
import { NodeKind } from "../../ast/walk.ts";
import type { Cx } from "../../context.ts";
import { objectBoolOr, objectStrings, optionsObject } from "../../options.ts";
import { Kind, Message, Meta, On } from "../../rule.ts";
import type { File } from "../../runner.ts";
import type { Span } from "../../span.ts";
import { isAssignmentTarget } from "../../utils/estree-compat.ts";
import { ExprTag } from "../../../sema/hir.ts";
import type { Json } from "../../../sema/json.ts";

/** Disallow aliasing `this`. */
export class NoThisAlias implements Value {
  constructor(
    readonly allowDestructuring: boolean,
    readonly allowedNames: Pinned<Vec<Bytes>>,
  ) {}

  static get META(): Pinned<Meta> {
    return Meta.typescript("no-this-alias", Kind.Suggestion).recommended().hints();
  }

  static get ON(): Pinned<On> {
    return On.new().withExprs([ExprTag.This]);
  }

  check(this_: Expr, cx: Pinned<Cx<NoThisAlias>>): void {
    const self = this;
    // For oxc `(this)` isn't a `this`.
    if (cx.base.file.language.isOxlint && this_.isParenthesized()) return;
    // The target `this` is assigned to: its span, and its name if it's an identifier.
    let id: Span;
    const parent = this_.parent();
    let name: Name | null;
    switch (parent.kind) {
      case NodeKind.VarDecl: {
        const declaration = parent.value;
        if (cx.base.file.language.isOxlint) {
          // oxlint's span excludes the type.
          id = declaration.pat().span();
          name = declaration.pat().asIdent();
          break;
        }
        const parentDeclaration = parent.value;
        id = parentDeclaration.bindingSpan();
        name = parentDeclaration.pat().asIdent();
        break;
      }
      case NodeKind.Expr: {
        const parent2 = parent.value;
        const assign = parent2.asAssign();
        done: {
          if (assign !== null) {
            const target = assign[1];
            if (assign[2].eq2(this_) && !isAssignmentTarget(parent2) && cx.base.file.language.isOxlint) {
              const tag = target.tag();
              if (!(tag === ExprTag.Ident || tag === ExprTag.Array || tag === ExprTag.Object)) {
                // oxlint finds the `a` in `a! = this` and `(a as T) = this`.
                const targetName = target.skipTypeWrappers().asIdent();
                if (targetName !== null) {
                  id = target.skipTypeWrappers().span();
                  name = targetName;
                } else {
                  return;
                }
                break done;
              }
            }
          }
          {
            if (assign === null) return;
            const target = assign[1];
            if (!assign[2].eq2(this_) || isAssignmentTarget(parent2)) return;
            id = target.span();
            name = target.asIdent();
          }
        }
        break;
      }
      default:
        return;
    }
    if (name !== null) {
      if (!self.allowedNames.all().some(x => name.eq3(x))) {
        cx.report(id, THIS_ASSIGNMENT).hint("Use an arrow function. It keeps the outer this.").drop();
        return;
      }
      return;
    }
    if (!self.allowDestructuring) cx.report(id, THIS_DESTRUCTURE).drop();
  }

  static new(options: Lasting<Json[]>): NoThisAlias {
    const options2 = optionsObject(options, 0);
    // `allowNames` was oxlint's original name for it.
    const allowDestructuring = objectBoolOr(options2, "allowDestructuring", true);
    const all = objectStrings(options2, "allowedNames").all();
    const strings2 = objectStrings(options2, "allowNames").all();
    const allowedNames = pinned(new Vec<Bytes>());
    for (const item of all) allowedNames.push(bytesNear(item));
    for (const item of strings2) allowedNames.push(bytesNear(item));
    return new NoThisAlias(allowDestructuring, allowedNames);
  }

  onExpr(this_: Expr, cx: Pinned<Cx<NoThisAlias>>): void {
    this.check(this_, cx);
  }

  start(given: File): true | null {
    return true;
  }
}

const THIS_ASSIGNMENT: Message = Message.new("thisAssignment", "Unexpected aliasing of 'this' to local variable.");
const THIS_DESTRUCTURE: Message = Message.new("thisDestructure", "Unexpected aliasing of members of 'this' to local variables.");
