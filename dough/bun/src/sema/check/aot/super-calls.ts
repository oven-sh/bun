"use on demand";
"use among threads";
import { type ExprId, type FnId, fnIdSome } from "../../hir.ts";
import { type FileInInArena, exprIdToNode } from "../../node.ts";

export function functionOfThis(hir: Pinned<FileInInArena>, this_: ExprId): FnId | null {
  "use inline";
  const container = hir.getThisContainer(hir.node<ExprId>(this_, exprIdToNode), false, false);
  return fnIdSome(hir.functionOf(container));
}
