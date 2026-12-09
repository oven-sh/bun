"use on demand";
"use among threads";
import type { SemaAtom } from "../../atom.ts";
import type { ExprId } from "../../hir.ts";
import { MemberKeyKind, fileInMemberKey, fileInSkipTypeAssertions, getValueOfMemberKey } from "../../hir/expr-flags.ts";
import type { FileInInArena } from "../../node.ts";

export function findRootOfWrittenPath(hir: Pinned<FileInInArena>, path: ExprId, members: Lasting<SemaAtom[]>): ExprId | null {
  let e: ExprId = path;
  for (let i = members.length - 1; i >= 0; i--) {
    const member = members[i];
    const key = fileInMemberKey(hir, e);
    if (key === null) return null;
    if (key[1].kind === MemberKeyKind.Name) {
      const object = key[0];
      const name = getValueOfMemberKey(key[1]);
      if (name === member) {
        e = fileInSkipTypeAssertions(hir, object);
        continue;
      }
    }
    return null;
  }
  return e;
}
