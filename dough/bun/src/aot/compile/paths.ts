"use on demand";
"use among threads";
import { Buf, orderOfBytes } from "../../../rust/buf.ts";
import { isSame } from "../../../rust/bytes.ts";
import { orderOfOptions } from "../../../rust/formatting.ts";
import { int } from "dough";

export function entryPointPathsCmp(self: Pinned<EntryPointPaths>, other: Pinned<EntryPointPaths>): int {
  "use inline";
  const cmp = orderOfBytes(self.publicPath.bytes(), other.publicPath.bytes());
  if (cmp === 0) return orderOfBytes(self.sourcePath.bytes(), other.sourcePath.bytes());
  return cmp;
}

export class EntryPointPaths implements Value {
  constructor(
    readonly publicPath: Inline<Pinned<Buf>>,
    readonly sourcePath: Inline<Pinned<Buf>>,
  ) {}

  clone(this: Pinned<EntryPointPaths>): EntryPointPaths {
    return new EntryPointPaths(this.publicPath.clone(), this.sourcePath.clone());
  }

  equals(this: Pinned<EntryPointPaths>, entryPointPaths: Pinned<EntryPointPaths>): boolean {
    return (
      isSame(this.publicPath.bytes(), entryPointPaths.publicPath.bytes()) &&
      isSame(this.sourcePath.bytes(), entryPointPaths.sourcePath.bytes())
    );
  }
}

export class FolderPaths implements Value {
  constructor(
    readonly publicPath: Pinned<Buf>,
    readonly sourcePath: Pinned<Buf>,
  ) {}
}

export function followedNameCmp(self: Pinned<FollowedName>, other: Pinned<FollowedName>): int {
  "use inline";
  const cmp = orderOfBytes(self.folderAndNameAsWritten.bytes(), other.folderAndNameAsWritten.bytes());
  if (cmp === 0) {
    const cmp2 = orderOfOptions(self.publicPathForRequire, other.publicPathForRequire, (x, y) => orderOfBytes(x.bytes(), y.bytes()));
    if (cmp2 === 0)
      return orderOfOptions(self.publicPathForImport, other.publicPathForImport, (x, y) => orderOfBytes(x.bytes(), y.bytes()));
    return cmp2;
  }
  return cmp;
}

export class FollowedName implements Value {
  constructor(
    readonly folderAndNameAsWritten: Inline<Pinned<Buf>>,
    public publicPathForRequire: Pinned<Buf> | null,
    public publicPathForImport: Pinned<Buf> | null,
  ) {}
}
