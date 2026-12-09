"use on demand";
import { listDeref } from "../../../../ahead.ts";
import type { Decl } from "../../../../sema/bind/index.ts";
import type { Queries } from "../../../../sema/check/aot/inferred-from-use.ts";
import { Trust, fileTrust, trustWeakest } from "../../../../sema/check/aot/trust.ts";
import type { FileId } from "../../../../sema/program.ts";
import type { List } from "../../../../sema/util.ts";

/** A list has no address to remember it by. */
export function memberTrust(it: Pinned<Queries>, declarations: List<[FileId, Decl]>): Trust {
  const all = listDeref<[FileId, Decl]>(declarations);
  let trust: Trust | null = null;
  for (const item of all) {
    const other = fileTrust(it, item[0]);
    trust = trust === null ? other : trustWeakest(trust, other);
  }
  return trust ?? Trust.Untrusted;
}
