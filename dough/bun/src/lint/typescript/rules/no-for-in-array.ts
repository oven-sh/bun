"use on demand";
"use among threads";
import { pinned } from "../../../../rust/vec.ts";
import { letters } from "dough";
import { type Stmt, StmtKindTag, StmtTag } from "../../ast/stmt.ts";
import type { Cx } from "../../context.ts";
import { Kind, Message, Meta, On, PRESETS_RECOMMENDED_TYPE_CHECKED } from "../../rule.ts";
import type { File } from "../../runner.ts";
import { Span } from "../../span.ts";
import { tokenBefore } from "../../tokens/index.ts";
import type { Type } from "../../types/ty.ts";
import { getConstrainedTypeAtLocation } from "../../types/utils/index.ts";
import { getForStatementHeadLoc } from "../../utils/ts-utils/head-loc.ts";
import { TYPE_FLAGS_NUMBER_LIKE } from "../../../sema/check/services/vocabulary.ts";
import type { Json } from "../../../sema/json.ts";

/** Disallow iterating over an array with a for-in loop. */
export class NoForInArray implements Value {
  static get META(): Pinned<Meta> {
    return Meta.typescript("no-for-in-array", Kind.Problem).withPresets(PRESETS_RECOMMENDED_TYPE_CHECKED).getRequiresTypes();
  }

  static get ON(): Pinned<On> {
    return On.new().withStmts([StmtTag.ForIn]);
  }

  static new(given: Lasting<Json[]>): NoForInArray {
    return new NoForInArray();
  }

  onStmt(node: Stmt, cx: Pinned<Cx<NoForInArray>>): void {
    const kind = node.kind();
    if (kind.kind !== StmtKindTag.ForIn) return;
    const { expr: right, body } = kind;
    if (!isArrayLike(getConstrainedTypeAtLocation(right))) return;
    const head = getForStatementHeadLoc(node);
    const file = node.file;
    // tsgolint ends the head at the `)` before the body. That has to work even if the `)`'s line has a `//` in a
    // template or a regular expression, which `skipTriviaBack` mistakes for a comment.
    const closeParen = file.language.isOxlint ? tokenBefore(file, body) : null;
    const head2 = closeParen !== null ? Span.new(head.start, closeParen.span().end) : head;
    cx.report(head2, FOR_IN_VIOLATION).drop();
  }

  start(given: File): true | null {
    return true;
  }
}

const FOR_IN_VIOLATION: Message = Message.new(
  "forInViolation",
  "For-in loops over arrays skips holes, returns indices as strings, and may visit the prototype chain or other enumerable properties. Use a more robust iteration method such as for-of or array.forEach instead.",
);

function hasArrayishLength(ty: Type): boolean {
  return ty.getProperty(letters("length"))?.getType().hasFlags(TYPE_FLAGS_NUMBER_LIKE) === true;
}

function isArrayLike(ty: Type): boolean {
  if (ty.isUnionOrIntersection()) {
    const iterator = pinned(ty.types().iter());
    let found: boolean = false;
    for (let next = iterator.next(); next !== null; next = iterator.next()) {
      if (isArrayLike(next)) {
        found = true;
        break;
      }
    }
    return found;
  }
  return ty.getNumberIndexType() !== null && hasArrayishLength(ty);
}
