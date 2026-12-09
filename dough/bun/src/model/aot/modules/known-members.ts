"use on demand";
import { Vec, partitionPoint } from "../../../../rust/vec.ts";
import { DeclarationMemo, FileMemo, type KnownMemberValues } from "../../../aot/modules/known-members.ts";
import { u32Cmp } from "../../../common/answers.ts";
import type { EnumId } from "../../../sema/hir.ts";
import type { FileId } from "../../../sema/program.ts";

export function withDeclaration<R>(
  it: Pinned<KnownMemberValues>,
  file: FileId,
  declaration: EnumId,
  then: (a: Pinned<DeclarationMemo>) => R,
): R {
  const files = it.files;
  const at = partitionPoint(files.room, 0, files.length, memo => u32Cmp(memo.file, file) < 0);
  if (at >= files.length || files.room[at].file !== file) files.insert(at, new FileMemo(file, new Vec<Pinned<DeclarationMemo>>()));
  const declarations = files.room[at].declarations;
  if (declarations.length <= declaration) {
    const each = DeclarationMemo.default();
    declarations.resizeWith(declaration + 1, () => each.copy());
  }
  return then(declarations.room[declaration]);
}

export function withDeclaration_UnitFn(
  it: Pinned<KnownMemberValues>,
  file: FileId,
  declaration: EnumId,
  then: (a: Pinned<DeclarationMemo>) => void,
): void {
  const files = it.files;
  const at = partitionPoint(files.room, 0, files.length, memo => u32Cmp(memo.file, file) < 0);
  if (at >= files.length || files.room[at].file !== file) files.insert(at, new FileMemo(file, new Vec<Pinned<DeclarationMemo>>()));
  const declarations = files.room[at].declarations;
  if (declarations.length <= declaration) {
    const each = DeclarationMemo.default();
    declarations.resizeWith(declaration + 1, () => each.copy());
  }
  then(declarations.room[declaration]);
}
