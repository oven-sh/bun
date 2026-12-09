"use on demand";
"use among threads";
import { u64 } from "dough";
import { atomIsSome } from "../../atom.ts";
import { type BoundInGrowable, scopeIdIsSome } from "../index.ts";
import { hasBit } from "./bits.ts";
import { DECLARATION_AS_BODY, FLAGS_AMBIENT, FnBodyKind, type FnId, FnKind, StmtKindTag } from "../../hir.ts";
import type { FileInInArena } from "../../node.ts";

export function hasSloppyLabeledFunction(hir: Pinned<FileInInArena>, bound: BoundInGrowable, strictScopes: Lasting<u64[]>): boolean {
  if ((hir.rareSyntax & DECLARATION_AS_BODY) === 0) return false;
  const all = hir.stmts;
  const boundAll = bound.stmtScope.all();
  const count = Math.min(all.length, boundAll.length);
  let found: boolean = false;
  for (let i = 0; i < count; i++) {
    const statement = all[i];
    const scope = boundAll[i];
    const kind = statement.kind;
    if (kind.kind === StmtKindTag.Labeled) {
      const body = kind.body;
      const body2 = body < hir.stmts.length ? hir.stmts[body] : null;
      if (body2 !== null && body2.kind.kind === StmtKindTag.Fn && scopeIdIsSome(scope) && !hasBit(strictScopes, scope)) {
        found = true;
        break;
      }
    }
  }
  return found;
}

export function isBlockFunctionDeclaration(hir: Pinned<FileInInArena>, f: FnId): boolean {
  const func = hir.fns[f];
  return func.kind === FnKind.Decl && func.body.kind !== FnBodyKind.None && atomIsSome(func.name) && (func.flags & FLAGS_AMBIENT) === 0;
}
